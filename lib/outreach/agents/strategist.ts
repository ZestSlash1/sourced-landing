/**
 * Outreach Strategist (spec §3.4): turns freshly published drops into a 7-day
 * staggered drip and, once a week, a top-drops email digest.
 *
 * The Strategist only PLANS: it writes `queued` rows into outreach_queue. The
 * Dispatcher owns quiet hours, caps, credentials and publishing.
 */
import "server-only";
import type { IdeaDrop } from "@/types/idea-drop";
import { getOutreachConfig, getOutreachWeights } from "../config";
import {
  buildWeeklyDigest,
  defaultCopyLlm,
  generateDevtoArticle,
  generateDropSingle,
  generateDropThread,
  hasCopyLlm,
  type CopyDeps,
} from "../copy-generator";
import { isoWeekKey } from "../policy";
import {
  enqueueOutreach,
  findExistingDedupeKeys,
  listDropIdsWithDrip,
  listQueuedSlots,
} from "../queue-repository";
import { pickHookStyle, pickSlot, type TakenSlot } from "../scheduling";
import type {
  HookStyle,
  NewOutreachItem,
  OutreachChannel,
  OutreachConfig,
  OutreachFormat,
  OutreachQueueItem,
  OutreachWeights,
} from "../types";

/** Drops older than this are not (re)started; the drip is for fresh launches. */
export const DRIP_LOOKBACK_DAYS = 14;
const MAX_DROPS_PER_RUN = 3;
const DAY_MS = 86_400_000;

interface DripStep {
  dayOffset: number;
  format: OutreachFormat;
  channels: OutreachChannel[];
  /** Pin the hook for this step instead of sampling it. */
  hook?: HookStyle;
}

/** The staggered 7-day drip (spec §3.4). The hook is chosen once per day and shared across channels. */
export const DRIP_PLAN: readonly DripStep[] = [
  { dayOffset: 0, format: "single", channels: ["postiz_x", "bluesky", "postiz_linkedin"] },
  { dayOffset: 1, format: "thread", channels: ["postiz_x", "bluesky"] },
  { dayOffset: 3, format: "single", channels: ["postiz_x", "postiz_linkedin"] },
  { dayOffset: 3, format: "article", channels: ["devto"] },
  { dayOffset: 5, format: "single", channels: ["postiz_x", "bluesky"], hook: "builder_prompt" },
];

/** Legacy Distributor channel that already covers each outreach channel. */
const LEGACY_EQUIVALENT: Partial<Record<OutreachChannel, string>> = {
  postiz_x: "postiz",
  postiz_linkedin: "postiz",
  bluesky: "bluesky",
  devto: "devto",
};

export function dripDedupeKey(dropId: string, channel: OutreachChannel, dayOffset: number): string {
  return `drop_drip:${dropId}:${channel}:${dayOffset}`;
}

export function digestDedupeKey(weekKey: string): string {
  return `weekly_digest:${weekKey}:email`;
}

export interface StrategistDeps {
  now?: Date;
  rng?: () => number;
  config?: OutreachConfig;
  weights?: OutreachWeights;
  listPublishedIdeas?: () => Promise<IdeaDrop[]>;
  listDropIdsWithDrip?: (ideaIds: string[]) => Promise<Set<string>>;
  /** slug -> legacy Distributor channels already live ("postiz" | "bluesky" | "devto" | "telegram"). */
  readLegacyPublished?: () => Promise<Map<string, Set<string>>>;
  listQueuedSlots?: () => Promise<TakenSlot[]>;
  findExistingDedupeKeys?: (keys: string[]) => Promise<Set<string>>;
  enqueue?: (items: NewOutreachItem[]) => Promise<OutreachQueueItem[]>;
  copy?: CopyDeps;
  maxDropsPerRun?: number;
}

export interface StrategistResult {
  dropsPlanned: number;
  itemsEnqueued: number;
  digestEnqueued: boolean;
  skippedLegacy: number;
  summary: string;
}

async function defaultListPublishedIdeas(): Promise<IdeaDrop[]> {
  const { listPublishedIdeas } = await import("@/lib/idea-drops/repository");
  return listPublishedIdeas();
}

async function defaultReadLegacyPublished(): Promise<Map<string, Set<string>>> {
  const { readDistributionPublishedMap } = await import("@/lib/agents/publishers/events");
  const map = await readDistributionPublishedMap();
  return new Map(Array.from(map.entries()).map(([slug, entry]) => [slug, new Set<string>(Array.from(entry.channels))]));
}

function publishedWithin(idea: IdeaDrop, now: Date, days: number): boolean {
  const t = new Date(idea.publishedAt).getTime();
  return Number.isFinite(t) && now.getTime() - t <= days * DAY_MS && t <= now.getTime() + DAY_MS;
}

/** True when the legacy Distributor already posted this drop to the equivalent channel (avoids a duplicate launch post). */
function legacyAlreadyCovers(
  channel: OutreachChannel,
  step: DripStep,
  legacy: Set<string> | undefined,
): boolean {
  const equivalent = LEGACY_EQUIVALENT[channel];
  if (!equivalent || !legacy || !legacy.has(equivalent)) return false;
  // Only the launch-day post and the Dev.to article overlap with the legacy launch pack.
  return step.dayOffset === 0 || step.format === "article";
}

export async function runStrategist(deps: StrategistDeps = {}): Promise<StrategistResult> {
  const now = deps.now ?? new Date();
  const rng = deps.rng ?? Math.random;
  const [config, weights] = await Promise.all([
    deps.config ?? getOutreachConfig(),
    deps.weights ?? getOutreachWeights(),
  ]);
  const enqueue = deps.enqueue ?? enqueueOutreach;
  const copy: CopyDeps = deps.copy ?? { llm: hasCopyLlm() ? defaultCopyLlm : undefined };
  const enabled = new Set<OutreachChannel>(config.enabledChannels);

  const ideas = await (deps.listPublishedIdeas ?? defaultListPublishedIdeas)();
  const fresh = ideas.filter((i) => publishedWithin(i, now, DRIP_LOOKBACK_DAYS));
  const alreadyStarted = await (deps.listDropIdsWithDrip ?? listDropIdsWithDrip)(fresh.map((i) => i.id));
  const candidates = fresh.filter((i) => !alreadyStarted.has(i.id)).slice(0, deps.maxDropsPerRun ?? MAX_DROPS_PER_RUN);

  const taken: TakenSlot[] = await (deps.listQueuedSlots ?? listQueuedSlots)();
  const legacy = candidates.length > 0 ? await (deps.readLegacyPublished ?? defaultReadLegacyPublished)() : new Map();

  const items: NewOutreachItem[] = [];
  let skippedLegacy = 0;

  for (const idea of candidates) {
    const hookByDay = new Map<number, HookStyle>();
    for (const step of DRIP_PLAN) {
      const hook = step.hook ?? hookByDay.get(step.dayOffset) ?? pickHookStyle(weights, rng);
      hookByDay.set(step.dayOffset, hook);

      for (const channel of step.channels) {
        if (!enabled.has(channel)) continue;
        if (legacyAlreadyCovers(channel, step, legacy.get(idea.slug.trim()))) {
          skippedLegacy++;
          continue;
        }

        const scheduledAt = pickSlot({ channel, dayOffset: step.dayOffset, now, config, weights, taken });
        const base = {
          ideaDropId: idea.id,
          campaignType: "drop_drip" as const,
          channel,
          format: step.format,
          hookStyle: hook,
          scheduledAt,
          dedupeKey: dripDedupeKey(idea.id, channel, step.dayOffset),
        };
        const label = idea.title;

        if (step.format === "thread") {
          const out = await generateDropThread(idea, hook, channel, copy);
          items.push({ ...base, payload: { threadParts: out.threadParts, utmUrl: out.utmUrl, slug: idea.slug, label } });
        } else if (step.format === "article") {
          const out = await generateDevtoArticle(idea, hook, copy);
          items.push({
            ...base,
            payload: { title: out.title, markdownBody: out.markdownBody, tags: out.tags, utmUrl: out.utmUrl, slug: idea.slug, label },
          });
        } else {
          const out = await generateDropSingle(idea, hook, channel, copy);
          items.push({ ...base, payload: { text: out.text, utmUrl: out.utmUrl, slug: idea.slug, label } });
        }
      }
    }
  }

  const digest = await planWeeklyDigest({ now, config, weights, ideas, taken, deps });
  if (digest) items.push(digest);

  const created = items.length > 0 ? await enqueue(items) : [];
  const digestEnqueued = Boolean(digest) && created.some((c) => c.campaignType === "weekly_digest");
  const dropsPlanned = new Set(created.filter((c) => c.campaignType === "drop_drip").map((c) => c.ideaDropId)).size;

  return {
    dropsPlanned,
    itemsEnqueued: created.length,
    digestEnqueued,
    skippedLegacy,
    summary:
      created.length === 0
        ? "No new drops to plan"
        : `Planned ${created.length} post(s) for ${dropsPlanned} drop(s)${digestEnqueued ? " + weekly digest" : ""}`,
  };
}

async function planWeeklyDigest(args: {
  now: Date;
  config: OutreachConfig;
  weights: OutreachWeights;
  ideas: IdeaDrop[];
  taken: TakenSlot[];
  deps: StrategistDeps;
}): Promise<NewOutreachItem | null> {
  const { now, config, weights, ideas, taken, deps } = args;
  if (!config.enabledChannels.includes("email")) return null;
  if (now.getUTCDay() !== config.digestWeekdayUtc) return null;

  const weekKey = isoWeekKey(now);
  const dedupeKey = digestDedupeKey(weekKey);
  const existing = await (deps.findExistingDedupeKeys ?? findExistingDedupeKeys)([dedupeKey]);
  if (existing.has(dedupeKey)) return null;

  let pool = ideas.filter((i) => publishedWithin(i, now, 7));
  if (pool.length === 0) pool = ideas.filter((i) => publishedWithin(i, now, 30));
  const top = pool.sort((a, b) => b.demandScore - a.demandScore).slice(0, 3);
  if (top.length === 0) return null;

  const hook = pickHookStyle(weights, deps.rng ?? Math.random);
  const digest = buildWeeklyDigest(top, weekKey, hook);
  return {
    ideaDropId: null,
    campaignType: "weekly_digest",
    channel: "email",
    format: "digest",
    hookStyle: hook,
    scheduledAt: pickSlot({ channel: "email", dayOffset: 0, now, config, weights, taken }),
    dedupeKey,
    payload: { title: digest.subject, text: digest.text, html: digest.html, utmUrl: digest.utmUrl, label: digest.label },
  };
}
