import "server-only";
import { randomUUID } from "node:crypto";
import { claimNextJob, finishJob } from "@/lib/ingest/pipeline-jobs-repository";
import { runDraftPass } from "@/lib/ingest/run-draft-pass";
import { executeCrewAgent } from "./crew-runners";
import { getAgentConfig, getAgentRuntime, updateAgentConfig, updateAgentRuntime } from "./state-store";
import { reportAgentFailure, reportAgentStageUpdate } from "./telegram-reporter";
import { AGENT_IDS, type AgentId } from "./types";

export function shouldNotifyStageUpdate(
  agentId: AgentId,
  metrics: Record<string, number | string>,
  manual = false,
): boolean {
  // Routine autopilot ticks (Scout, Triage, Arbiter, Guardian) log to activityLog
  // and roll up into the Studio Pulse. Only notify Telegram on explicit manual runs,
  // newly pinged IndexNow batches from SEO, or dedicated high-signal alerts.
  if (manual) return true;
  if (agentId === "seo" && Number(metrics.pingedCount ?? 0) > 0) return true;
  return false;
}

async function runSingleAgentWithTelemetry(
  agentId: AgentId,
  host: string,
  options?: { manual?: boolean },
): Promise<void> {
  const started = Date.now();
  await updateAgentRuntime((prev) => ({
    ...prev,
    workerHost: host,
    workerHeartbeatAt: new Date().toISOString(),
    activeAgent: agentId,
    agents: {
      ...prev.agents,
      [agentId]: {
        ...prev.agents[agentId],
        status: "working",
        lastError: null,
      },
    },
  }));

  try {
    const { summary, metrics } = await executeCrewAgent(agentId);
    const durationMs = Date.now() - started;
    const nowIso = new Date().toISOString();
    await updateAgentRuntime((prev) => ({
      ...prev,
      workerHeartbeatAt: nowIso,
      activeAgent: null,
      agents: {
        ...prev.agents,
        [agentId]: {
          ...prev.agents[agentId],
          status: "idle",
          lastRunAt: nowIso,
          lastDurationMs: durationMs,
          lastSummary: summary,
          lastError: null,
          runsCount: prev.agents[agentId].runsCount + 1,
          metrics,
        },
      },
      activityLog: [
        {
          id: randomUUID(),
          ts: nowIso,
          agentId,
          level: "info",
          summary,
          durationMs,
        },
        ...prev.activityLog,
      ],
    }));
    if (shouldNotifyStageUpdate(agentId, metrics, Boolean(options?.manual))) {
      const cfg = await getAgentConfig();
      await reportAgentStageUpdate(agentId, summary, cfg.quietAlerts);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - started;
    const nowIso = new Date().toISOString();
    await updateAgentRuntime((prev) => ({
      ...prev,
      workerHeartbeatAt: nowIso,
      activeAgent: null,
      agents: {
        ...prev.agents,
        [agentId]: {
          ...prev.agents[agentId],
          status: "error",
          lastRunAt: nowIso,
          lastDurationMs: durationMs,
          lastError: message,
          runsCount: prev.agents[agentId].runsCount + 1,
        },
      },
      activityLog: [
        {
          id: randomUUID(),
          ts: nowIso,
          agentId,
          level: "error",
          summary: `${agentId} failed: ${message}`,
          durationMs,
        },
        ...prev.activityLog,
      ],
    }));
    await reportAgentFailure(agentId, message);
  }
}

export async function runOrchestratorTick(host: string): Promise<{ didWork: boolean }> {
  await updateAgentRuntime((prev) => ({
    ...prev,
    workerHost: host,
    workerHeartbeatAt: new Date().toISOString(),
  }));

  // 1. Honor manual / cron pipeline_jobs queue first.
  const queuedJob = await claimNextJob();
  if (queuedJob) {
    const started = Date.now();
    await updateAgentRuntime((prev) => ({
      ...prev,
      activeAgent: "architect",
      agents: {
        ...prev.agents,
        architect: { ...prev.agents.architect, status: "working", lastError: null },
      },
    }));

    try {
      const result = await runDraftPass();
      await finishJob(queuedJob.id, { result });
      const durationMs = Date.now() - started;
      const nowIso = new Date().toISOString();
      const summary = `Draft job ${queuedJob.id.slice(0, 8)} (${queuedJob.requestedBy ?? "manual"}): ${result.drafted} drafted, ${result.clustersPassingBar} clusters passed`;
      await updateAgentRuntime((prev) => ({
        ...prev,
        workerHeartbeatAt: nowIso,
        activeAgent: null,
        agents: {
          ...prev.agents,
          architect: {
            ...prev.agents.architect,
            status: "idle",
            lastRunAt: nowIso,
            lastDurationMs: durationMs,
            lastSummary: summary,
            lastError: null,
            runsCount: prev.agents.architect.runsCount + 1,
          },
        },
        activityLog: [
          { id: randomUUID(), ts: nowIso, agentId: "architect", level: "info", summary, durationMs },
          ...prev.activityLog,
        ],
      }));
      if (result.drafted > 0) {
        const cfg = await getAgentConfig();
        await reportAgentStageUpdate("architect", summary, cfg.quietAlerts);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await finishJob(queuedJob.id, { error: message }).catch(() => {});
      const nowIso = new Date().toISOString();
      await updateAgentRuntime((prev) => ({
        ...prev,
        workerHeartbeatAt: nowIso,
        activeAgent: null,
        agents: {
          ...prev.agents,
          architect: {
            ...prev.agents.architect,
            status: "error",
            lastRunAt: nowIso,
            lastError: message,
          },
        },
        activityLog: [
          {
            id: randomUUID(),
            ts: nowIso,
            agentId: "architect",
            level: "error",
            summary: `Draft job ${queuedJob.id.slice(0, 8)} failed: ${message}`,
          },
          ...prev.activityLog,
        ],
      }));
      await reportAgentFailure("architect", message);
    }
    return { didWork: true };
  }

  const [config, runtime] = await Promise.all([getAgentConfig(), getAgentRuntime()]);

  // 2. Honor any admin "Run Now" request next.
  const requestedId = AGENT_IDS.find((id) => typeof config.runNowRequests[id] === "string");
  if (requestedId) {
    await updateAgentConfig((prev) => {
      const nextReqs = { ...prev.runNowRequests };
      delete nextReqs[requestedId];
      return { ...prev, runNowRequests: nextReqs };
    });
    await runSingleAgentWithTelemetry(requestedId, host, { manual: true });
    return { didWork: true };
  }

  if (!config.autopilotEnabled) {
    return { didWork: false };
  }

  // 3. Pick most overdue enabled agent (prefer guardian if it has never run).
  const now = Date.now();
  if (config.agents.guardian.enabled && !runtime.agents.guardian.lastRunAt) {
    await runSingleAgentWithTelemetry("guardian", host);
    return { didWork: true };
  }

  let chosen: { id: AgentId; overdueRatio: number } | null = null;
  for (const id of AGENT_IDS) {
    const cfg = config.agents[id];
    if (!cfg.enabled) continue;
    const lastAt = runtime.agents[id].lastRunAt;
    const elapsedMs = lastAt ? Math.max(0, now - Date.parse(lastAt)) : cfg.intervalSec * 1000 + 1;
    const intervalMs = Math.max(60_000, cfg.intervalSec * 1000);
    if (elapsedMs >= intervalMs) {
      const ratio = elapsedMs / intervalMs;
      if (!chosen || ratio > chosen.overdueRatio) {
        chosen = { id, overdueRatio: ratio };
      }
    }
  }

  if (!chosen) {
    return { didWork: false };
  }

  await runSingleAgentWithTelemetry(chosen.id, host);
  return { didWork: true };
}
