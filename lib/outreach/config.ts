import "server-only";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { deterministicId, readEventJson, writeEventJson } from "@/lib/agents/state-store";
import {
  DEFAULT_OUTREACH_CONFIG,
  DEFAULT_OUTREACH_WEIGHTS,
  HOOK_STYLES,
  OUTREACH_CHANNELS,
  isOutreachChannel,
  type OutreachAgentId,
  type OutreachChannel,
  type OutreachConfig,
  type OutreachWeights,
} from "./types";

/**
 * Outreach settings live in the existing `events` table under the crew's
 * system session (the same deterministic-id pattern as lib/agents/state-store.ts).
 * There is no `settings` / `activity_log` table in this schema, and the shared
 * Supabase instance rule allows only `outreach_queue` as a new table.
 */
const SYSTEM_SESSION_ID = "system:agent-crew";

export const OUTREACH_KEYS = {
  config: "sourced:outreach_config",
  weights: "sourced:outreach_weights",
  runtime: "sourced:outreach_runtime",
} as const;

const EVENT_TYPES = {
  config: "outreach_config",
  weights: "outreach_weights",
  runtime: "outreach_runtime",
  activity: "outreach_activity",
} as const;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** Merges stored (possibly partial / malformed) config onto safe defaults. Pure. */
export function normalizeOutreachConfig(stored: unknown): OutreachConfig {
  const def = DEFAULT_OUTREACH_CONFIG;
  const raw = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};

  const quietRaw = raw.quietHoursUtc && typeof raw.quietHoursUtc === "object" ? (raw.quietHoursUtc as Record<string, unknown>) : {};
  const capsRaw =
    raw.dailyCapsByChannel && typeof raw.dailyCapsByChannel === "object"
      ? (raw.dailyCapsByChannel as Record<string, unknown>)
      : {};

  const dailyCapsByChannel = {} as Record<OutreachChannel, number>;
  for (const channel of OUTREACH_CHANNELS) {
    dailyCapsByChannel[channel] = clampInt(capsRaw[channel], 0, 50, def.dailyCapsByChannel[channel]);
  }

  const enabledChannels = Array.isArray(raw.enabledChannels)
    ? Array.from(new Set(raw.enabledChannels.filter(isOutreachChannel)))
    : [...def.enabledChannels];

  return {
    paused: typeof raw.paused === "boolean" ? raw.paused : def.paused,
    quietHoursUtc: {
      start: clampInt(quietRaw.start, 0, 23, def.quietHoursUtc.start),
      end: clampInt(quietRaw.end, 0, 23, def.quietHoursUtc.end),
    },
    dailyCapsByChannel,
    enabledChannels,
    pulsePostsPerDay: clampInt(raw.pulsePostsPerDay, 0, 3, def.pulsePostsPerDay),
    digestWeekdayUtc: clampInt(raw.digestWeekdayUtc, 0, 6, def.digestWeekdayUtc),
  };
}

function normalizeHours(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) return [...fallback];
  const hours = Array.from(
    new Set(value.filter((h): h is number => typeof h === "number" && Number.isInteger(h) && h >= 0 && h <= 23)),
  );
  return hours.length > 0 ? hours.slice(0, 6) : [...fallback];
}

/** Merges stored weights onto safe defaults and renormalizes hook weights to sum to 1. Pure. */
export function normalizeOutreachWeights(stored: unknown): OutreachWeights {
  const def = DEFAULT_OUTREACH_WEIGHTS;
  const raw = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};

  const weightsRaw =
    raw.hookStyleWeights && typeof raw.hookStyleWeights === "object"
      ? (raw.hookStyleWeights as Record<string, unknown>)
      : {};
  const hookStyleWeights = { ...def.hookStyleWeights };
  let total = 0;
  for (const style of HOOK_STYLES) {
    const w = weightsRaw[style];
    hookStyleWeights[style] = typeof w === "number" && Number.isFinite(w) && w > 0 ? w : def.hookStyleWeights[style];
    total += hookStyleWeights[style];
  }
  for (const style of HOOK_STYLES) {
    hookStyleWeights[style] = hookStyleWeights[style] / total;
  }

  const hoursRaw =
    raw.bestHoursUtcByChannel && typeof raw.bestHoursUtcByChannel === "object"
      ? (raw.bestHoursUtcByChannel as Record<string, unknown>)
      : {};
  const bestHoursUtcByChannel = {} as Record<OutreachChannel, number[]>;
  for (const channel of OUTREACH_CHANNELS) {
    bestHoursUtcByChannel[channel] = normalizeHours(hoursRaw[channel], def.bestHoursUtcByChannel[channel]);
  }

  return {
    hookStyleWeights,
    bestHoursUtcByChannel,
    sampleSize: clampInt(raw.sampleSize, 0, 1_000_000, 0),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
  };
}

export async function getOutreachConfig(): Promise<OutreachConfig> {
  return normalizeOutreachConfig(await readEventJson<unknown>(OUTREACH_KEYS.config));
}

export async function updateOutreachConfig(
  mutator: (prev: OutreachConfig) => OutreachConfig,
): Promise<OutreachConfig> {
  const prev = await getOutreachConfig();
  const next = normalizeOutreachConfig(mutator(prev));
  await writeEventJson(OUTREACH_KEYS.config, EVENT_TYPES.config, next);
  return next;
}

export async function getOutreachWeights(): Promise<OutreachWeights> {
  return normalizeOutreachWeights(await readEventJson<unknown>(OUTREACH_KEYS.weights));
}

export async function saveOutreachWeights(weights: OutreachWeights): Promise<OutreachWeights> {
  const next = normalizeOutreachWeights(weights);
  await writeEventJson(OUTREACH_KEYS.weights, EVENT_TYPES.weights, next);
  return next;
}

/** Per-agent cadence bookkeeping + worker heartbeat + admin "run now" requests. */
export interface OutreachRuntime {
  workerHost: string | null;
  workerHeartbeatAt: string | null;
  lastRunAt: Partial<Record<OutreachAgentId, string>>;
  lastSummary: Partial<Record<OutreachAgentId, string>>;
  lastError: Partial<Record<OutreachAgentId, string | null>>;
  runNowRequests: Partial<Record<OutreachAgentId, string>>;
}

export function normalizeOutreachRuntime(stored: unknown): OutreachRuntime {
  const raw = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const strMap = (v: unknown): Partial<Record<OutreachAgentId, string>> => {
    const out: Partial<Record<OutreachAgentId, string>> = {};
    for (const [k, val] of Object.entries(obj(v))) {
      if (typeof val === "string") out[k as OutreachAgentId] = val;
    }
    return out;
  };
  const lastErrors: Partial<Record<OutreachAgentId, string | null>> = {};
  for (const [k, val] of Object.entries(obj(raw.lastError))) {
    if (typeof val === "string" || val === null) lastErrors[k as OutreachAgentId] = typeof val === "string" ? val : null;
  }
  return {
    workerHost: typeof raw.workerHost === "string" ? raw.workerHost : null,
    workerHeartbeatAt: typeof raw.workerHeartbeatAt === "string" ? raw.workerHeartbeatAt : null,
    lastRunAt: strMap(raw.lastRunAt),
    lastSummary: strMap(raw.lastSummary),
    lastError: lastErrors,
    runNowRequests: strMap(raw.runNowRequests),
  };
}

export async function getOutreachRuntime(): Promise<OutreachRuntime> {
  return normalizeOutreachRuntime(await readEventJson<unknown>(OUTREACH_KEYS.runtime));
}

export async function updateOutreachRuntime(
  mutator: (prev: OutreachRuntime) => OutreachRuntime,
): Promise<OutreachRuntime> {
  const prev = await getOutreachRuntime();
  const next = normalizeOutreachRuntime(mutator(prev));
  await writeEventJson(OUTREACH_KEYS.runtime, EVENT_TYPES.runtime, next);
  return next;
}

export interface OutreachActivityInput {
  agentId: OutreachAgentId;
  level: "info" | "warn" | "error";
  summary: string;
  durationMs?: number;
  metadata?: Record<string, unknown>;
}

/**
 * Telemetry line for one agent run (spec §3.4). Appended as its own `events`
 * row under the crew system session, so it never shows up in public analytics
 * (lib/analytics/queries.ts filters `system:%` sessions). Never throws.
 */
export async function logOutreachActivity(entry: OutreachActivityInput): Promise<void> {
  try {
    const supabase = getSupabaseServerClient();
    const ts = new Date().toISOString();
    const { error } = await supabase.from("events").upsert(
      {
        id: deterministicId(`${EVENT_TYPES.activity}:${entry.agentId}:${ts}:${Math.random().toString(36).slice(2, 8)}`),
        event_type: EVENT_TYPES.activity,
        session_id: SYSTEM_SESSION_ID,
        metadata: {
          agent_id: entry.agentId,
          level: entry.level,
          summary: entry.summary.slice(0, 500),
          ts,
          ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
          ...(entry.metadata ?? {}),
        },
      },
      { onConflict: "id" },
    );
    if (error) console.warn(`[outreach] activity log write failed: ${error.message}`);
  } catch (err) {
    console.warn("[outreach] activity log write failed:", err instanceof Error ? err.message : err);
  }
}

export interface OutreachActivityRow {
  agentId: OutreachAgentId;
  level: "info" | "warn" | "error";
  summary: string;
  ts: string;
}

export async function listOutreachActivity(limit = 20): Promise<OutreachActivityRow[]> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("events")
    .select("metadata, created_at")
    .eq("session_id", SYSTEM_SESSION_ID)
    .eq("event_type", EVENT_TYPES.activity)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`listOutreachActivity failed: ${error.message}`);

  return (data ?? []).flatMap((row: { metadata?: Record<string, unknown> | null; created_at?: string }) => {
    const m = row.metadata ?? {};
    const agentId = m.agent_id;
    if (typeof agentId !== "string" || typeof m.summary !== "string") return [];
    const level = m.level === "warn" || m.level === "error" ? m.level : "info";
    return [
      {
        agentId: agentId as OutreachAgentId,
        level,
        summary: m.summary,
        ts: typeof m.ts === "string" ? m.ts : (row.created_at ?? ""),
      },
    ];
  });
}
