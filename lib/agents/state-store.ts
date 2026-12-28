import "server-only";
import { createHash } from "node:crypto";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import {
  AGENT_IDS,
  createDefaultConfig,
  createDefaultRuntime,
  isWorkerOnline,
  type AgentConfigState,
  type AgentId,
  type AgentRuntimeState,
  type DistributionPack,
  type TeamSnapshot,
} from "./types";

const SYSTEM_SESSION_ID = "system:agent-crew";

const KEYS = {
  config: "sourced:agent_crew_config",
  runtime: "sourced:agent_crew_runtime",
  vault: "sourced:agent_distribution_vault",
} as const;

const EVENT_TYPES = {
  config: "agent_crew_config",
  runtime: "agent_crew_runtime",
  vault: "agent_distribution_vault",
} as const;

export function deterministicId(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export async function readEventJson<T>(key: string): Promise<T | null> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("events")
    .select("metadata")
    .eq("id", deterministicId(key))
    .maybeSingle();

  if (error) throw new Error(`state-store read(${key}): ${error.message}`);
  if (!data || !data.metadata || typeof data.metadata !== "object") return null;
  return data.metadata as T;
}

export async function writeEventJson(key: string, eventType: string, metadata: unknown): Promise<void> {
  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("events").upsert(
    {
      id: deterministicId(key),
      event_type: eventType,
      session_id: SYSTEM_SESSION_ID,
      metadata,
    },
    { onConflict: "id" },
  );
  if (error) throw new Error(`state-store write(${key}): ${error.message}`);
}

function mergeConfig(stored: Partial<AgentConfigState> | null): AgentConfigState {
  const def = createDefaultConfig();
  if (!stored) return def;

  const agents = { ...def.agents };
  if (stored.agents && typeof stored.agents === "object") {
    for (const id of AGENT_IDS) {
      const entry = stored.agents[id];
      if (entry && typeof entry === "object") {
        agents[id] = {
          enabled: typeof entry.enabled === "boolean" ? entry.enabled : def.agents[id].enabled,
          intervalSec:
            typeof entry.intervalSec === "number" && Number.isFinite(entry.intervalSec)
              ? Math.max(60, Math.min(86_400, Math.round(entry.intervalSec)))
              : def.agents[id].intervalSec,
        };
      }
    }
  }

  return {
    autopilotEnabled: typeof stored.autopilotEnabled === "boolean" ? stored.autopilotEnabled : def.autopilotEnabled,
    quietAlerts: typeof stored.quietAlerts === "boolean" ? stored.quietAlerts : def.quietAlerts,
    pulseIntervalHours:
      typeof stored.pulseIntervalHours === "number" && Number.isFinite(stored.pulseIntervalHours)
        ? Math.max(1, Math.min(24, Math.round(stored.pulseIntervalHours)))
        : def.pulseIntervalHours,
    agents,
    runNowRequests:
      stored.runNowRequests && typeof stored.runNowRequests === "object"
        ? (stored.runNowRequests as Partial<Record<AgentId, string>>)
        : {},
    updatedAt: typeof stored.updatedAt === "string" ? stored.updatedAt : def.updatedAt,
  };
}

function mergeRuntime(stored: Partial<AgentRuntimeState> | null): AgentRuntimeState {
  const def = createDefaultRuntime();
  if (!stored) return def;

  const agents = { ...def.agents };
  if (stored.agents && typeof stored.agents === "object") {
    for (const id of AGENT_IDS) {
      const entry = stored.agents[id];
      if (entry && typeof entry === "object") {
        agents[id] = {
          status: entry.status === "working" || entry.status === "error" || entry.status === "idle" ? entry.status : "idle",
          lastRunAt: typeof entry.lastRunAt === "string" ? entry.lastRunAt : null,
          lastDurationMs: typeof entry.lastDurationMs === "number" ? entry.lastDurationMs : null,
          lastSummary: typeof entry.lastSummary === "string" ? entry.lastSummary : null,
          lastError: typeof entry.lastError === "string" ? entry.lastError : null,
          runsCount: typeof entry.runsCount === "number" ? entry.runsCount : 0,
          metrics: entry.metrics && typeof entry.metrics === "object" ? entry.metrics : {},
        };
      }
    }
  }

  return {
    workerHost: typeof stored.workerHost === "string" ? stored.workerHost : null,
    workerHeartbeatAt: typeof stored.workerHeartbeatAt === "string" ? stored.workerHeartbeatAt : null,
    activeAgent: stored.activeAgent ?? null,
    ollamaOk: typeof stored.ollamaOk === "boolean" ? stored.ollamaOk : null,
    omnirouteOk: typeof stored.omnirouteOk === "boolean" ? stored.omnirouteOk : null,
    agents,
    approvedClusters: Array.isArray(stored.approvedClusters) ? stored.approvedClusters : [],
    rejectedClusterKeys:
      stored.rejectedClusterKeys && typeof stored.rejectedClusterKeys === "object" ? stored.rejectedClusterKeys : {},
    sourceRoi: Array.isArray(stored.sourceRoi) ? stored.sourceRoi : [],
    activityLog: Array.isArray(stored.activityLog) ? stored.activityLog : [],
  };
}

export async function getAgentConfig(): Promise<AgentConfigState> {
  const stored = await readEventJson<Partial<AgentConfigState>>(KEYS.config);
  return mergeConfig(stored);
}

export async function updateAgentConfig(
  mutator: (prev: AgentConfigState) => AgentConfigState,
): Promise<AgentConfigState> {
  const prev = await getAgentConfig();
  const next = mergeConfig({
    ...mutator(prev),
    updatedAt: new Date().toISOString(),
  });
  await writeEventJson(KEYS.config, EVENT_TYPES.config, next);
  return next;
}

export async function getAgentRuntime(): Promise<AgentRuntimeState> {
  const stored = await readEventJson<Partial<AgentRuntimeState>>(KEYS.runtime);
  return mergeRuntime(stored);
}

export async function updateAgentRuntime(
  mutator: (prev: AgentRuntimeState) => AgentRuntimeState,
): Promise<AgentRuntimeState> {
  const prev = await getAgentRuntime();
  const mutated = mutator(prev);

  // Enforce bounded metadata payloads in events.
  const rejectedEntries = Object.entries(mutated.rejectedClusterKeys ?? {});
  const cappedRejected =
    rejectedEntries.length > 250
      ? Object.fromEntries(rejectedEntries.slice(rejectedEntries.length - 250))
      : mutated.rejectedClusterKeys ?? {};

  const next = mergeRuntime({
    ...mutated,
    activityLog: (mutated.activityLog ?? []).slice(0, 80),
    approvedClusters: (mutated.approvedClusters ?? []).slice(0, 50),
    rejectedClusterKeys: cappedRejected,
  });
  await writeEventJson(KEYS.runtime, EVENT_TYPES.runtime, next);
  return next;
}

export async function getDistributionPacks(): Promise<DistributionPack[]> {
  const stored = await readEventJson<{ packs?: unknown }>(KEYS.vault);
  if (!stored || !Array.isArray(stored.packs)) return [];
  return stored.packs as DistributionPack[];
}

export async function upsertDistributionPack(pack: DistributionPack): Promise<void> {
  const existing = await getDistributionPacks();
  const filtered = existing.filter((p) => p.ideaId !== pack.ideaId);
  const next = [pack, ...filtered].slice(0, 100);
  await writeEventJson(KEYS.vault, EVENT_TYPES.vault, { packs: next });
}

export function isTelegramConfigured(): boolean {
  const token = (process.env.SOURCED_TELEGRAM_BOT_TOKEN || "").trim();
  const rawId = (
    process.env.SOURCED_TELEGRAM_ALLOWED_USER_ID ||
    process.env.TELEGRAM_ALLOWED_USER_ID ||
    ""
  ).trim();
  const chatId = Number(rawId);
  return Boolean(token && Number.isInteger(chatId) && chatId > 0);
}

export async function getTeamSnapshot(): Promise<TeamSnapshot> {
  const [config, runtime, recentPacks] = await Promise.all([
    getAgentConfig(),
    getAgentRuntime(),
    getDistributionPacks(),
  ]);
  return {
    config,
    runtime,
    recentPacks,
    workerOnline: isWorkerOnline(runtime.workerHeartbeatAt),
    telegramConfigured: isTelegramConfigured(),
  };
}
