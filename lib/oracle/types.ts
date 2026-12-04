export type ServiceState = "active" | "inactive" | "failed" | "activating" | "unknown";

export interface SystemdServiceInfo {
  unit: string;
  label: string;
  description: string;
  category: "ai" | "tunnel" | "studio" | "infra";
  activeState: ServiceState;
  subState: string;
  controllable: boolean;
}

export interface DockerContainerInfo {
  id: string;
  name: string;
  image: string;
  state: string; // "running" | "exited" | "paused" | ...
  status: string; // "Up 5 weeks (healthy)"
  ports: string;
}

export interface Pm2ProcessInfo {
  name: string;
  pid: number;
  status: string;
  cpu: number;
  memoryBytes: number;
  uptimeMs: number;
  restarts: number;
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes: number;
  loaded: boolean;
}

export interface HostProcessInfo {
  pid: number;
  command: string;
  cpuPct: number;
  memPct: number;
}

export interface TelemetrySample {
  ts: string;
  cpuPct: number;
  memPct: number;
  load1m: number;
}

export interface OracleCommandRecord {
  id: string;
  kind: "pm2" | "systemd" | "docker" | "ollama" | "host";
  target: string;
  action: string;
  requestedBy: string;
  requestedAt: string;
  finishedAt: string;
  ok: boolean;
  exitCode: number;
  output: string;
}

export interface OraclePendingCommand {
  id: string;
  kind: "pm2" | "systemd" | "docker" | "ollama" | "host";
  target: string;
  action: string;
  requestedBy: string;
  requestedAt: string;
}

export interface OracleTelemetry {
  host: string;
  arch: string;
  platform: string;
  uptimeSec: number;
  collectedAt: string | null;
  cpuCount: number;
  cpuPct: number;
  loadAvg: [number, number, number];
  memTotalBytes: number;
  memUsedBytes: number;
  memAvailableBytes: number;
  memPct: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  diskAvailBytes: number;
  diskPct: number;
  ollama: {
    up: boolean;
    models: OllamaModelInfo[];
  };
  omniroute: {
    up: boolean;
    modelCount: number;
  };
  pm2: Pm2ProcessInfo[];
  systemd: SystemdServiceInfo[];
  docker: DockerContainerInfo[];
  topProcesses: HostProcessInfo[];
  samples: TelemetrySample[];
  commandHistory: OracleCommandRecord[];
}

export interface OracleCommandQueue {
  pending: OraclePendingCommand[];
}

export const ORACLE_ONLINE_TTL_MS = 90_000;

export function isOracleOnline(collectedAt: string | null, nowMs = Date.now()): boolean {
  if (!collectedAt) return false;
  const parsed = Date.parse(collectedAt);
  if (Number.isNaN(parsed)) return false;
  return nowMs - parsed <= ORACLE_ONLINE_TTL_MS;
}

export const MANAGED_SYSTEMD_UNITS: ReadonlyArray<{
  unit: string;
  label: string;
  description: string;
  category: SystemdServiceInfo["category"];
  controllable: boolean;
}> = [
  {
    unit: "ollama.service",
    label: "Ollama Engine",
    description: "Local LLM & 768-d nomic-embed-text inference",
    category: "ai",
    controllable: true,
  },
  {
    unit: "hidden-ledger-bot.service",
    label: "Hidden Ledger Bot",
    description: "Autonomous studio video & Telegram bot",
    category: "studio",
    controllable: true,
  },
  {
    unit: "hidden-ledger-web.service",
    label: "Hidden Ledger Web",
    description: "Hidden Ledger web studio portal",
    category: "studio",
    controllable: true,
  },
  {
    unit: "cloudflared-sourced.service",
    label: "Cloudflare Sourced Tunnel",
    description: "Zero-trust tunnel for Sourced DB",
    category: "tunnel",
    controllable: true,
  },
  {
    unit: "cloudflared.service",
    label: "Cloudflare Tunnel",
    description: "Primary Cloudflare ingress tunnel",
    category: "tunnel",
    controllable: true,
  },
  {
    unit: "tailscaled.service",
    label: "Tailscale Agent",
    description: "Private mesh VPN node agent",
    category: "tunnel",
    controllable: true,
  },
  {
    unit: "docker.service",
    label: "Docker Engine",
    description: "Container runtime for Supabase, n8n, Pangolin",
    category: "infra",
    controllable: false,
  },
  {
    unit: "pm2-ubuntu.service",
    label: "PM2 Daemon",
    description: "Process supervisor for Sourced worker",
    category: "infra",
    controllable: false,
  },
];

export const CONTROLLABLE_SYSTEMD_UNITS = new Set(
  MANAGED_SYSTEMD_UNITS.filter((u) => u.controllable).map((u) => u.unit),
);

export const ALLOWED_PM2_APPS = new Set(["sourced-falcon-worker"]);

export function isValidContainerName(name: unknown): name is string {
  return typeof name === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name);
}

export function isValidModelName(name: unknown): name is string {
  return typeof name === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(name);
}

export function createEmptyTelemetry(): OracleTelemetry {
  return {
    host: "zebi-sg-01",
    arch: "aarch64",
    platform: "linux",
    uptimeSec: 0,
    collectedAt: null,
    cpuCount: 2,
    cpuPct: 0,
    loadAvg: [0, 0, 0],
    memTotalBytes: 0,
    memUsedBytes: 0,
    memAvailableBytes: 0,
    memPct: 0,
    diskTotalBytes: 0,
    diskUsedBytes: 0,
    diskAvailBytes: 0,
    diskPct: 0,
    ollama: { up: false, models: [] },
    omniroute: { up: false, modelCount: 0 },
    pm2: [],
    systemd: [],
    docker: [],
    topProcesses: [],
    samples: [],
    commandHistory: [],
  };
}
