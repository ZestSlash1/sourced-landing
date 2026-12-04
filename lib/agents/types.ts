import type { PollerId } from "@/lib/ingest/poller-ids";

export type AgentId = "scout" | "triage" | "arbiter" | "architect" | "distributor" | "guardian" | "seo";
export type AgentStatus = "idle" | "working" | "error";

export const AGENT_IDS: readonly AgentId[] = [
  "scout",
  "triage",
  "arbiter",
  "architect",
  "distributor",
  "guardian",
  "seo",
];

export interface AgentMeta {
  id: AgentId;
  name: string;
  role: string;
  defaultIntervalSec: number;
  description: string;
}

export const AGENT_ROSTER: readonly AgentMeta[] = [
  {
    id: "scout",
    name: "Signal Scout",
    role: "13-Source Signal Harvester",
    defaultIntervalSec: 3600,
    description: "Polls developer & SaaS forums on adaptive source-ROI weights with per-source circuit breakers.",
  },
  {
    id: "triage",
    name: "Triage",
    role: "Micro-Batch Classifier & Embedder",
    defaultIntervalSec: 300,
    description: "Drains unclassified signals in fast 30-item micro-batches via Ollama and computes 768-d embeddings.",
  },
  {
    id: "arbiter",
    name: "Arbiter",
    role: "Rust Clusterer & Skeptic Gate",
    defaultIntervalSec: 900,
    description: "Runs parallel Rust cosine clustering and filters out changelogs, CVEs, and vague rants before drafting.",
  },
  {
    id: "architect",
    name: "Architect",
    role: "Brief Drafter & Purity Scorer",
    defaultIntervalSec: 1200,
    description: "Synthesizes build briefs, verifies live competitors, and assigns a 0–100 Buildability & Purity score.",
  },
  {
    id: "distributor",
    name: "Distributor",
    role: "Launch & Digest Vault",
    defaultIntervalSec: 1800,
    description: "Generates ready-to-post X threads, Bluesky hooks, and Resend newsletter blurbs for published drops.",
  },
  {
    id: "guardian",
    name: "Guardian",
    role: "Self-Healing & Source ROI Analyst",
    defaultIntervalSec: 120,
    description: "Emits falcon heartbeats, heals stuck jobs, probes Ollama/OmniRoute, and updates Source ROI weights.",
  },
  {
    id: "seo",
    name: "SEO",
    role: "SEO & GEO Maintainer",
    defaultIntervalSec: 21_600,
    description: "Pings IndexNow for newly published drops, refreshes sitemap/llms.txt signals, and audits brief metadata.",
  },
];

export function isAgentId(value: unknown): value is AgentId {
  return typeof value === "string" && (AGENT_IDS as readonly string[]).includes(value);
}

export interface AgentConfigEntry {
  enabled: boolean;
  intervalSec: number;
}

export interface AgentConfigState {
  autopilotEnabled: boolean;
  quietAlerts: boolean;
  pulseIntervalHours: number;
  agents: Record<AgentId, AgentConfigEntry>;
  runNowRequests: Partial<Record<AgentId, string>>;
  updatedAt: string;
}

export interface AgentRuntimeEntry {
  status: AgentStatus;
  lastRunAt: string | null;
  lastDurationMs: number | null;
  lastSummary: string | null;
  lastError: string | null;
  runsCount: number;
  metrics: Record<string, number | string>;
}

export interface ApprovedClusterItem {
  clusterKey: string;
  fingerprint: string;
  signalIds: string[];
  signalCount: number;
  platformCount: number;
  crossPlatform: boolean;
  purityScore: number;
  sharedProblem: string;
  reason: string;
  approvedAt: string;
}

export interface ActivityLogEntry {
  id: string;
  ts: string;
  agentId: AgentId;
  level: "info" | "warn" | "error";
  summary: string;
  durationMs?: number;
}

export interface SourceRoiEntry {
  source: PollerId;
  rawSignals: number;
  complaints: number;
  draftedSignals: number;
  publishedDrops: number;
  complaintYieldPct: number;
  priorityWeight: number;
}

export interface AgentRuntimeState {
  workerHost: string | null;
  workerHeartbeatAt: string | null;
  activeAgent: AgentId | null;
  ollamaOk: boolean | null;
  omnirouteOk: boolean | null;
  agents: Record<AgentId, AgentRuntimeEntry>;
  approvedClusters: ApprovedClusterItem[];
  rejectedClusterKeys: Record<string, string>;
  sourceRoi: SourceRoiEntry[];
  activityLog: ActivityLogEntry[];
}

export interface DistributionPack {
  ideaId: string;
  slug: string;
  title: string;
  url: string;
  shortHook: string;
  blueskyPost: string;
  xThread: string[];
  newsletterBlurb: string;
  generatedAt: string;
}

export interface TeamSnapshot {
  config: AgentConfigState;
  runtime: AgentRuntimeState;
  recentPacks: DistributionPack[];
  workerOnline: boolean;
  telegramConfigured: boolean;
}

export const WORKER_ONLINE_TTL_MS = 90_000;

export function isWorkerOnline(heartbeatAt: string | null, nowMs = Date.now()): boolean {
  if (!heartbeatAt) return false;
  const parsed = Date.parse(heartbeatAt);
  if (Number.isNaN(parsed)) return false;
  return nowMs - parsed <= WORKER_ONLINE_TTL_MS;
}

export function createDefaultConfig(): AgentConfigState {
  const agents = {} as Record<AgentId, AgentConfigEntry>;
  for (const meta of AGENT_ROSTER) {
    agents[meta.id] = {
      enabled: true,
      intervalSec: meta.defaultIntervalSec,
    };
  }
  return {
    autopilotEnabled: true,
    quietAlerts: false,
    pulseIntervalHours: 2,
    agents,
    runNowRequests: {},
    updatedAt: new Date(0).toISOString(),
  };
}

export function createDefaultRuntime(): AgentRuntimeState {
  const agents = {} as Record<AgentId, AgentRuntimeEntry>;
  for (const id of AGENT_IDS) {
    agents[id] = {
      status: "idle",
      lastRunAt: null,
      lastDurationMs: null,
      lastSummary: null,
      lastError: null,
      runsCount: 0,
      metrics: {},
    };
  }
  return {
    workerHost: null,
    workerHeartbeatAt: null,
    activeAgent: null,
    ollamaOk: null,
    omnirouteOk: null,
    agents,
    approvedClusters: [],
    rejectedClusterKeys: {},
    sourceRoi: [],
    activityLog: [],
  };
}
