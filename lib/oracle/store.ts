import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import {
  createEmptyTelemetry,
  type OracleCommandQueue,
  type OracleCommandRecord,
  type OraclePendingCommand,
  type OracleTelemetry,
} from "./types";

const SYSTEM_SESSION_ID = "system:oracle-server";

const KEYS = {
  telemetry: "sourced:oracle_server_telemetry",
  commands: "sourced:oracle_server_commands",
} as const;

const EVENT_TYPES = {
  telemetry: "oracle_server_telemetry",
  commands: "oracle_server_commands",
} as const;

function deterministicId(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function readEventJson<T>(key: string): Promise<T | null> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("events")
    .select("metadata")
    .eq("id", deterministicId(key))
    .maybeSingle();

  if (error) throw new Error(`oracle-store read(${key}): ${error.message}`);
  if (!data || !data.metadata || typeof data.metadata !== "object") return null;
  return data.metadata as T;
}

async function writeEventJson(key: string, eventType: string, metadata: unknown): Promise<void> {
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
  if (error) throw new Error(`oracle-store write(${key}): ${error.message}`);
}

function mergeTelemetry(stored: Partial<OracleTelemetry> | null): OracleTelemetry {
  const def = createEmptyTelemetry();
  if (!stored) return def;
  return {
    ...def,
    ...stored,
    loadAvg: Array.isArray(stored.loadAvg) && stored.loadAvg.length === 3
      ? (stored.loadAvg as [number, number, number])
      : def.loadAvg,
    ollama: stored.ollama && typeof stored.ollama === "object"
      ? {
          up: Boolean(stored.ollama.up),
          models: Array.isArray(stored.ollama.models) ? stored.ollama.models : [],
        }
      : def.ollama,
    omniroute: stored.omniroute && typeof stored.omniroute === "object"
      ? {
          up: Boolean(stored.omniroute.up),
          modelCount: Number(stored.omniroute.modelCount ?? 0),
        }
      : def.omniroute,
    pm2: Array.isArray(stored.pm2) ? stored.pm2 : [],
    systemd: Array.isArray(stored.systemd) ? stored.systemd : [],
    docker: Array.isArray(stored.docker) ? stored.docker : [],
    topProcesses: Array.isArray(stored.topProcesses) ? stored.topProcesses : [],
    samples: Array.isArray(stored.samples) ? stored.samples : [],
    commandHistory: Array.isArray(stored.commandHistory) ? stored.commandHistory : [],
  };
}

export async function getOracleTelemetry(): Promise<OracleTelemetry> {
  const stored = await readEventJson<Partial<OracleTelemetry>>(KEYS.telemetry);
  return mergeTelemetry(stored);
}

export async function saveOracleTelemetry(telemetry: OracleTelemetry): Promise<OracleTelemetry> {
  const trimmed: OracleTelemetry = {
    ...telemetry,
    samples: telemetry.samples.slice(-24),
    commandHistory: telemetry.commandHistory.slice(0, 30),
  };
  await writeEventJson(KEYS.telemetry, EVENT_TYPES.telemetry, trimmed);
  return trimmed;
}

export async function getPendingOracleCommands(): Promise<OraclePendingCommand[]> {
  const stored = await readEventJson<Partial<OracleCommandQueue>>(KEYS.commands);
  return Array.isArray(stored?.pending) ? stored.pending : [];
}

export async function enqueueOracleCommand(
  cmd: Omit<OraclePendingCommand, "id" | "requestedAt">,
): Promise<OraclePendingCommand> {
  const current = await getPendingOracleCommands();
  const nextCmd: OraclePendingCommand = {
    ...cmd,
    id: randomUUID(),
    requestedAt: new Date().toISOString(),
  };
  const nextQueue: OracleCommandQueue = {
    pending: [...current.slice(-19), nextCmd],
  };
  await writeEventJson(KEYS.commands, EVENT_TYPES.commands, nextQueue);
  return nextCmd;
}

export async function claimPendingOracleCommands(): Promise<OraclePendingCommand[]> {
  const current = await getPendingOracleCommands();
  if (current.length === 0) return [];
  await writeEventJson(KEYS.commands, EVENT_TYPES.commands, { pending: [] });
  return current;
}

export async function appendCommandHistory(record: OracleCommandRecord): Promise<void> {
  const current = await getOracleTelemetry();
  await saveOracleTelemetry({
    ...current,
    commandHistory: [record, ...current.commandHistory].slice(0, 30),
  });
}
