/**
 * Outreach Analyst (spec §3.4): once a day, learns which hook styles and which
 * UTC hours earn attention, and feeds that back into the Strategist/Pulse.
 *
 * Signal = page views tagged `utm_content=<hook_style>` (stored in
 * events.metadata by middleware.ts) plus the signups/unlocks/checkouts those
 * same sessions go on to produce. Scores are smoothed toward the global mean
 * with a prior weight so one lucky post cannot swing the weights, clamped to
 * [0.10, 0.55] so no hook is ever starved or monopolises, and ignored entirely
 * until enough posts exist (defaults are safer than noise).
 */
import "server-only";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { b, code, escapeHtml, i } from "@/lib/agents/telegram-html";
import { sendTelegramMessage, type InlineKeyboard } from "@/lib/agents/telegram-reporter";
import { getOutreachConfig, getOutreachWeights, saveOutreachWeights } from "../config";
import { isQuietHour } from "../policy";
import { getQueueCounts, listPublishedSince, type QueueCounts } from "../queue-repository";
import {
  CHANNEL_LABELS,
  DEFAULT_OUTREACH_WEIGHTS,
  HOOK_STYLES,
  HOOK_STYLE_LABELS,
  OUTREACH_CHANNELS,
  isHookStyle,
  type HookStyle,
  type OutreachChannel,
  type OutreachConfig,
  type OutreachQueueItem,
  type OutreachWeights,
} from "../types";

export const ANALYST_WINDOW_DAYS = 14;
/** Below this many attributable published posts the Analyst keeps the defaults. */
export const MIN_SAMPLE_SIZE = 15;
/** Prior weight (in "pseudo-posts") pulling each hook's score toward the global mean. */
export const PRIOR_WEIGHT = 5;
export const MIN_HOOK_WEIGHT = 0.1;
export const MAX_HOOK_WEIGHT = 0.55;
/** Posts a channel needs before its best hours are re-learned. */
const MIN_CHANNEL_POSTS = 5;
const CREDIT_WINDOW_MS = 72 * 3_600_000;

/** Engagement value of each downstream action, in page-view equivalents. */
export const ENGAGEMENT_WEIGHTS = { view: 1, signup: 5, brief_unlocked: 2, checkout_completed: 15 } as const;

const SOURCE_TO_CHANNEL: Record<string, OutreachChannel> = {
  x: "postiz_x",
  linkedin: "postiz_linkedin",
  bluesky: "bluesky",
  devto: "devto",
  email: "email",
};

export interface PageViewRow {
  sessionId: string;
  utmSource: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  createdAt: string;
}

export interface ConversionRow {
  sessionId: string;
  eventType: string;
}

export interface HookStat {
  posts: number;
  sessions: number;
  signups: number;
  unlocks: number;
  checkouts: number;
  engagement: number;
}

/* ------------------------------------------------------------------ */
/* Pure math                                                           */
/* ------------------------------------------------------------------ */

/**
 * Normalises `raw` to sum 1 while keeping every value inside [min, max]
 * (water-filling: clamp the worst violators, spread the remaining mass over
 * the rest proportionally, repeat until everything fits).
 */
export function clampAndNormalize(raw: number[], min = MIN_HOOK_WEIGHT, max = MAX_HOOK_WEIGHT): number[] {
  const n = raw.length;
  if (n === 0) return [];
  const safe = raw.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const result: (number | null)[] = new Array(n).fill(null);
  let free = safe.map((_, idx) => idx);

  for (let guard = 0; guard <= n && free.length > 0; guard++) {
    const fixedSum = result.reduce<number>((sum, v) => sum + (v ?? 0), 0);
    const remaining = 1 - fixedSum;
    const freeRaw = free.reduce((sum, idx) => sum + safe[idx], 0);
    const proposal = (idx: number) => (freeRaw > 0 ? (safe[idx] / freeRaw) * remaining : remaining / free.length);

    const low = free.filter((idx) => proposal(idx) < min);
    const high = free.filter((idx) => proposal(idx) > max);
    if (low.length === 0 && high.length === 0) {
      free.forEach((idx) => (result[idx] = proposal(idx)));
      free = [];
      break;
    }
    // Fix the side with the larger violation first so the mass left over stays feasible.
    const lowExcess = low.reduce((s, idx) => s + (min - proposal(idx)), 0);
    const highExcess = high.reduce((s, idx) => s + (proposal(idx) - max), 0);
    if (lowExcess >= highExcess) low.forEach((idx) => (result[idx] = min));
    else high.forEach((idx) => (result[idx] = max));
    free = free.filter((idx) => result[idx] === null);
  }

  const out = result.map((v) => v ?? 0);
  const total = out.reduce((s, v) => s + v, 0);
  // Absorb residual rounding error into the largest value that still has room.
  if (total > 0 && Math.abs(total - 1) > 1e-9) {
    const target = out.indexOf(Math.max(...out));
    out[target] += 1 - total;
  }
  return out;
}

export function emptyHookStats(): Record<HookStyle, HookStat> {
  const stats = {} as Record<HookStyle, HookStat>;
  for (const h of HOOK_STYLES) stats[h] = { posts: 0, sessions: 0, signups: 0, unlocks: 0, checkouts: 0, engagement: 0 };
  return stats;
}

export function computeHookStats(
  published: OutreachQueueItem[],
  views: PageViewRow[],
  conversions: ConversionRow[],
): Record<HookStyle, HookStat> {
  const stats = emptyHookStats();
  for (const item of published) stats[item.hookStyle].posts++;

  const hookBySession = new Map<string, HookStyle>();
  for (const v of views) {
    if (!isHookStyle(v.utmContent)) continue;
    if (!hookBySession.has(v.sessionId)) hookBySession.set(v.sessionId, v.utmContent);
  }
  hookBySession.forEach((hook) => {
    stats[hook].sessions++;
  });

  for (const c of conversions) {
    const hook = hookBySession.get(c.sessionId);
    if (!hook) continue;
    if (c.eventType === "signup") stats[hook].signups++;
    else if (c.eventType === "brief_unlocked") stats[hook].unlocks++;
    else if (c.eventType === "checkout_completed") stats[hook].checkouts++;
  }

  for (const h of HOOK_STYLES) {
    const s = stats[h];
    s.engagement =
      s.sessions * ENGAGEMENT_WEIGHTS.view +
      s.signups * ENGAGEMENT_WEIGHTS.signup +
      s.unlocks * ENGAGEMENT_WEIGHTS.brief_unlocked +
      s.checkouts * ENGAGEMENT_WEIGHTS.checkout_completed;
  }
  return stats;
}

/**
 * Smoothed engagement-per-post for each hook, then clamped+normalised weights.
 * `(engagement + k*mean) / (posts + k)` shrinks thin evidence toward the global
 * mean, so a hook with 1 post and 1 view cannot outrank one with 10 and 12.
 */
export function computeHookWeights(stats: Record<HookStyle, HookStat>): Record<HookStyle, number> {
  const totalPosts = HOOK_STYLES.reduce((s, h) => s + stats[h].posts, 0);
  const totalEngagement = HOOK_STYLES.reduce((s, h) => s + stats[h].engagement, 0);
  const globalMean = totalPosts > 0 ? totalEngagement / totalPosts : 0;

  const scores = HOOK_STYLES.map((h) => (stats[h].engagement + PRIOR_WEIGHT * globalMean) / (stats[h].posts + PRIOR_WEIGHT));
  const normalized = clampAndNormalize(scores);
  const out = {} as Record<HookStyle, number>;
  HOOK_STYLES.forEach((h, idx) => {
    out[h] = Math.round(normalized[idx] * 10_000) / 10_000;
  });
  return out;
}

function campaignOf(item: OutreachQueueItem): string | null {
  try {
    return new URL(item.payload.utmUrl).searchParams.get("utm_campaign");
  } catch {
    return null;
  }
}

/** Top UTC publishing hours per channel, learned from which post each visit was credited to. */
export function computeBestHours(
  published: OutreachQueueItem[],
  views: PageViewRow[],
  current: Record<OutreachChannel, number[]>,
  quiet: OutreachConfig["quietHoursUtc"],
): Record<OutreachChannel, number[]> {
  const next = { ...current } as Record<OutreachChannel, number[]>;

  for (const channel of OUTREACH_CHANNELS) {
    const posts = published.filter((p) => p.channel === channel && p.publishedAt);
    if (posts.length < MIN_CHANNEL_POSTS) continue;

    const sessionsByPost = new Map<string, Set<string>>();
    for (const v of views) {
      if (!v.utmSource || SOURCE_TO_CHANNEL[v.utmSource] !== channel) continue;
      const at = new Date(v.createdAt).getTime();
      let best: OutreachQueueItem | null = null;
      for (const p of posts) {
        const publishedAt = new Date(p.publishedAt as string).getTime();
        if (publishedAt > at || at - publishedAt > CREDIT_WINDOW_MS) continue;
        if (v.utmCampaign && campaignOf(p) !== v.utmCampaign) continue;
        if (!best || publishedAt > new Date(best.publishedAt as string).getTime()) best = p;
      }
      if (!best) continue;
      const set = sessionsByPost.get(best.id) ?? new Set<string>();
      set.add(v.sessionId);
      sessionsByPost.set(best.id, set);
    }

    const byHour = new Map<number, { posts: number; credit: number }>();
    for (const p of posts) {
      const hour = new Date(p.publishedAt as string).getUTCHours();
      const slot = byHour.get(hour) ?? { posts: 0, credit: 0 };
      slot.posts++;
      slot.credit += sessionsByPost.get(p.id)?.size ?? 0;
      byHour.set(hour, slot);
    }
    const totalCredit = Array.from(byHour.values()).reduce((s, v) => s + v.credit, 0);
    if (totalCredit === 0) continue; // no traffic data yet: keep what we have

    const mean = totalCredit / posts.length;
    const ranked = Array.from(byHour.entries())
      .filter(([hour]) => !isQuietHour(hour, quiet))
      .map(([hour, v]) => ({ hour, score: (v.credit + PRIOR_WEIGHT * mean) / (v.posts + PRIOR_WEIGHT) }))
      .sort((a, b) => b.score - a.score || a.hour - b.hour);

    const wanted = Math.max(1, current[channel]?.length ?? 1);
    const hours = ranked.slice(0, wanted).map((r) => r.hour);
    for (const h of current[channel] ?? []) {
      if (hours.length >= wanted) break;
      if (!hours.includes(h)) hours.push(h);
    }
    next[channel] = hours.sort((a, b) => a - b);
  }
  return next;
}

/* ------------------------------------------------------------------ */
/* Agent run                                                           */
/* ------------------------------------------------------------------ */

export interface AnalystDeps {
  now?: Date;
  config?: OutreachConfig;
  currentWeights?: OutreachWeights;
  listPublished?: (sinceIso: string) => Promise<OutreachQueueItem[]>;
  listPageViews?: (sinceIso: string) => Promise<PageViewRow[]>;
  listConversions?: (sinceIso: string) => Promise<ConversionRow[]>;
  saveWeights?: (weights: OutreachWeights) => Promise<OutreachWeights>;
  getCounts?: (sinceIso: string) => Promise<QueueCounts>;
  /** Send the Telegram DM; return true when delivered. */
  report?: (text: string, keyboard: InlineKeyboard) => Promise<boolean>;
}

export interface AnalystResult {
  sampleSize: number;
  usedDefaults: boolean;
  weights: OutreachWeights;
  hookStats: Record<HookStyle, HookStat>;
  reported: boolean;
  summary: string;
}

export async function defaultListPageViews(sinceIso: string): Promise<PageViewRow[]> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("events")
    .select("session_id, utm_source, utm_campaign, metadata, created_at")
    .eq("event_type", "page_view")
    .not("utm_source", "is", null)
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(5000);
  if (error) throw new Error(`analyst page_view read failed: ${error.message}`);
  return ((data ?? []) as {
    session_id: string;
    utm_source: string | null;
    utm_campaign: string | null;
    metadata: Record<string, unknown> | null;
    created_at: string;
  }[]).map((r) => ({
    sessionId: r.session_id,
    utmSource: r.utm_source,
    utmCampaign: r.utm_campaign,
    utmContent: typeof r.metadata?.utm_content === "string" ? r.metadata.utm_content : null,
    createdAt: r.created_at,
  }));
}

export async function defaultListConversions(sinceIso: string): Promise<ConversionRow[]> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("events")
    .select("session_id, event_type")
    .in("event_type", ["signup", "brief_unlocked", "checkout_completed"])
    .gte("created_at", sinceIso)
    .limit(5000);
  if (error) throw new Error(`analyst conversion read failed: ${error.message}`);
  return ((data ?? []) as { session_id: string; event_type: string }[]).map((r) => ({
    sessionId: r.session_id,
    eventType: r.event_type,
  }));
}

export function formatAnalystReport(args: {
  weights: OutreachWeights;
  stats: Record<HookStyle, HookStat>;
  usedDefaults: boolean;
  counts: QueueCounts | null;
  paused: boolean;
}): string {
  const { weights, stats, usedDefaults, counts, paused } = args;
  const lines: string[] = [b("Outreach daily report"), paused ? i("Paused: no posts are going out.") : ""];

  if (counts) {
    lines.push(
      "",
      `${b("Last 24h:")} ${counts.published} published, ${counts.failed} failed, ${counts.skipped} skipped, ${counts.queued} queued`,
    );
  }

  lines.push("", b(usedDefaults ? `Hook weights (defaults, only ${weights.sampleSize} posts so far)` : `Hook weights (${weights.sampleSize} posts)`));
  for (const h of HOOK_STYLES) {
    const s = stats[h];
    lines.push(
      `${escapeHtml(HOOK_STYLE_LABELS[h])}: ${code(`${Math.round(weights.hookStyleWeights[h] * 100)}%`)} · ${s.posts} posts, ${s.sessions} visits, ${s.signups} signups`,
    );
  }

  lines.push("", b("Best hours (UTC)"));
  for (const channel of OUTREACH_CHANNELS) {
    const hours = weights.bestHoursUtcByChannel[channel] ?? [];
    lines.push(`${escapeHtml(CHANNEL_LABELS[channel])}: ${code(hours.map((h) => `${String(h).padStart(2, "0")}:00`).join(" ") || "-")}`);
  }
  return lines.filter((l, idx, arr) => !(l === "" && arr[idx - 1] === "")).join("\n");
}

export const OUTREACH_REPORT_KEYBOARD: InlineKeyboard = {
  inline_keyboard: [
    [
      { text: "Pause", callback_data: "or:pause" },
      { text: "Resume", callback_data: "or:resume" },
    ],
    [{ text: "Queue", callback_data: "or:queue" }],
  ],
};

export async function runAnalyst(deps: AnalystDeps = {}): Promise<AnalystResult> {
  const now = deps.now ?? new Date();
  const sinceIso = new Date(now.getTime() - ANALYST_WINDOW_DAYS * 86_400_000).toISOString();
  const [config, current] = await Promise.all([
    deps.config ?? getOutreachConfig(),
    deps.currentWeights ?? getOutreachWeights(),
  ]);

  const [published, views, conversions] = await Promise.all([
    (deps.listPublished ?? listPublishedSince)(sinceIso),
    (deps.listPageViews ?? defaultListPageViews)(sinceIso),
    (deps.listConversions ?? defaultListConversions)(sinceIso),
  ]);

  const stats = computeHookStats(published, views, conversions);
  const sampleSize = HOOK_STYLES.reduce((s, h) => s + stats[h].posts, 0);
  const usedDefaults = sampleSize < MIN_SAMPLE_SIZE;

  const next: OutreachWeights = usedDefaults
    ? {
        hookStyleWeights: { ...DEFAULT_OUTREACH_WEIGHTS.hookStyleWeights },
        bestHoursUtcByChannel: { ...DEFAULT_OUTREACH_WEIGHTS.bestHoursUtcByChannel },
        sampleSize,
        updatedAt: now.toISOString(),
      }
    : {
        hookStyleWeights: computeHookWeights(stats),
        bestHoursUtcByChannel: computeBestHours(published, views, current.bestHoursUtcByChannel, config.quietHoursUtc),
        sampleSize,
        updatedAt: now.toISOString(),
      };

  const saved = await (deps.saveWeights ?? saveOutreachWeights)(next);

  let counts: QueueCounts | null = null;
  try {
    counts = await (deps.getCounts ?? getQueueCounts)(new Date(now.getTime() - 86_400_000).toISOString());
  } catch {
    counts = null; // the report is still useful without live counts
  }

  const text = formatAnalystReport({ weights: saved, stats, usedDefaults, counts, paused: config.paused });
  const send = deps.report ?? ((t: string, kb: InlineKeyboard) => sendTelegramMessage(t, { replyMarkup: kb, disableNotification: true }));
  const reported = await send(text, OUTREACH_REPORT_KEYBOARD).catch(() => false);

  return {
    sampleSize,
    usedDefaults,
    weights: saved,
    hookStats: stats,
    reported,
    summary: usedDefaults
      ? `Only ${sampleSize} posts in ${ANALYST_WINDOW_DAYS}d (need ${MIN_SAMPLE_SIZE}): kept default weights`
      : `Updated weights from ${sampleSize} posts: ${HOOK_STYLES.map((h) => `${h} ${Math.round(saved.hookStyleWeights[h] * 100)}%`).join(", ")}`,
  };
}
