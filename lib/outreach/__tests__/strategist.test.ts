import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../queue-repository", () => ({
  enqueueOutreach: vi.fn(),
  findExistingDedupeKeys: vi.fn(),
  listDropIdsWithDrip: vi.fn(),
  listQueuedSlots: vi.fn(),
}));
vi.mock("../config", () => ({
  getOutreachConfig: vi.fn(),
  getOutreachWeights: vi.fn(),
}));

import type { IdeaDrop } from "@/types/idea-drop";
import { isQuietHour } from "../policy";
import { pickHookStyle, pickSlot } from "../scheduling";
import { DRIP_PLAN, digestDedupeKey, dripDedupeKey, runStrategist, type StrategistDeps } from "../agents/strategist";
import {
  DEFAULT_OUTREACH_CONFIG,
  DEFAULT_OUTREACH_WEIGHTS,
  HOOK_STYLES,
  type NewOutreachItem,
  type OutreachQueueItem,
} from "../types";
import { makeIdea } from "./fixtures";

// Tuesday, 10:00 UTC: today's best-hour slots (12-21) are still ahead.
const NOW = new Date("2026-12-08T10:00:00.000Z");

function toQueueItems(items: NewOutreachItem[]): OutreachQueueItem[] {
  return items.map((i, n) => ({
    ...i,
    id: `q${n}`,
    status: "queued",
    attempts: 0,
    maxAttempts: 3,
    lastError: null,
    externalPostId: null,
    externalUrl: null,
    publishedAt: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  }));
}

function harness(overrides: Partial<StrategistDeps> = {}) {
  const captured: NewOutreachItem[] = [];
  const deps: StrategistDeps = {
    now: NOW,
    rng: () => 0.5,
    config: DEFAULT_OUTREACH_CONFIG,
    weights: DEFAULT_OUTREACH_WEIGHTS,
    listPublishedIdeas: async () => [makeIdea({ publishedAt: "2026-12-08T08:00:00.000Z" })],
    listDropIdsWithDrip: async () => new Set<string>(),
    readLegacyPublished: async () => new Map(),
    listQueuedSlots: async () => [],
    findExistingDedupeKeys: async () => new Set<string>(),
    enqueue: async (items) => {
      captured.push(...items);
      return toQueueItems(items);
    },
    ...overrides,
  };
  return { deps, captured };
}

describe("runStrategist drip schedule", () => {
  it("plans the staggered 7-day drip across channels for a fresh drop", async () => {
    const { deps, captured } = harness();
    const out = await runStrategist(deps);

    expect(out.dropsPlanned).toBe(1);
    expect(out.itemsEnqueued).toBe(10);

    const byKey = new Map(captured.map((c) => [c.dedupeKey, c]));
    const id = "sourced-2026-12-01-001";
    const expectDay = (channel: Parameters<typeof dripDedupeKey>[1], day: number, date: string, format: string) => {
      const item = byKey.get(dripDedupeKey(id, channel, day));
      expect(item, `${channel} day ${day}`).toBeDefined();
      expect(item!.format).toBe(format);
      expect(item!.campaignType).toBe("drop_drip");
      expect(item!.scheduledAt.slice(0, 10)).toBe(date);
    };

    expectDay("postiz_x", 0, "2026-12-08", "single");
    expectDay("bluesky", 0, "2026-12-08", "single");
    expectDay("postiz_linkedin", 0, "2026-12-08", "single");
    expectDay("postiz_x", 1, "2026-12-09", "thread");
    expectDay("bluesky", 1, "2026-12-09", "thread");
    expectDay("postiz_x", 3, "2026-12-11", "single");
    expectDay("postiz_linkedin", 3, "2026-12-11", "single");
    expectDay("devto", 3, "2026-12-11", "article");
    expectDay("postiz_x", 5, "2026-12-13", "single");
    expectDay("bluesky", 5, "2026-12-13", "single");
    expect(byKey.has(dripDedupeKey(id, "devto", 0))).toBe(false);
    expect(DRIP_PLAN.map((s) => s.dayOffset)).toEqual([0, 1, 3, 3, 5]);
  });

  it("schedules at the channel's best UTC hours, outside quiet hours and in the future", async () => {
    const { deps, captured } = harness();
    await runStrategist(deps);
    for (const item of captured) {
      const at = new Date(item.scheduledAt);
      expect(at.getTime()).toBeGreaterThan(NOW.getTime());
      expect(isQuietHour(at.getUTCHours(), DEFAULT_OUTREACH_CONFIG.quietHoursUtc)).toBe(false);
    }
    const xDay0 = captured.find((c) => c.dedupeKey.endsWith(":postiz_x:0"))!;
    expect(xDay0.scheduledAt).toBe("2026-12-08T13:00:00.000Z");
  });

  it("tags every URL with utm_content=<hook_style>, sharing one hook per day across channels", async () => {
    let n = 0;
    const seq = [0.5, 0.1, 0.9, 0.5, 0.1, 0.4, 0.5, 0.7];
    const { deps, captured } = harness({ rng: () => seq[n++ % seq.length] });
    await runStrategist(deps);

    for (const item of captured) {
      expect(item.payload.utmUrl).toContain(`utm_content=${item.hookStyle}`);
      expect(item.payload.utmUrl).toContain("utm_campaign=drop-invoice-chaser");
    }
    for (const day of [0, 1, 3]) {
      const hooks = new Set(captured.filter((c) => c.dedupeKey.endsWith(`:${day}`)).map((c) => c.hookStyle));
      expect(hooks.size).toBe(1);
    }
    for (const c of captured.filter((c) => c.dedupeKey.endsWith(":5"))) {
      expect(c.hookStyle).toBe("builder_prompt");
    }
  });

  it("only produces payloads the adapters can publish for each format", async () => {
    const { deps, captured } = harness();
    await runStrategist(deps);
    for (const item of captured) {
      if (item.format === "single") expect(item.payload.text).toContain(item.payload.utmUrl);
      if (item.format === "thread") expect(item.payload.threadParts).toHaveLength(3);
      if (item.format === "article") {
        expect(item.payload.title).toBeTruthy();
        expect(item.payload.markdownBody).toContain(item.payload.utmUrl);
        expect(item.payload.tags!.length).toBeLessThanOrEqual(4);
      }
    }
  });
});

describe("runStrategist filtering", () => {
  it("drops disabled channels from the plan", async () => {
    const { deps, captured } = harness({
      config: { ...DEFAULT_OUTREACH_CONFIG, enabledChannels: ["postiz_x"] },
    });
    await runStrategist(deps);
    expect(captured.length).toBeGreaterThan(0);
    expect(new Set(captured.map((c) => c.channel))).toEqual(new Set(["postiz_x"]));
  });

  it("does not restart a drop that already has a drip", async () => {
    const { deps, captured } = harness({ listDropIdsWithDrip: async (ids) => new Set(ids) });
    const out = await runStrategist(deps);
    expect(captured).toHaveLength(0);
    expect(out.summary).toBe("No new drops to plan");
  });

  it("ignores drops published more than 14 days ago", async () => {
    const { deps, captured } = harness({
      listPublishedIdeas: async () => [makeIdea({ publishedAt: "2026-11-01T00:00:00.000Z" })],
    });
    await runStrategist(deps);
    expect(captured).toHaveLength(0);
  });

  it("skips launch-day and Dev.to posts the legacy Distributor already published", async () => {
    const { deps, captured } = harness({
      readLegacyPublished: async () => new Map([["invoice-chaser", new Set(["postiz", "devto"])]]),
    });
    const out = await runStrategist(deps);
    const keys = captured.map((c) => c.dedupeKey);
    expect(keys.some((k) => k.endsWith(":postiz_x:0"))).toBe(false);
    expect(keys.some((k) => k.endsWith(":postiz_linkedin:0"))).toBe(false);
    expect(keys.some((k) => k.includes(":devto:"))).toBe(false);
    expect(keys.some((k) => k.endsWith(":bluesky:0"))).toBe(true);
    expect(keys.some((k) => k.endsWith(":postiz_x:1"))).toBe(true);
    expect(out.skippedLegacy).toBe(3);
  });

  it("caps new drops started per run", async () => {
    const ideas = [1, 2, 3, 4, 5].map((n) =>
      makeIdea({ id: `d${n}`, slug: `slug-${n}`, publishedAt: "2026-12-08T08:00:00.000Z" }),
    );
    const { deps } = harness({ listPublishedIdeas: async () => ideas });
    const out = await runStrategist(deps);
    expect(out.dropsPlanned).toBe(3);
  });

  it("staggers away from slots that are already queued on the same channel", async () => {
    const { deps, captured } = harness({
      listQueuedSlots: async () => [{ channel: "postiz_x", scheduledAt: "2026-12-08T13:00:00.000Z" }],
    });
    await runStrategist(deps);
    const xDay0 = captured.find((c) => c.dedupeKey.endsWith(":postiz_x:0"))!;
    expect(xDay0.scheduledAt).toBe("2026-12-08T16:00:00.000Z");
  });
});

describe("runStrategist weekly digest", () => {
  const THURSDAY = new Date("2026-12-10T10:00:00.000Z");
  const ideas = [
    makeIdea({ id: "a", slug: "a", title: "A", demandScore: 60, publishedAt: "2026-12-08T08:00:00.000Z" }),
    makeIdea({ id: "b", slug: "b", title: "B", demandScore: 95, publishedAt: "2026-12-07T08:00:00.000Z" }),
    makeIdea({ id: "c", slug: "c", title: "C", demandScore: 80, publishedAt: "2026-12-06T08:00:00.000Z" }),
    makeIdea({ id: "d", slug: "d", title: "D", demandScore: 70, publishedAt: "2026-12-05T08:00:00.000Z" }),
  ];

  it("enqueues one email digest of the top 3 drops on the configured weekday", async () => {
    const { deps, captured } = harness({
      now: THURSDAY,
      listPublishedIdeas: async () => ideas,
      listDropIdsWithDrip: async (ids) => new Set(ids),
    });
    const out = await runStrategist(deps);
    const digest = captured.find((c) => c.campaignType === "weekly_digest")!;
    expect(out.digestEnqueued).toBe(true);
    expect(digest.channel).toBe("email");
    expect(digest.format).toBe("digest");
    expect(digest.dedupeKey).toBe(digestDedupeKey("2026-W50"));
    expect(digest.payload.text).toContain("B");
    expect(digest.payload.text).toContain("C");
    expect(digest.payload.text).toContain("D");
    expect(digest.payload.text).not.toMatch(/\bA \(/);
    expect(digest.payload.utmUrl).toContain("utm_campaign=digest-2026-W50");
  });

  it("does nothing on other weekdays or when this week's digest already exists", async () => {
    const off = harness({ listPublishedIdeas: async () => ideas, listDropIdsWithDrip: async (ids) => new Set(ids) });
    await runStrategist(off.deps);
    expect(off.captured.some((c) => c.campaignType === "weekly_digest")).toBe(false);

    const dup = harness({
      now: THURSDAY,
      listPublishedIdeas: async () => ideas,
      listDropIdsWithDrip: async (ids) => new Set(ids),
      findExistingDedupeKeys: async () => new Set([digestDedupeKey("2026-W50")]),
    });
    await runStrategist(dup.deps);
    expect(dup.captured.some((c) => c.campaignType === "weekly_digest")).toBe(false);
  });

  it("respects a disabled email channel", async () => {
    const { deps, captured } = harness({
      now: THURSDAY,
      listPublishedIdeas: async () => ideas,
      listDropIdsWithDrip: async (ids) => new Set(ids),
      config: { ...DEFAULT_OUTREACH_CONFIG, enabledChannels: ["postiz_x"] },
    });
    await runStrategist(deps);
    expect(captured.some((c) => c.campaignType === "weekly_digest")).toBe(false);
  });
});

describe("scheduling helpers", () => {
  it("pickHookStyle explores uniformly 20% of the time and exploits learned weights otherwise", () => {
    const skewed = {
      ...DEFAULT_OUTREACH_WEIGHTS,
      hookStyleWeights: { pain_stat: 0, contrarian: 0, builder_prompt: 0, story: 1 },
    };
    // First rng() < 0.2 -> explore; second rng() chooses the uniform index.
    expect(pickHookStyle(skewed, sequence([0.1, 0.0]))).toBe(HOOK_STYLES[0]);
    expect(pickHookStyle(skewed, sequence([0.1, 0.99]))).toBe(HOOK_STYLES[3]);
    // >= 0.2 -> exploit: all mass on `story`.
    expect(pickHookStyle(skewed, sequence([0.5, 0.0]))).toBe("story");
    expect(pickHookStyle(skewed, sequence([0.9, 0.99]))).toBe("story");
  });

  it("pickSlot falls forward past quiet hours when no best hour is left today", () => {
    const taken: { channel: "bluesky"; scheduledAt: string }[] = [];
    const late = new Date("2026-12-08T22:30:00.000Z");
    const slot = pickSlot({
      channel: "bluesky",
      dayOffset: 0,
      now: late,
      config: DEFAULT_OUTREACH_CONFIG,
      weights: DEFAULT_OUTREACH_WEIGHTS,
      taken,
    });
    const at = new Date(slot);
    expect(at.getTime()).toBeGreaterThan(late.getTime());
    expect(isQuietHour(at.getUTCHours(), DEFAULT_OUTREACH_CONFIG.quietHoursUtc)).toBe(false);
    expect(taken).toHaveLength(1);
  });
});

function sequence(values: number[]): () => number {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}
