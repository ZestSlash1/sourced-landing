import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Call = [method: string, args: unknown[]];
let calls: Call[] = [];
let tables: string[] = [];
let result: { data?: unknown; error?: { message: string } | null; count?: number } = { data: [], error: null };

/** Every chained method records itself and returns the builder; awaiting it yields `result`. */
function makeBuilder(): unknown {
  const builder: unknown = new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === "then") {
          return (resolve: (v: unknown) => void) => resolve(result);
        }
        return (...args: unknown[]) => {
          calls.push([prop, args]);
          return builder;
        };
      },
    },
  );
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: () => ({
    from: (table: string) => {
      tables.push(table);
      return makeBuilder();
    },
  }),
}));

import {
  BACKOFF_BASE_MS,
  capRemaining,
  computeBackoffMs,
  isInQuietHours,
  isoWeekKey,
  nextRetryAt,
  startOfUtcDay,
} from "../policy";
import {
  cancelItem,
  claimItem,
  countPublishedTodayByChannel,
  enqueueOutreach,
  failStuckPublishing,
  retryItem,
  rowToItem,
  type OutreachQueueRow,
} from "../queue-repository";
import { DEFAULT_OUTREACH_CONFIG, type NewOutreachItem, type OutreachQueueItem } from "../types";

function makeNew(overrides: Partial<NewOutreachItem> = {}): NewOutreachItem {
  return {
    ideaDropId: "sourced-2026-12-01-001",
    campaignType: "drop_drip",
    channel: "bluesky",
    format: "single",
    hookStyle: "pain_stat",
    payload: { text: "hello", utmUrl: "https://www.getsourced.dev/feed/x" },
    scheduledAt: "2026-12-08T14:00:00.000Z",
    dedupeKey: "drop_drip:sourced-2026-12-01-001:bluesky:0",
    ...overrides,
  };
}

function makeRow(overrides: Partial<OutreachQueueRow> = {}): OutreachQueueRow {
  return {
    id: "q-1",
    idea_drop_id: "sourced-2026-12-01-001",
    campaign_type: "drop_drip",
    channel: "bluesky",
    format: "single",
    hook_style: "pain_stat",
    payload: { text: "hello", utmUrl: "https://www.getsourced.dev/feed/x" },
    scheduled_at: "2026-12-08T14:00:00.000Z",
    status: "queued",
    attempts: 0,
    max_attempts: 3,
    last_error: null,
    external_post_id: null,
    external_url: null,
    dedupe_key: "drop_drip:sourced-2026-12-01-001:bluesky:0",
    published_at: null,
    created_at: "2026-12-08T00:00:00.000Z",
    updated_at: "2026-12-08T00:00:00.000Z",
    ...overrides,
  };
}

function callsOf(method: string): unknown[][] {
  return calls.filter(([m]) => m === method).map(([, args]) => args);
}

beforeEach(() => {
  calls = [];
  tables = [];
  result = { data: [], error: null };
});

describe("retry backoff math", () => {
  it("doubles from 15 minutes per attempt", () => {
    expect(computeBackoffMs(1)).toBe(15 * 60_000);
    expect(computeBackoffMs(2)).toBe(30 * 60_000);
    expect(computeBackoffMs(3)).toBe(60 * 60_000);
    expect(computeBackoffMs(4)).toBe(120 * 60_000);
    expect(BACKOFF_BASE_MS).toBe(15 * 60_000);
  });

  it("treats attempts <= 0 as the first retry rather than going sub-base", () => {
    expect(computeBackoffMs(0)).toBe(15 * 60_000);
    expect(computeBackoffMs(-3)).toBe(15 * 60_000);
  });

  it("computes the absolute next-retry timestamp from now", () => {
    const now = new Date("2026-12-08T10:00:00.000Z");
    expect(nextRetryAt(1, now)).toBe("2026-12-08T10:15:00.000Z");
    expect(nextRetryAt(3, now)).toBe("2026-12-08T11:00:00.000Z");
  });
});

describe("quiet hours", () => {
  const quiet = { start: 2, end: 7 };
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 8, hour, 30));

  it("is inclusive of start and exclusive of end", () => {
    expect(isInQuietHours(at(1), quiet)).toBe(false);
    expect(isInQuietHours(at(2), quiet)).toBe(true);
    expect(isInQuietHours(at(6), quiet)).toBe(true);
    expect(isInQuietHours(at(7), quiet)).toBe(false);
  });

  it("wraps midnight when start > end", () => {
    const overnight = { start: 22, end: 6 };
    expect(isInQuietHours(at(23), overnight)).toBe(true);
    expect(isInQuietHours(at(0), overnight)).toBe(true);
    expect(isInQuietHours(at(5), overnight)).toBe(true);
    expect(isInQuietHours(at(6), overnight)).toBe(false);
    expect(isInQuietHours(at(12), overnight)).toBe(false);
  });

  it("start === end disables quiet hours entirely", () => {
    for (let h = 0; h < 24; h++) expect(isInQuietHours(at(h), { start: 5, end: 5 })).toBe(false);
  });
});

describe("daily cap enforcement", () => {
  it("returns the remaining slots and never goes negative", () => {
    const cfg = DEFAULT_OUTREACH_CONFIG;
    expect(capRemaining("postiz_x", { postiz_x: 3 }, cfg)).toBe(1);
    expect(capRemaining("postiz_x", { postiz_x: 4 }, cfg)).toBe(0);
    expect(capRemaining("postiz_x", { postiz_x: 9 }, cfg)).toBe(0);
    expect(capRemaining("devto", {}, cfg)).toBe(1);
  });

  it("a cap of 0 disables the channel", () => {
    const cfg = { dailyCapsByChannel: { ...DEFAULT_OUTREACH_CONFIG.dailyCapsByChannel, bluesky: 0 } };
    expect(capRemaining("bluesky", {}, cfg)).toBe(0);
  });

  it("counts today's published rows per channel from the UTC-day window", async () => {
    result = {
      data: [{ channel: "bluesky" }, { channel: "bluesky" }, { channel: "postiz_x" }, { channel: "not_a_channel" }],
      error: null,
    };
    const now = new Date("2026-12-08T15:45:00.000Z");
    const counts = await countPublishedTodayByChannel(now);

    expect(counts).toEqual({ bluesky: 2, postiz_x: 1 });
    expect(callsOf("gte")[0]).toEqual(["published_at", startOfUtcDay(now).toISOString()]);
    expect(startOfUtcDay(now).toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(callsOf("eq")[0]).toEqual(["status", "published"]);
  });
});

describe("ISO week key (weekly digest dedupe)", () => {
  it("handles year boundaries", () => {
    expect(isoWeekKey(new Date("2026-01-01T12:00:00Z"))).toBe("2026-W01");
    expect(isoWeekKey(new Date("2026-12-31T12:00:00Z"))).toBe("2026-W53");
    expect(isoWeekKey(new Date("2027-01-01T12:00:00Z"))).toBe("2026-W53");
    expect(isoWeekKey(new Date("2027-01-04T12:00:00Z"))).toBe("2027-W01");
  });
});

describe("enqueueOutreach (dedupe_key upsert-ignore)", () => {
  it("upserts on dedupe_key with ignoreDuplicates and returns only newly-created rows", async () => {
    result = { data: [makeRow()], error: null };
    const created = await enqueueOutreach([makeNew()]);

    expect(tables).toEqual(["outreach_queue"]);
    const [rows, options] = callsOf("upsert")[0] as [Record<string, unknown>[], Record<string, unknown>];
    expect(options).toEqual({ onConflict: "dedupe_key", ignoreDuplicates: true });
    expect(rows[0]).toMatchObject({
      dedupe_key: "drop_drip:sourced-2026-12-01-001:bluesky:0",
      channel: "bluesky",
      max_attempts: 3,
    });
    expect(created).toHaveLength(1);
    expect(created[0].dedupeKey).toBe("drop_drip:sourced-2026-12-01-001:bluesky:0");
  });

  it("collapses duplicate keys inside one batch (ON CONFLICT cannot touch a row twice)", async () => {
    result = { data: [], error: null };
    await enqueueOutreach([makeNew(), makeNew({ payload: { text: "dupe", utmUrl: "u" } }), makeNew({ dedupeKey: "other" })]);
    const [rows] = callsOf("upsert")[0] as [Record<string, unknown>[]];
    expect(rows.map((r) => r.dedupe_key)).toEqual(["drop_drip:sourced-2026-12-01-001:bluesky:0", "other"]);
  });

  it("returns an empty list on replay (all keys already present) and skips the round trip for empty input", async () => {
    result = { data: [], error: null };
    expect(await enqueueOutreach([makeNew()])).toEqual([]);

    calls = [];
    expect(await enqueueOutreach([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("surfaces database errors", async () => {
    result = { data: null, error: { message: "boom" } };
    await expect(enqueueOutreach([makeNew()])).rejects.toThrow("enqueueOutreach failed: boom");
  });
});

describe("claimItem (atomic claim)", () => {
  const queued: OutreachQueueItem = rowToItem(makeRow({ attempts: 1 }));
  const now = new Date("2026-12-08T14:05:00.000Z");

  it("flips status to publishing, bumps attempts, and is conditional on status = queued", async () => {
    result = { data: [makeRow({ status: "publishing", attempts: 2 })], error: null };
    const claimed = await claimItem(queued, now);

    const [fields] = callsOf("update")[0] as [Record<string, unknown>];
    expect(fields).toMatchObject({ status: "publishing", attempts: 2 });
    expect(callsOf("eq")).toContainEqual(["id", "q-1"]);
    expect(callsOf("eq")).toContainEqual(["status", "queued"]);
    expect(claimed?.status).toBe("publishing");
    expect(claimed?.attempts).toBe(2);
  });

  it("returns null when another worker already claimed the row (no rows matched)", async () => {
    result = { data: [], error: null };
    expect(await claimItem(queued, now)).toBeNull();
  });
});

describe("admin state transitions", () => {
  it("only cancels rows that are still queued", async () => {
    result = { data: [{ id: "q-1" }], error: null };
    expect(await cancelItem("q-1")).toBe(true);
    expect(callsOf("in")).toContainEqual(["status", ["queued"]]);
    const [fields] = callsOf("update")[0] as [Record<string, unknown>];
    expect(fields).toMatchObject({ status: "cancelled" });
  });

  it("retry only revives terminal rows and resets attempts", async () => {
    result = { data: [{ id: "q-1" }], error: null };
    const now = new Date("2026-12-08T09:00:00.000Z");
    expect(await retryItem("q-1", now)).toBe(true);
    expect(callsOf("in")).toContainEqual(["status", ["failed", "skipped", "cancelled"]]);
    const [fields] = callsOf("update")[0] as [Record<string, unknown>];
    expect(fields).toMatchObject({ status: "queued", attempts: 0, scheduled_at: now.toISOString(), last_error: null });
  });

  it("reports false when nothing matched", async () => {
    result = { data: [], error: null };
    expect(await cancelItem("missing")).toBe(false);
  });

  it("marks orphaned `publishing` rows failed instead of re-queueing them (no double-posting)", async () => {
    result = { data: [{ id: "a" }, { id: "b" }], error: null };
    const now = new Date("2026-12-08T12:00:00.000Z");
    const n = await failStuckPublishing(now, 10 * 60_000);

    expect(n).toBe(2);
    const [fields] = callsOf("update")[0] as [Record<string, unknown>];
    expect(fields.status).toBe("failed");
    expect(String(fields.last_error)).toContain("stuck_publishing");
    expect(callsOf("eq")).toContainEqual(["status", "publishing"]);
    expect(callsOf("lt")[0]).toEqual(["updated_at", "2026-12-08T11:50:00.000Z"]);
  });
});

describe("rowToItem", () => {
  it("maps snake_case rows and tolerates unknown enum values", () => {
    const item = rowToItem(makeRow({ channel: "mystery", hook_style: "weird", status: "nope", payload: null }));
    expect(item.channel).toBe("bluesky");
    expect(item.hookStyle).toBe("pain_stat");
    expect(item.status).toBe("queued");
    expect(item.payload).toEqual({ utmUrl: "" });
    expect(item.ideaDropId).toBe("sourced-2026-12-01-001");
  });
});
