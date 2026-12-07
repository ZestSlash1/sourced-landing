/**
 * One tick of the outreach crew. The PM2 worker (`scripts/outreach-worker.ts`)
 * calls this every minute; each agent decides from persisted runtime state
 * whether it is due, so a worker restart never re-runs work or skips a day.
 *
 * Cadence (spec §3.4): Strategist 15m, Pulse 24h, Dispatcher every tick,
 * Analyst 24h. Admin "Run now" requests (written by /api/admin/outreach) force
 * an agent to run on the next tick regardless of cadence.
 */
import "server-only";
import os from "node:os";
import { b, code, escapeHtml } from "@/lib/agents/telegram-html";
import { sendTelegramMessage } from "@/lib/agents/telegram-reporter";
import {
  getOutreachConfig,
  getOutreachRuntime,
  logOutreachActivity,
  updateOutreachRuntime,
  type OutreachActivityInput,
  type OutreachRuntime,
} from "./config";
import { failStuckPublishing } from "./queue-repository";
import { runAnalyst } from "./agents/analyst";
import { runDispatcher, type DispatchFailure } from "./agents/dispatcher";
import { runPulse } from "./agents/pulse";
import { runStrategist } from "./agents/strategist";
import { CHANNEL_LABELS, type OutreachAgentId, type OutreachConfig } from "./types";

const MINUTE = 60_000;

/** Minimum gap between runs per agent; 0 = every tick. */
export const AGENT_CADENCE_MS: Record<OutreachAgentId, number> = {
  outreach_strategist: 15 * MINUTE,
  outreach_pulse: 24 * 60 * MINUTE,
  outreach_dispatcher: 0,
  outreach_analyst: 24 * 60 * MINUTE,
};

const AGENT_ORDER: readonly OutreachAgentId[] = [
  "outreach_strategist",
  "outreach_pulse",
  "outreach_dispatcher",
  "outreach_analyst",
];

export interface AgentRunOutput {
  summary: string;
  /** Dispatcher only: permanently failed rows to alert on. */
  failures?: DispatchFailure[];
  /** Dispatcher only: more due rows remain, tick again soon. */
  hasMore?: boolean;
  /** Skip the activity-log line (an idle Dispatcher tick is not news). */
  quiet?: boolean;
}

export type AgentRunner = () => Promise<AgentRunOutput>;

export interface OrchestratorDeps {
  now?: Date;
  host?: string;
  getConfig?: () => Promise<OutreachConfig>;
  getRuntime?: () => Promise<OutreachRuntime>;
  updateRuntime?: (mutator: (prev: OutreachRuntime) => OutreachRuntime) => Promise<OutreachRuntime>;
  log?: (entry: OutreachActivityInput) => Promise<void>;
  failStuck?: (now: Date) => Promise<number>;
  notify?: (html: string) => Promise<boolean>;
  agents?: Partial<Record<OutreachAgentId, AgentRunner>>;
}

export interface AgentRunRecord {
  agent: OutreachAgentId;
  summary: string;
  error: string | null;
  durationMs: number;
}

export interface OutreachTickResult {
  paused: boolean;
  ran: AgentRunRecord[];
  hasMore: boolean;
}

const DEFAULT_RUNNERS: Record<OutreachAgentId, AgentRunner> = {
  outreach_strategist: async () => ({ summary: (await runStrategist()).summary }),
  outreach_pulse: async () => ({ summary: (await runPulse()).summary }),
  outreach_dispatcher: async () => {
    const out = await runDispatcher();
    return { summary: out.summary, failures: out.failures, hasMore: out.hasMore, quiet: out.claimed === 0 && out.failed === 0 };
  },
  outreach_analyst: async () => ({ summary: (await runAnalyst()).summary }),
};

export function isAgentDue(
  agent: OutreachAgentId,
  runtime: Pick<OutreachRuntime, "lastRunAt" | "runNowRequests">,
  now: Date,
): boolean {
  if (runtime.runNowRequests[agent]) return true;
  const cadence = AGENT_CADENCE_MS[agent];
  if (cadence === 0) return true;
  const last = runtime.lastRunAt[agent];
  if (!last) return true;
  const lastMs = Date.parse(last);
  return !Number.isFinite(lastMs) || now.getTime() - lastMs >= cadence;
}

function failureAlert(failures: DispatchFailure[]): string {
  const lines = failures
    .slice(0, 5)
    .map((f) => `${escapeHtml(CHANNEL_LABELS[f.channel])}: ${code(f.error.slice(0, 120))}`);
  const more = failures.length > 5 ? `\n+${failures.length - 5} more` : "";
  return `${b("Outreach: post failed permanently")}\n${lines.join("\n")}${more}\nRetry from /admin/outreach.`;
}

export async function runOutreachTick(deps: OrchestratorDeps = {}): Promise<OutreachTickResult> {
  const now = deps.now ?? new Date();
  const host = deps.host ?? os.hostname();
  const getConfig = deps.getConfig ?? getOutreachConfig;
  const getRuntime = deps.getRuntime ?? getOutreachRuntime;
  const updateRuntime = deps.updateRuntime ?? updateOutreachRuntime;
  const log = deps.log ?? logOutreachActivity;
  const notify = deps.notify ?? ((html: string) => sendTelegramMessage(html, { disableNotification: false }));
  const runners = { ...DEFAULT_RUNNERS, ...(deps.agents ?? {}) };

  const [config, runtime] = await Promise.all([getConfig(), getRuntime()]);
  const ran: AgentRunRecord[] = [];
  let hasMore = false;

  if (config.paused) {
    await updateRuntime((prev) => ({ ...prev, workerHost: host, workerHeartbeatAt: now.toISOString() }));
    return { paused: true, ran, hasMore };
  }

  try {
    const stuck = await (deps.failStuck ?? failStuckPublishing)(now);
    if (stuck > 0) {
      await log({
        agentId: "outreach_dispatcher",
        level: "warn",
        summary: `${stuck} post(s) were stuck in publishing and were marked failed; check the channel before retrying`,
      });
    }
  } catch (err) {
    console.warn("[outreach] stuck-publishing sweep failed:", err instanceof Error ? err.message : err);
  }

  const requestsSeen = { ...runtime.runNowRequests };

  for (const agent of AGENT_ORDER) {
    if (!isAgentDue(agent, runtime, now)) continue;

    const started = Date.now();
    let record: AgentRunRecord;
    try {
      const out = await runners[agent]();
      record = { agent, summary: out.summary, error: null, durationMs: Date.now() - started };
      if (!out.quiet) {
        await log({ agentId: agent, level: "info", summary: out.summary, durationMs: record.durationMs });
      }
      if (out.hasMore) hasMore = true;
      if (out.failures && out.failures.length > 0) {
        await log({
          agentId: agent,
          level: "error",
          summary: `${out.failures.length} post(s) failed permanently: ${out.failures.map((f) => `${f.channel} (${f.error})`).join("; ")}`.slice(0, 480),
        });
        await notify(failureAlert(out.failures)).catch(() => false);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      record = { agent, summary: "", error: message, durationMs: Date.now() - started };
      await log({ agentId: agent, level: "error", summary: `Run failed: ${message}`, durationMs: record.durationMs });
    }
    ran.push(record);
  }

  await updateRuntime((prev) => {
    const next: OutreachRuntime = {
      ...prev,
      workerHost: host,
      workerHeartbeatAt: now.toISOString(),
      lastRunAt: { ...prev.lastRunAt },
      lastSummary: { ...prev.lastSummary },
      lastError: { ...prev.lastError },
      runNowRequests: { ...prev.runNowRequests },
    };
    for (const r of ran) {
      next.lastRunAt[r.agent] = now.toISOString();
      if (r.error) {
        next.lastError[r.agent] = r.error;
      } else {
        next.lastError[r.agent] = null;
        next.lastSummary[r.agent] = r.summary;
      }
      // Only clear the request we acted on; a newer one that landed mid-tick stays.
      if (requestsSeen[r.agent] && next.runNowRequests[r.agent] === requestsSeen[r.agent]) {
        delete next.runNowRequests[r.agent];
      }
    }
    return next;
  });

  return { paused: false, ran, hasMore };
}
