import "server-only";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { nextRetryAt, startOfUtcDay } from "./policy";
import {
  isHookStyle,
  isOutreachChannel,
  isOutreachStatus,
  type CampaignType,
  type NewOutreachItem,
  type OutreachChannel,
  type OutreachFormat,
  type OutreachPayload,
  type OutreachQueueItem,
  type OutreachStatus,
} from "./types";

const TABLE = "outreach_queue";

export interface OutreachQueueRow {
  id: string;
  idea_drop_id: string | null;
  campaign_type: string;
  channel: string;
  format: string;
  hook_style: string;
  payload: unknown;
  scheduled_at: string;
  status: string;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  external_post_id: string | null;
  external_url: string | null;
  dedupe_key: string;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export function rowToItem(row: OutreachQueueRow): OutreachQueueItem {
  const payload =
    row.payload && typeof row.payload === "object" ? (row.payload as OutreachPayload) : ({ utmUrl: "" } as OutreachPayload);
  return {
    id: row.id,
    ideaDropId: row.idea_drop_id,
    campaignType: row.campaign_type as CampaignType,
    channel: (isOutreachChannel(row.channel) ? row.channel : "bluesky") as OutreachChannel,
    format: row.format as OutreachFormat,
    hookStyle: isHookStyle(row.hook_style) ? row.hook_style : "pain_stat",
    payload,
    scheduledAt: row.scheduled_at,
    status: isOutreachStatus(row.status) ? row.status : "queued",
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    lastError: row.last_error,
    externalPostId: row.external_post_id,
    externalUrl: row.external_url,
    dedupeKey: row.dedupe_key,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toInsertRow(item: NewOutreachItem) {
  return {
    idea_drop_id: item.ideaDropId,
    campaign_type: item.campaignType,
    channel: item.channel,
    format: item.format,
    hook_style: item.hookStyle,
    payload: item.payload,
    scheduled_at: item.scheduledAt,
    dedupe_key: item.dedupeKey,
    max_attempts: item.maxAttempts ?? 3,
  };
}

/**
 * Inserts rows, silently ignoring any whose `dedupe_key` already exists
 * (upsert-ignore). Returns only the rows that were actually created, so callers
 * can tell a fresh enqueue from an idempotent replay.
 */
export async function enqueueOutreach(items: NewOutreachItem[]): Promise<OutreachQueueItem[]> {
  if (items.length === 0) return [];

  // The same key twice in one batch would make PostgREST's ON CONFLICT error out.
  const unique = Array.from(new Map(items.map((i) => [i.dedupeKey, i])).values());

  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from(TABLE)
    .upsert(unique.map(toInsertRow), { onConflict: "dedupe_key", ignoreDuplicates: true })
    .select("*");
  if (error) throw new Error(`enqueueOutreach failed: ${error.message}`);
  return ((data ?? []) as OutreachQueueRow[]).map(rowToItem);
}

/** Existing dedupe keys among `keys`, so planners can skip work that is already queued. */
export async function findExistingDedupeKeys(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const supabase = getSupabaseServerClient();
  const found = new Set<string>();
  for (let i = 0; i < keys.length; i += 100) {
    const { data, error } = await supabase
      .from(TABLE)
      .select("dedupe_key")
      .in("dedupe_key", keys.slice(i, i + 100));
    if (error) throw new Error(`findExistingDedupeKeys failed: ${error.message}`);
    for (const row of (data ?? []) as { dedupe_key: string }[]) found.add(row.dedupe_key);
  }
  return found;
}

/** Due rows (`queued` and scheduled in the past), oldest first. Does NOT claim them. */
export async function listDueItems(
  now: Date,
  options: { channels?: OutreachChannel[]; limit?: number } = {},
): Promise<OutreachQueueItem[]> {
  const supabase = getSupabaseServerClient();
  let query = supabase
    .from(TABLE)
    .select("*")
    .eq("status", "queued")
    .lte("scheduled_at", now.toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(options.limit ?? 25);
  if (options.channels) {
    if (options.channels.length === 0) return [];
    query = query.in("channel", options.channels);
  }
  const { data, error } = await query;
  if (error) throw new Error(`listDueItems failed: ${error.message}`);
  return ((data ?? []) as OutreachQueueRow[]).map(rowToItem);
}

/**
 * Atomically claims one queued row. PostgREST has no `FOR UPDATE SKIP LOCKED`,
 * so the claim is a conditional update (`... WHERE id = ? AND status = 'queued'`):
 * if another process already flipped the row, zero rows match and we get null.
 */
export async function claimItem(item: OutreachQueueItem, now: Date): Promise<OutreachQueueItem | null> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from(TABLE)
    .update({ status: "publishing", attempts: item.attempts + 1, updated_at: now.toISOString() })
    .eq("id", item.id)
    .eq("status", "queued")
    .select("*");
  if (error) throw new Error(`claimItem failed: ${error.message}`);
  const row = ((data ?? []) as OutreachQueueRow[])[0];
  return row ? rowToItem(row) : null;
}

/** Published-row counts per channel since the start of the current UTC day (the daily-cap window). */
export async function countPublishedTodayByChannel(now: Date): Promise<Partial<Record<OutreachChannel, number>>> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from(TABLE)
    .select("channel")
    .eq("status", "published")
    .gte("published_at", startOfUtcDay(now).toISOString())
    .limit(2000);
  if (error) throw new Error(`countPublishedTodayByChannel failed: ${error.message}`);

  const counts: Partial<Record<OutreachChannel, number>> = {};
  for (const row of (data ?? []) as { channel: string }[]) {
    if (isOutreachChannel(row.channel)) counts[row.channel] = (counts[row.channel] ?? 0) + 1;
  }
  return counts;
}

async function patch(id: string, fields: Record<string, unknown>, onlyIfStatus?: OutreachStatus[]): Promise<boolean> {
  const supabase = getSupabaseServerClient();
  let query = supabase
    .from(TABLE)
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (onlyIfStatus && onlyIfStatus.length > 0) query = query.in("status", onlyIfStatus);
  const { data, error } = await query.select("id");
  if (error) throw new Error(`outreach_queue update failed: ${error.message}`);
  return (data ?? []).length > 0;
}

export async function markPublished(
  id: string,
  result: { externalPostId?: string; externalUrl?: string; warning?: string },
  now = new Date(),
): Promise<void> {
  await patch(id, {
    status: "published",
    published_at: now.toISOString(),
    external_post_id: result.externalPostId ?? null,
    external_url: result.externalUrl ?? null,
    last_error: result.warning ?? null,
  });
}

export async function markSkipped(id: string, reason: string): Promise<void> {
  await patch(id, { status: "skipped", last_error: reason });
}

export async function markFailed(id: string, error: string): Promise<void> {
  await patch(id, { status: "failed", last_error: error.slice(0, 500) });
}

/** Puts a failed attempt back in the queue with exponential backoff (15m * 2^(attempts-1)). */
export async function requeueWithBackoff(id: string, attempts: number, error: string, now = new Date()): Promise<string> {
  const scheduledAt = nextRetryAt(attempts, now);
  await patch(id, { status: "queued", scheduled_at: scheduledAt, last_error: error.slice(0, 500) });
  return scheduledAt;
}

/**
 * A worker that dies between claiming a row and recording its result leaves it
 * `publishing` forever. We deliberately do NOT re-queue those: the external post
 * may already be live, and re-posting would duplicate it. They are failed with a
 * clear marker so an operator can decide via "Retry" in /admin/outreach.
 */
export async function failStuckPublishing(now: Date, olderThanMs = 10 * 60 * 1000): Promise<number> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from(TABLE)
    .update({
      status: "failed",
      last_error: "stuck_publishing: worker stopped mid-publish; check the channel before retrying",
      updated_at: now.toISOString(),
    })
    .eq("status", "publishing")
    .lt("updated_at", new Date(now.getTime() - olderThanMs).toISOString())
    .select("id");
  if (error) throw new Error(`failStuckPublishing failed: ${error.message}`);
  return (data ?? []).length;
}

export interface ListQueueOptions {
  statuses?: OutreachStatus[];
  channels?: OutreachChannel[];
  limit?: number;
  /** `asc` = soonest first (upcoming view), `desc` = most recent first (history view). */
  order?: "asc" | "desc";
  orderBy?: "scheduled_at" | "published_at" | "created_at";
}

export async function listQueue(options: ListQueueOptions = {}): Promise<OutreachQueueItem[]> {
  const supabase = getSupabaseServerClient();
  let query = supabase
    .from(TABLE)
    .select("*")
    .order(options.orderBy ?? "scheduled_at", { ascending: (options.order ?? "asc") === "asc" })
    .limit(options.limit ?? 100);
  if (options.statuses && options.statuses.length > 0) query = query.in("status", options.statuses);
  if (options.channels && options.channels.length > 0) query = query.in("channel", options.channels);
  const { data, error } = await query;
  if (error) throw new Error(`listQueue failed: ${error.message}`);
  return ((data ?? []) as OutreachQueueRow[]).map(rowToItem);
}

export async function getQueueItem(id: string): Promise<OutreachQueueItem | null> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase.from(TABLE).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`getQueueItem failed: ${error.message}`);
  return data ? rowToItem(data as OutreachQueueRow) : null;
}

/** Admin: cancel a row that has not started publishing. */
export async function cancelItem(id: string): Promise<boolean> {
  return patch(id, { status: "cancelled", last_error: "cancelled_by_admin" }, ["queued"]);
}

/** Admin: re-queue a terminal row for another full round of attempts. */
export async function retryItem(id: string, now = new Date()): Promise<boolean> {
  return patch(
    id,
    { status: "queued", attempts: 0, scheduled_at: now.toISOString(), last_error: null },
    ["failed", "skipped", "cancelled"],
  );
}

/** Admin: pull a queued row forward to now and flag it urgent (bypasses quiet hours + daily caps). */
export async function publishItemNow(id: string, now = new Date()): Promise<boolean> {
  const item = await getQueueItem(id);
  if (!item || item.status !== "queued") return false;
  return patch(id, { scheduled_at: now.toISOString(), payload: { ...item.payload, urgent: true } }, ["queued"]);
}

/** Drops that already have any `drop_drip` row, so the Strategist never starts a second campaign. */
export async function listDropIdsWithDrip(ideaIds: string[]): Promise<Set<string>> {
  if (ideaIds.length === 0) return new Set();
  const supabase = getSupabaseServerClient();
  const found = new Set<string>();
  for (let i = 0; i < ideaIds.length; i += 100) {
    const { data, error } = await supabase
      .from(TABLE)
      .select("idea_drop_id")
      .eq("campaign_type", "drop_drip")
      .in("idea_drop_id", ideaIds.slice(i, i + 100));
    if (error) throw new Error(`listDropIdsWithDrip failed: ${error.message}`);
    for (const row of (data ?? []) as { idea_drop_id: string | null }[]) {
      if (row.idea_drop_id) found.add(row.idea_drop_id);
    }
  }
  return found;
}

/** Channel + time of every open `queued` row; planners use it to stagger new slots away from existing ones. */
export async function listQueuedSlots(limit = 2000): Promise<{ channel: OutreachChannel; scheduledAt: string }[]> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from(TABLE)
    .select("channel, scheduled_at")
    .eq("status", "queued")
    .limit(limit);
  if (error) throw new Error(`listQueuedSlots failed: ${error.message}`);
  return ((data ?? []) as { channel: string; scheduled_at: string }[])
    .filter((r) => isOutreachChannel(r.channel))
    .map((r) => ({ channel: r.channel as OutreachChannel, scheduledAt: r.scheduled_at }));
}

export async function listPublishedSince(sinceIso: string, limit = 2000): Promise<OutreachQueueItem[]> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .eq("status", "published")
    .gte("published_at", sinceIso)
    .order("published_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`listPublishedSince failed: ${error.message}`);
  return ((data ?? []) as OutreachQueueRow[]).map(rowToItem);
}

export interface QueueCounts {
  queued: number;
  published: number;
  failed: number;
  skipped: number;
  /** Next scheduled `queued` row, if any. */
  next: OutreachQueueItem | null;
}

/** Status counts for rows touched since `sinceIso` plus the whole open queue; feeds Telegram + the admin header. */
export async function getQueueCounts(sinceIso: string): Promise<QueueCounts> {
  const supabase = getSupabaseServerClient();
  const [recentRes, queuedRes, nextRes] = await Promise.all([
    supabase.from(TABLE).select("status").gte("updated_at", sinceIso).in("status", ["published", "failed", "skipped"]).limit(2000),
    supabase.from(TABLE).select("id", { count: "exact", head: true }).eq("status", "queued"),
    supabase.from(TABLE).select("*").eq("status", "queued").order("scheduled_at", { ascending: true }).limit(1),
  ]);
  if (recentRes.error) throw new Error(`getQueueCounts failed: ${recentRes.error.message}`);

  const counts = { published: 0, failed: 0, skipped: 0 };
  for (const row of (recentRes.data ?? []) as { status: string }[]) {
    if (row.status === "published") counts.published++;
    else if (row.status === "failed") counts.failed++;
    else if (row.status === "skipped") counts.skipped++;
  }
  const nextRow = ((nextRes.data ?? []) as OutreachQueueRow[])[0];
  return {
    queued: queuedRes.count ?? 0,
    ...counts,
    next: nextRow ? rowToItem(nextRow) : null,
  };
}
