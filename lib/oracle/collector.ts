import "server-only";
import { execFile } from "node:child_process";
import { omniRouteHeaders } from "@/lib/llm/providers/omniroute";
import { readFile } from "node:fs/promises";
import os from "node:os";
import { promisify } from "node:util";
import {
  ALLOWED_PM2_APPS,
  CONTROLLABLE_SYSTEMD_UNITS,
  isValidContainerName,
  isValidModelName,
  MANAGED_SYSTEMD_UNITS,
  type DockerContainerInfo,
  type HostProcessInfo,
  type OllamaModelInfo,
  type OracleCommandRecord,
  type OraclePendingCommand,
  type OracleTelemetry,
  type Pm2ProcessInfo,
  type ServiceState,
  type SystemdServiceInfo,
} from "./types";
import {
  appendCommandHistory,
  claimPendingOracleCommands,
  getOracleTelemetry,
  saveOracleTelemetry,
} from "./store";

const execFileAsync = promisify(execFile);

async function runCmd(
  bin: string,
  args: string[],
  timeoutMs = 5_000,
): Promise<{ ok: boolean; exitCode: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
    });
    return { ok: true, exitCode: 0, stdout: stdout ?? "", stderr: stderr ?? "" };
  } catch (err: unknown) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      exitCode: typeof e.code === "number" ? e.code : 1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? e.message ?? "Command failed",
    };
  }
}

let prevCpuTimes: { idle: number; total: number } | null = null;

function sampleCpuPct(): number {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
  }
  if (!prevCpuTimes) {
    prevCpuTimes = { idle, total };
    const load1m = os.loadavg()[0] ?? 0;
    return Math.min(100, Math.round((load1m / Math.max(1, cpus.length)) * 100));
  }
  const diffIdle = idle - prevCpuTimes.idle;
  const diffTotal = total - prevCpuTimes.total;
  prevCpuTimes = { idle, total };
  if (diffTotal <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((diffTotal - diffIdle) / diffTotal) * 100)));
}

async function readLinuxMemory(): Promise<{
  total: number;
  used: number;
  available: number;
  pct: number;
}> {
  const totalFallback = os.totalmem();
  const freeFallback = os.freemem();
  if (process.platform !== "linux") {
    const used = Math.max(0, totalFallback - freeFallback);
    return {
      total: totalFallback,
      used,
      available: freeFallback,
      pct: totalFallback > 0 ? Math.round((used / totalFallback) * 100) : 0,
    };
  }

  try {
    const raw = await readFile("/proc/meminfo", "utf8");
    const map = new Map<string, number>();
    for (const line of raw.split("\n")) {
      const m = line.match(/^([^:]+):\s+(\d+)\s+kB/);
      if (m) map.set(m[1], Number(m[2]) * 1024);
    }
    const total = map.get("MemTotal") ?? totalFallback;
    const available = map.get("MemAvailable") ?? freeFallback;
    const used = Math.max(0, total - available);
    return {
      total,
      used,
      available,
      pct: total > 0 ? Math.round((used / total) * 100) : 0,
    };
  } catch {
    const used = Math.max(0, totalFallback - freeFallback);
    return {
      total: totalFallback,
      used,
      available: freeFallback,
      pct: totalFallback > 0 ? Math.round((used / totalFallback) * 100) : 0,
    };
  }
}

async function readRootDisk(): Promise<{
  total: number;
  used: number;
  avail: number;
  pct: number;
}> {
  if (process.platform === "win32") {
    return { total: 0, used: 0, avail: 0, pct: 0 };
  }
  const res = await runCmd("df", ["-B1", "/"]);
  if (!res.ok) return { total: 0, used: 0, avail: 0, pct: 0 };
  const lines = res.stdout.trim().split("\n");
  const last = lines[lines.length - 1]?.trim().split(/\s+/) ?? [];
  const total = Number(last[1] ?? 0);
  const used = Number(last[2] ?? 0);
  const avail = Number(last[3] ?? 0);
  const pct = total > 0 ? Math.round((used / total) * 100) : 0;
  return { total, used, avail, pct };
}

async function probeOllama(): Promise<{ up: boolean; models: OllamaModelInfo[] }> {
  const base = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
  try {
    const [tagsRes, psRes] = await Promise.all([
      fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(3_000) }),
      fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(3_000) }).catch(() => null),
    ]);
    if (!tagsRes.ok) return { up: false, models: [] };
    const tagsJson = (await tagsRes.json()) as {
      models?: Array<{ name?: string; size?: number }>;
    };
    const loadedNames = new Set<string>();
    if (psRes && psRes.ok) {
      const psJson = (await psRes.json()) as { models?: Array<{ name?: string }> };
      for (const m of psJson.models ?? []) {
        if (m.name) loadedNames.add(m.name);
      }
    }
    const models: OllamaModelInfo[] = (tagsJson.models ?? [])
      .filter((m) => typeof m.name === "string")
      .map((m) => ({
        name: m.name!,
        sizeBytes: Number(m.size ?? 0),
        loaded: loadedNames.has(m.name!),
      }));
    return { up: true, models };
  } catch {
    return { up: false, models: [] };
  }
}

async function probeOmniroute(): Promise<{ up: boolean; modelCount: number }> {
  const base = (process.env.OMNIROUTE_URL || "http://127.0.0.1:20128").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/v1/models`, {
      headers: omniRouteHeaders(),
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) return { up: false, modelCount: 0 };
    const json = (await res.json()) as { data?: unknown[] };
    return { up: true, modelCount: Array.isArray(json.data) ? json.data.length : 0 };
  } catch {
    return { up: false, modelCount: 0 };
  }
}

async function readPm2Processes(): Promise<Pm2ProcessInfo[]> {
  if (process.platform === "win32") return [];
  const res = await runCmd("pm2", ["jlist"], 4_000);
  if (!res.ok) return [];
  try {
    const arr = JSON.parse(res.stdout) as Array<{
      name?: string;
      pid?: number;
      pm2_env?: { status?: string; pm_uptime?: number; restart_time?: number };
      monit?: { cpu?: number; memory?: number };
    }>;
    if (!Array.isArray(arr)) return [];
    const now = Date.now();
    return arr.map((p) => ({
      name: String(p.name ?? "unknown"),
      pid: Number(p.pid ?? 0),
      status: String(p.pm2_env?.status ?? "unknown"),
      cpu: Number(p.monit?.cpu ?? 0),
      memoryBytes: Number(p.monit?.memory ?? 0),
      uptimeMs: p.pm2_env?.pm_uptime ? Math.max(0, now - p.pm2_env.pm_uptime) : 0,
      restarts: Number(p.pm2_env?.restart_time ?? 0),
    }));
  } catch {
    return [];
  }
}

async function readSystemdServices(): Promise<SystemdServiceInfo[]> {
  if (process.platform !== "linux") return [];
  const results = await Promise.all(
    MANAGED_SYSTEMD_UNITS.map(async (meta): Promise<SystemdServiceInfo> => {
      const res = await runCmd(
        "systemctl",
        ["show", meta.unit, "--property=ActiveState,SubState", "--no-pager"],
        3_000,
      );
      let activeState: ServiceState = "unknown";
      let subState = "unknown";
      if (res.ok) {
        for (const line of res.stdout.split("\n")) {
          if (line.startsWith("ActiveState=")) {
            const val = line.slice("ActiveState=".length).trim();
            if (val === "active" || val === "inactive" || val === "failed" || val === "activating") {
              activeState = val;
            }
          } else if (line.startsWith("SubState=")) {
            subState = line.slice("SubState=".length).trim() || "unknown";
          }
        }
      }
      return {
        unit: meta.unit,
        label: meta.label,
        description: meta.description,
        category: meta.category,
        activeState,
        subState,
        controllable: meta.controllable,
      };
    }),
  );
  return results;
}

async function readDockerContainers(): Promise<DockerContainerInfo[]> {
  if (process.platform !== "linux") return [];
  const res = await runCmd(
    "sudo",
    ["-n", "docker", "ps", "-a", "--format", "{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Ports}}"],
    5_000,
  );
  if (!res.ok) return [];
  return res.stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [id = "", name = "", image = "", state = "", status = "", ports = ""] = line.split("\t");
      return { id, name, image, state, status, ports };
    })
    .sort((a, b) => {
      const aRun = a.state === "running" ? 0 : 1;
      const bRun = b.state === "running" ? 0 : 1;
      return aRun - bRun || a.name.localeCompare(b.name);
    });
}

async function readTopProcesses(): Promise<HostProcessInfo[]> {
  if (process.platform !== "linux") return [];
  const res = await runCmd(
    "ps",
    ["-eo", "pid,comm,%cpu,%mem", "--sort=-%cpu", "--no-headers"],
    3_000,
  );
  if (!res.ok) return [];
  return res.stdout
    .trim()
    .split("\n")
    .slice(0, 8)
    .map((line) => {
      const parts = line.trim().split(/\s+/);
      return {
        pid: Number(parts[0] ?? 0),
        command: parts[1] ?? "unknown",
        cpuPct: Number(parts[2] ?? 0),
        memPct: Number(parts[3] ?? 0),
      };
    })
    .filter((p) => p.pid > 0);
}

export async function collectAndPublishOracleTelemetry(hostOverride?: string): Promise<OracleTelemetry> {
  const [prev, mem, disk, ollama, omniroute, pm2, systemd, docker, topProcesses] = await Promise.all([
    getOracleTelemetry(),
    readLinuxMemory(),
    readRootDisk(),
    probeOllama(),
    probeOmniroute(),
    readPm2Processes(),
    readSystemdServices(),
    readDockerContainers(),
    readTopProcesses(),
  ]);

  const cpuPct = sampleCpuPct();
  const rawLoad = os.loadavg();
  const loadAvg: [number, number, number] = [
    Number((rawLoad[0] ?? 0).toFixed(2)),
    Number((rawLoad[1] ?? 0).toFixed(2)),
    Number((rawLoad[2] ?? 0).toFixed(2)),
  ];
  const nowIso = new Date().toISOString();

  const nextSamples = [
    ...prev.samples,
    { ts: nowIso, cpuPct, memPct: mem.pct, load1m: loadAvg[0] },
  ].slice(-24);

  const telemetry: OracleTelemetry = {
    host: hostOverride || os.hostname(),
    arch: os.arch(),
    platform: os.platform(),
    uptimeSec: Math.floor(os.uptime()),
    collectedAt: nowIso,
    cpuCount: os.cpus().length,
    cpuPct,
    loadAvg,
    memTotalBytes: mem.total,
    memUsedBytes: mem.used,
    memAvailableBytes: mem.available,
    memPct: mem.pct,
    diskTotalBytes: disk.total,
    diskUsedBytes: disk.used,
    diskAvailBytes: disk.avail,
    diskPct: disk.pct,
    ollama,
    omniroute,
    pm2,
    systemd,
    docker,
    topProcesses,
    samples: nextSamples,
    commandHistory: prev.commandHistory,
  };

  return saveOracleTelemetry(telemetry);
}

async function executeSafeCommand(cmd: OraclePendingCommand): Promise<OracleCommandRecord> {
  const finishedAt = () => new Date().toISOString();

  if (cmd.kind === "pm2") {
    if (!ALLOWED_PM2_APPS.has(cmd.target)) {
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: false,
        exitCode: 1,
        output: `Blocked PM2 target: ${cmd.target}`,
      };
    }
    if (cmd.action === "logs") {
      const res = await runCmd("pm2", ["logs", cmd.target, "--lines", "40", "--nostream"], 5_000);
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: res.ok,
        exitCode: res.exitCode,
        output: (res.stdout || res.stderr || "No log output").slice(-4000),
      };
    }
    if (cmd.action === "restart" || cmd.action === "stop" || cmd.action === "start") {
      // Record success first when restarting self so the response is persisted before SIGINT.
      const record: OracleCommandRecord = {
        ...cmd,
        finishedAt: finishedAt(),
        ok: true,
        exitCode: 0,
        output: `Dispatched pm2 ${cmd.action} ${cmd.target}`,
      };
      await appendCommandHistory(record);
      setTimeout(() => {
        void runCmd("pm2", [cmd.action, cmd.target], 10_000);
      }, 250);
      return record;
    }
  }

  if (cmd.kind === "systemd") {
    if (!CONTROLLABLE_SYSTEMD_UNITS.has(cmd.target)) {
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: false,
        exitCode: 1,
        output: `Blocked systemd unit: ${cmd.target}`,
      };
    }
    if (cmd.action === "status") {
      const res = await runCmd("systemctl", ["status", cmd.target, "--no-pager", "-n", "15"], 5_000);
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: res.ok,
        exitCode: res.exitCode,
        output: (res.stdout || res.stderr).slice(-4000),
      };
    }
    if (cmd.action === "start" || cmd.action === "stop" || cmd.action === "restart") {
      const res = await runCmd("sudo", ["-n", "systemctl", cmd.action, cmd.target], 20_000);
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: res.ok,
        exitCode: res.exitCode,
        output: res.ok
          ? `systemctl ${cmd.action} ${cmd.target} succeeded`
          : (res.stderr || res.stdout).slice(-2000),
      };
    }
  }

  if (cmd.kind === "docker") {
    if (!isValidContainerName(cmd.target)) {
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: false,
        exitCode: 1,
        output: `Invalid container name: ${cmd.target}`,
      };
    }
    if (cmd.action === "logs") {
      const res = await runCmd("sudo", ["-n", "docker", "logs", "--tail", "40", cmd.target], 8_000);
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: res.ok,
        exitCode: res.exitCode,
        output: ((res.stdout || "") + (res.stderr ? `\n${res.stderr}` : "")).trim().slice(-4000) || "No logs",
      };
    }
    if (cmd.action === "start" || cmd.action === "stop" || cmd.action === "restart") {
      const res = await runCmd("sudo", ["-n", "docker", cmd.action, cmd.target], 30_000);
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: res.ok,
        exitCode: res.exitCode,
        output: (res.stdout || res.stderr || `docker ${cmd.action} ${cmd.target} done`).trim().slice(-2000),
      };
    }
  }

  if (cmd.kind === "ollama") {
    if (!isValidModelName(cmd.target)) {
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: false,
        exitCode: 1,
        output: `Invalid model name: ${cmd.target}`,
      };
    }
    if (cmd.action === "unload") {
      const base = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
      try {
        const res = await fetch(`${base}/api/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: cmd.target, keep_alive: 0 }),
          signal: AbortSignal.timeout(10_000),
        });
        return {
          ...cmd,
          finishedAt: finishedAt(),
          ok: res.ok,
          exitCode: res.ok ? 0 : 1,
          output: res.ok ? `Unloaded ${cmd.target} from RAM` : `HTTP ${res.status}`,
        };
      } catch (err) {
        return {
          ...cmd,
          finishedAt: finishedAt(),
          ok: false,
          exitCode: 1,
          output: err instanceof Error ? err.message : String(err),
        };
      }
    }
    if (cmd.action === "pull") {
      const res = await runCmd("ollama", ["pull", cmd.target], 120_000);
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: res.ok,
        exitCode: res.exitCode,
        output: (res.stdout || res.stderr || `Pulled ${cmd.target}`).trim().slice(-2000),
      };
    }
  }

  if (cmd.kind === "host") {
    if (cmd.action === "refresh") {
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: true,
        exitCode: 0,
        output: "Telemetry refreshed",
      };
    }
    if (cmd.action === "df") {
      const res = await runCmd("df", ["-h"], 4_000);
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: res.ok,
        exitCode: res.exitCode,
        output: (res.stdout || res.stderr).trim().slice(-3000),
      };
    }
    if (cmd.action === "free") {
      const res = await runCmd("free", ["-h"], 4_000);
      return {
        ...cmd,
        finishedAt: finishedAt(),
        ok: res.ok,
        exitCode: res.exitCode,
        output: (res.stdout || res.stderr).trim().slice(-3000),
      };
    }
  }

  return {
    ...cmd,
    finishedAt: finishedAt(),
    ok: false,
    exitCode: 1,
    output: `Unsupported command: ${cmd.kind}:${cmd.action}`,
  };
}

let lastTelemetryAtMs = 0;
const TELEMETRY_INTERVAL_MS = 20_000;

export async function runOracleBridgeTick(host: string): Promise<void> {
  const pending = await claimPendingOracleCommands();
  let hadCommands = false;
  for (const cmd of pending) {
    hadCommands = true;
    const record = await executeSafeCommand(cmd);
    // pm2 restart/stop/start already persisted its own record before triggering async restart.
    if (!(cmd.kind === "pm2" && (cmd.action === "restart" || cmd.action === "stop" || cmd.action === "start"))) {
      await appendCommandHistory(record);
    }
  }

  const now = Date.now();
  if (hadCommands || now - lastTelemetryAtMs >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryAtMs = now;
    await collectAndPublishOracleTelemetry(host);
  }
}
