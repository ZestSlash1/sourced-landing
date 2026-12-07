/**
 * Read model for /admin/outreach: one call assembles everything the console
 * shows (config, credentials, worker liveness, queue rows, 14-day performance,
 * learned weights, recent activity). Shared by the server page and the API's GET
 * so both always agree. Payloads are trimmed to previews to keep responses small.
 */
import "server-only";
import { defaultListConversions, defaultListPageViews, computeHookStats, ANALYST_WINDOW_DAYS } from "./agents/analyst";
import { getAllChannelCredentialStatus, type ChannelCredentialStatus } from "./adapters";
import {
  getOutreachConfig,
  getOutreachRuntime,
  getOutreachWeights,
  listOutreachActivity,
  type OutreachActivityRow,
} from "./config";
import { AGENT_CADENCE_MS } from "./policy";
import { getQueueCounts, listPublishedSince, listQueue } from "./queue-repository";
import {
  HOOK_STYLES,
  OUTREACH_AGENT_IDS,
  OUTREACH_CHANNELS,
  type CampaignType,
  type HookStyle,
  type OutreachAgentId,
  type OutreachChannel,
  type OutreachConfig,
  type OutreachFormat,
  type OutreachQueueItem,
  type OutreachStatus,
  type OutreachWeights,
} from "./types";

/** The worker ticks every 60s; three missed ticks means it is not running. */
export const WORKER_ALIVE_MS = 3 * 60_000;

export interface QueueRowView {
  id: string;
  channel: OutreachChannel;
  campaignType: CampaignType;
  format: OutreachFormat;
  hookStyle: HookStyle;
  status: OutreachStatus;
  scheduledAt: string;
  publishedAt: string | null;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  externalUrl: string | null;
  label: string | null;
  preview: string;
  utmUrl: string;
  urgent: boolean;
}

export interface AgentStatusView {
  id: OutreachAgentId;
  lastRunAt: string | null;
  nextDueAt: string | null;
  lastSummary: string | null;
  lastError: string | null;
  runRequested: boolean;
}

export interface ChannelStatView {
  channel: OutreachChannel;
  published: number;
  failed: number;
  skipped: number;
  /** Unique sessions that arrived with this channel's utm_source. */
  visits: number;
}

export interface HookPerformanceView {
  hook: HookStyle;
  weight: number;
  posts: number;
  visits: number;
  signups: number;
}

export interface OutreachOverview {
  generatedAt: string;
  config: OutreachConfig;
  weights: OutreachWeights;
  worker: { online: boolean; host: string | null; heartbeatAt: string | null };
  agents: AgentStatusView[];
  credentials: Record<OutreachChannel, ChannelCredentialStatus>;
  counts: { queued: number; published24h: number; failed24h: number; skipped24h: number };
  queue: QueueRowView[];
  channelStats: ChannelStatView[];
  hookPerformance: HookPerformanceView[];
  windowDays: number;
  activity: OutreachActivityRow[];
}

function firstLine(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function toQueueRowView(item: OutreachQueueItem): QueueRowView {
  const p = item.payload;
  const preview =
    p.text ??
    (p.threadParts && p.threadParts.length > 0 ? `${p.threadParts.length}-part thread: ${p.threadParts[0]}` : undefined) ??
    p.title ??
    "";
  return {
    id: item.id,
    channel: item.channel,
    campaignType: item.campaignType,
    format: item.format,
    hookStyle: item.hookStyle,
    status: item.status,
    scheduledAt: item.scheduledAt,
    publishedAt: item.publishedAt,
    attempts: item.attempts,
    maxAttempts: item.maxAttempts,
    lastError: item.lastError,
    externalUrl: item.externalUrl,
    label: p.label ?? null,
    preview: firstLine(preview),
    utmUrl: p.utmUrl,
    urgent: Boolean(p.urgent),
  };
}

const SOURCE_TO_CHANNEL: Record<string, OutreachChannel> = {
  x: "postiz_x",
  linkedin: "postiz_linkedin",
  bluesky: "bluesky",
  devto: "devto",
  email: "email",
};

export function buildChannelStats(
  published: OutreachQueueItem[],
  problems: OutreachQueueItem[],
  views: { sessionId: string; utmSource: string | null }[],
): ChannelStatView[] {
  const sessions = new Map<OutreachChannel, Set<string>>();
  for (const v of views) {
    const channel = v.utmSource ? SOURCE_TO_CHANNEL[v.utmSource] : undefined;
    if (!channel) continue;
    const set = sessions.get(channel) ?? new Set<string>();
    set.add(v.sessionId);
    sessions.set(channel, set);
  }
  return OUTREACH_CHANNELS.map((channel) => ({
    channel,
    published: published.filter((p) => p.channel === channel).length,
    failed: problems.filter((p) => p.channel === channel && p.status === "failed").length,
    skipped: problems.filter((p) => p.channel === channel && p.status === "skipped").length,
    visits: sessions.get(channel)?.size ?? 0,
  }));
}

export async function getOutreachOverview(now = new Date()): Promise<OutreachOverview> {
  const sinceWindow = new Date(now.getTime() - ANALYST_WINDOW_DAYS * 86_400_000).toISOString();
  const since24h = new Date(now.getTime() - 86_400_000).toISOString();

  const [config, weights, runtime, counts, queueItems, published, problems, views, conversions, activity] = await Promise.all([
    getOutreachConfig(),
    getOutreachWeights(),
    getOutreachRuntime(),
    getQueueCounts(since24h),
    listQueue({ limit: 200, order: "desc", orderBy: "scheduled_at" }),
    listPublishedSince(sinceWindow),
    listQueue({ statuses: ["failed", "skipped"], limit: 500, order: "desc", orderBy: "created_at" }),
    // Attribution data is best-effort: the console must still load without it.
    defaultListPageViews(sinceWindow).catch(() => []),
    defaultListConversions(sinceWindow).catch(() => []),
    listOutreachActivity(20).catch(() => []),
  ]);

  const heartbeat = runtime.workerHeartbeatAt ? Date.parse(runtime.workerHeartbeatAt) : NaN;
  const stats = computeHookStats(published, views, conversions);

  const agents: AgentStatusView[] = OUTREACH_AGENT_IDS.map((id) => {
    const last = runtime.lastRunAt[id] ?? null;
    const cadence = AGENT_CADENCE_MS[id];
    return {
      id,
      lastRunAt: last,
      nextDueAt: last && cadence > 0 ? new Date(Date.parse(last) + cadence).toISOString() : null,
      lastSummary: runtime.lastSummary[id] ?? null,
      lastError: runtime.lastError[id] ?? null,
      runRequested: Boolean(runtime.runNowRequests[id]),
    };
  });

  return {
    generatedAt: now.toISOString(),
    config,
    weights,
    worker: {
      online: Number.isFinite(heartbeat) && now.getTime() - heartbeat < WORKER_ALIVE_MS,
      host: runtime.workerHost,
      heartbeatAt: runtime.workerHeartbeatAt,
    },
    agents,
    credentials: getAllChannelCredentialStatus(),
    counts: {
      queued: counts.queued,
      published24h: counts.published,
      failed24h: counts.failed,
      skipped24h: counts.skipped,
    },
    queue: queueItems.map(toQueueRowView),
    channelStats: buildChannelStats(
      published,
      problems.filter((p) => p.createdAt >= sinceWindow),
      views,
    ),
    hookPerformance: HOOK_STYLES.map((hook) => ({
      hook,
      weight: weights.hookStyleWeights[hook],
      posts: stats[hook].posts,
      visits: stats[hook].sessions,
      signups: stats[hook].signups,
    })),
    windowDays: ANALYST_WINDOW_DAYS,
    activity,
  };
}
