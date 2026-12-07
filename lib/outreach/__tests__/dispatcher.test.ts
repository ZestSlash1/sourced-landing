import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock("../adapters", () => ({ publishOutreachItem: vi.fn() }));
vi.mock("../config", () => ({ getOutreachConfig: vi.fn() }));
vi.mock("../queue-repository", () => ({
  claimItem: vi.fn(),
  countPublishedTodayByChannel: vi.fn(),
  listDueItems: vi.fn(),
  markFailed: vi.fn(),
  markPublished: vi.fn(),
  markSkipped: vi.fn(),
  requeueWithBackoff: vi.fn(),
}));

import { runDispatcher, type DispatcherDeps } from "../agents/dispatcher";
import { DEFAULT_OUTREACH_CONFIG, type AdapterResult, type OutreachChannel, type OutreachQueueItem } from "../types";

const DAYTIME = new Date("2026-12-08T14:00:00.000Z");
const QUIET = new Date("2026-12-08T03:00:00.000Z");

let seq = 0;
function item(over: Partial<OutreachQueueItem> = {}): OutreachQueueItem {
  seq++;
  return {
    id: `q${seq}`,
    ideaDropId: "drop-1",
    campaignType: "drop_drip",
    channel: "postiz_x",
    format: "single",
    hookStyle: "pain_stat",
    payload: { text: "hello", utmUrl: "https://x", slug: "s" },
    scheduledAt: "2026-12-08T09:00:00.000Z",
    status: "queued",
    attempts: 0,
    maxAttempts: 3,
    lastError: null,
    externalPostId: null,
    externalUrl: null,
    dedupeKey: `k${seq}`,
    publishedAt: null,
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    ...over,
  };
}

function setup(due: OutreachQueueItem[], overrides: Partial<DispatcherDeps> = {}, publishResult?: AdapterResult) {
  const calls = {
    published: [] as string[],
    skipped: [] as [string, string][],
    failed: [] as [string, string][],
    requeued: [] as [string, number, string][],
    legacy: [] as string[],
    publishedChannels: [] as OutreachChannel[],
  };
  const deps: DispatcherDeps = {
    now: DAYTIME,
    config: DEFAULT_OUTREACH_CONFIG,
    listDueItems: async () => due,
    claimItem: async (i) => ({ ...i, status: "publishing", attempts: i.attempts + 1 }),
    countPublishedToday: async () => ({}),
    publish: async (i) => {
      calls.publishedChannels.push(i.channel);
      return publishResult ?? { status: "published", externalPostId: `ext-${i.id}`, externalUrl: `https://p/${i.id}` };
    },
    markPublished: async (id) => void calls.published.push(id),
    markSkipped: async (id, reason) => void calls.skipped.push([id, reason]),
    markFailed: async (id, error) => void calls.failed.push([id, error]),
    requeueWithBackoff: async (id, attempts, error) => {
      calls.requeued.push([id, attempts, error]);
      return "later";
    },
    recordLegacyPublished: async (i) => void calls.legacy.push(i.id),
    ...overrides,
  };
  return { deps, calls };
}

describe("runDispatcher", () => {
  it("publishes due rows and records the outcome plus the legacy distribution event", async () => {
    const a = item();
    const { deps, calls } = setup([a]);
    const out = await runDispatcher(deps);
    expect(out.published).toBe(1);
    expect(calls.published).toEqual([a.id]);
    expect(calls.legacy).toEqual([a.id]);
  });

  it("claims at most 3 rows per tick and reports hasMore", async () => {
    const rows = [item(), item({ channel: "bluesky" }), item({ channel: "postiz_linkedin" }), item({ channel: "devto" })];
    const { deps, calls } = setup(rows, { config: { ...DEFAULT_OUTREACH_CONFIG, dailyCapsByChannel: { postiz_x: 9, postiz_linkedin: 9, bluesky: 9, devto: 9, email: 9 } } });
    const out = await runDispatcher(deps);
    expect(out.claimed).toBe(3);
    expect(calls.published).toHaveLength(3);
    expect(out.hasMore).toBe(true);
  });

  it("holds non-urgent rows during quiet hours but still sends admin 'Publish now' rows", async () => {
    const normal = item();
    const urgent = item({ channel: "bluesky", payload: { text: "now", utmUrl: "https://x", urgent: true } });
    const { deps, calls } = setup([normal, urgent], { now: QUIET });
    const out = await runDispatcher(deps);
    expect(out.deferredQuiet).toBe(1);
    expect(calls.published).toEqual([urgent.id]);
  });

  it("enforces per-channel daily caps, counting rows published in this tick", async () => {
    const rows = [item(), item(), item()];
    const config = { ...DEFAULT_OUTREACH_CONFIG, dailyCapsByChannel: { ...DEFAULT_OUTREACH_CONFIG.dailyCapsByChannel, postiz_x: 2 } };
    const { deps, calls } = setup(rows, { config, countPublishedToday: async () => ({ postiz_x: 1 }) });
    const out = await runDispatcher(deps);
    expect(calls.published).toHaveLength(1);
    expect(out.deferredCap).toBe(2);
  });

  it("lets urgent rows bypass the daily cap and a disabled channel", async () => {
    const urgent = item({ channel: "bluesky", payload: { text: "now", utmUrl: "https://x", urgent: true } });
    const config = { ...DEFAULT_OUTREACH_CONFIG, enabledChannels: ["postiz_x" as const] };
    const { deps, calls } = setup([urgent], { config, countPublishedToday: async () => ({ bluesky: 99 }) });
    await runDispatcher(deps);
    expect(calls.published).toEqual([urgent.id]);
  });

  it("holds rows on disabled channels without claiming them", async () => {
    const config = { ...DEFAULT_OUTREACH_CONFIG, enabledChannels: ["postiz_x" as const] };
    const claim = vi.fn();
    const { deps } = setup([item({ channel: "devto" })], { config, claimItem: claim });
    const out = await runDispatcher(deps);
    expect(out.deferredDisabled).toBe(1);
    expect(claim).not.toHaveBeenCalled();
  });

  it("marks missing-credential rows skipped instead of retrying", async () => {
    const a = item();
    const { deps, calls } = setup([a], {}, { status: "skipped", reason: "missing_credentials" });
    const out = await runDispatcher(deps);
    expect(calls.skipped).toEqual([[a.id, "missing_credentials"]]);
    expect(calls.requeued).toHaveLength(0);
    expect(out.skipped).toBe(1);
  });

  it("re-queues a retryable failure with backoff while attempts remain", async () => {
    const a = item({ attempts: 0 });
    const { deps, calls } = setup([a], {}, { status: "failed", reason: "http_503", retryable: true });
    const out = await runDispatcher(deps);
    expect(calls.requeued).toEqual([[a.id, 1, "http_503"]]);
    expect(out.requeued).toBe(1);
    expect(out.failed).toBe(0);
  });

  it("fails the row once max_attempts is reached and reports it", async () => {
    const a = item({ attempts: 2, maxAttempts: 3 });
    const { deps, calls } = setup([a], {}, { status: "failed", reason: "http_503", retryable: true });
    const out = await runDispatcher(deps);
    expect(calls.failed).toEqual([[a.id, "http_503"]]);
    expect(out.failures).toEqual([{ id: a.id, channel: "postiz_x", error: "http_503" }]);
  });

  it("fails permanent errors immediately", async () => {
    const a = item();
    const { deps, calls } = setup([a], {}, { status: "failed", reason: "unauthorized", retryable: false });
    await runDispatcher(deps);
    expect(calls.failed).toHaveLength(1);
    expect(calls.requeued).toHaveLength(0);
  });

  it("treats a thrown adapter as a retryable failure", async () => {
    const a = item();
    const { deps, calls } = setup([a], {
      publish: async () => {
        throw new Error("boom");
      },
    });
    await runDispatcher(deps);
    expect(calls.requeued).toEqual([[a.id, 1, "boom"]]);
  });

  it("skips rows another worker already claimed", async () => {
    const { deps, calls } = setup([item()], { claimItem: async () => null });
    const out = await runDispatcher(deps);
    expect(out.claimed).toBe(0);
    expect(calls.published).toHaveLength(0);
  });

  it("does nothing when nothing is due", async () => {
    const { deps } = setup([]);
    expect((await runDispatcher(deps)).summary).toBe("Nothing due");
  });
});
