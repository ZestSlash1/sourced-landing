/**
 * Outreach Dispatcher (spec §3.4): the only agent that publishes.
 *
 * Every tick it takes up to 3 due `queued` rows, enforces quiet hours and the
 * per-channel daily caps, claims each row with a conditional update, hands it
 * to the channel adapter and records the outcome:
 *   published -> markPublished (+ a legacy `distribution_published` event)
 *   skipped   -> markSkipped   (missing credentials never retry or crash)
 *   failed    -> exponential backoff re-queue until max_attempts, then `failed`
 *
 * Rows an admin pushed with "Publish now" carry `payload.urgent` and bypass
 * quiet hours, daily caps and a disabled-channel setting (the human decided).
 */
import "server-only";
import { createHash } from "node:crypto";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { publishOutreachItem } from "../adapters";
import { getOutreachConfig } from "../config";
import { capRemaining, isInQuietHours } from "../policy";
import {
  claimItem,
  countPublishedTodayByChannel,
  listDueItems,
  markFailed,
  markPublished,
  markSkipped,
  requeueWithBackoff,
} from "../queue-repository";
import type { AdapterResult, OutreachChannel, OutreachConfig, OutreachQueueItem } from "../types";

export const MAX_CLAIMS_PER_TICK = 3;
const DUE_FETCH_LIMIT = 100;

/** Legacy Distributor channel name for an outreach channel (so it never double-posts a launch). */
const LEGACY_CHANNEL: Partial<Record<OutreachChannel, string>> = {
  postiz_x: "postiz",
  postiz_linkedin: "postiz",
  bluesky: "bluesky",
  devto: "devto",
};

export interface DispatchFailure {
  id: string;
  channel: OutreachChannel;
  error: string;
}

export interface DispatchResult {
  claimed: number;
  published: number;
  skipped: number;
  requeued: number;
  failed: number;
  deferredQuiet: number;
  deferredCap: number;
  deferredDisabled: number;
  /** Eligible due rows remain beyond this tick's claim budget (the worker should tick again soon). */
  hasMore: boolean;
  failures: DispatchFailure[];
  summary: string;
}

export interface DispatcherDeps {
  now?: Date;
  config?: OutreachConfig;
  maxClaims?: number;
  listDueItems?: (now: Date, options: { limit: number }) => Promise<OutreachQueueItem[]>;
  claimItem?: (item: OutreachQueueItem, now: Date) => Promise<OutreachQueueItem | null>;
  countPublishedToday?: (now: Date) => Promise<Partial<Record<OutreachChannel, number>>>;
  publish?: (item: OutreachQueueItem) => Promise<AdapterResult>;
  markPublished?: typeof markPublished;
  markSkipped?: typeof markSkipped;
  markFailed?: typeof markFailed;
  requeueWithBackoff?: typeof requeueWithBackoff;
  recordLegacyPublished?: (item: OutreachQueueItem, result: AdapterResult) => Promise<void>;
}

function legacyEventId(queueId: string): string {
  const hash = createHash("sha256").update(`outreach_published:${queueId}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Writes the same `distribution_published` event the legacy Distributor reads, so
 * its launch-pack publisher treats this channel/drop as already covered. One event
 * per queue row (never the per-slug row the legacy code owns), idempotent by id.
 */
export async function recordLegacyPublished(item: OutreachQueueItem, result: AdapterResult): Promise<void> {
  const legacy = LEGACY_CHANNEL[item.channel];
  const slug = item.payload.slug?.trim();
  if (!legacy || !slug || item.campaignType !== "drop_drip") return;
  try {
    const supabase = getSupabaseServerClient();
    const { error } = await supabase.from("events").upsert(
      {
        id: legacyEventId(item.id),
        event_type: "distribution_published",
        session_id: "system:agent-crew",
        metadata: {
          slug,
          ideaId: item.ideaDropId,
          channels: [legacy],
          externalUrls: result.externalUrl ? { [legacy]: result.externalUrl } : {},
          source: "outreach",
          updatedAt: new Date().toISOString(),
        },
      },
      { onConflict: "id" },
    );
    if (error) console.warn(`[outreach] legacy distribution event failed: ${error.message}`);
  } catch (err) {
    console.warn("[outreach] legacy distribution event failed:", err instanceof Error ? err.message : err);
  }
}

export async function runDispatcher(deps: DispatcherDeps = {}): Promise<DispatchResult> {
  const now = deps.now ?? new Date();
  const config = deps.config ?? (await getOutreachConfig());
  const maxClaims = deps.maxClaims ?? MAX_CLAIMS_PER_TICK;

  const doClaim = deps.claimItem ?? claimItem;
  const doPublish = deps.publish ?? publishOutreachItem;
  const doMarkPublished = deps.markPublished ?? markPublished;
  const doMarkSkipped = deps.markSkipped ?? markSkipped;
  const doMarkFailed = deps.markFailed ?? markFailed;
  const doRequeue = deps.requeueWithBackoff ?? requeueWithBackoff;
  const doRecordLegacy = deps.recordLegacyPublished ?? recordLegacyPublished;

  const result: DispatchResult = {
    claimed: 0,
    published: 0,
    skipped: 0,
    requeued: 0,
    failed: 0,
    deferredQuiet: 0,
    deferredCap: 0,
    deferredDisabled: 0,
    hasMore: false,
    failures: [],
    summary: "",
  };

  const due = await (deps.listDueItems ?? listDueItems)(now, { limit: DUE_FETCH_LIMIT });
  if (due.length === 0) {
    result.summary = "Nothing due";
    return result;
  }

  // Human-pushed rows first, then oldest-first (the repository already orders by scheduled_at).
  const ordered = [...due].sort((a, b) => Number(Boolean(b.payload.urgent)) - Number(Boolean(a.payload.urgent)));
  const quiet = isInQuietHours(now, config.quietHoursUtc);
  const enabled = new Set<OutreachChannel>(config.enabledChannels);
  const publishedToday = { ...(await (deps.countPublishedToday ?? countPublishedTodayByChannel)(now)) };

  for (const item of ordered) {
    const urgent = Boolean(item.payload.urgent);

    if (!urgent) {
      if (!enabled.has(item.channel)) {
        result.deferredDisabled++;
        continue;
      }
      if (quiet) {
        result.deferredQuiet++;
        continue;
      }
      if (capRemaining(item.channel, publishedToday, config) <= 0) {
        result.deferredCap++;
        continue;
      }
    }

    if (result.claimed >= maxClaims) {
      result.hasMore = true;
      break;
    }

    const claimed = await doClaim(item, now);
    if (!claimed) continue; // another worker got there first
    result.claimed++;

    let outcome: AdapterResult;
    try {
      outcome = await doPublish(claimed);
    } catch (err) {
      outcome = { status: "failed", reason: err instanceof Error ? err.message : String(err), retryable: true };
    }

    if (outcome.status === "published") {
      await doMarkPublished(claimed.id, outcome, now);
      publishedToday[claimed.channel] = (publishedToday[claimed.channel] ?? 0) + 1;
      result.published++;
      await doRecordLegacy(claimed, outcome);
    } else if (outcome.status === "skipped") {
      await doMarkSkipped(claimed.id, outcome.reason ?? "skipped");
      result.skipped++;
    } else {
      const reason = outcome.reason ?? "publish_failed";
      // `attempts` was incremented by the claim, so it is the number of tries made so far.
      if (outcome.retryable !== false && claimed.attempts < claimed.maxAttempts) {
        await doRequeue(claimed.id, claimed.attempts, reason, now);
        result.requeued++;
      } else {
        await doMarkFailed(claimed.id, reason);
        result.failed++;
        result.failures.push({ id: claimed.id, channel: claimed.channel, error: reason });
      }
    }
  }

  const parts = [
    `${result.published} published`,
    result.skipped ? `${result.skipped} skipped` : null,
    result.requeued ? `${result.requeued} retrying` : null,
    result.failed ? `${result.failed} failed` : null,
    result.deferredQuiet ? `${result.deferredQuiet} held for quiet hours` : null,
    result.deferredCap ? `${result.deferredCap} held by daily cap` : null,
    result.deferredDisabled ? `${result.deferredDisabled} on disabled channels` : null,
  ].filter(Boolean);
  result.summary = parts.join(", ");
  return result;
}
