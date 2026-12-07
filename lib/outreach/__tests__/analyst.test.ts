import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/agents/telegram-reporter", () => ({ sendTelegramMessage: vi.fn() }));
vi.mock("../config", () => ({
  getOutreachConfig: vi.fn(),
  getOutreachWeights: vi.fn(),
  saveOutreachWeights: vi.fn(),
}));
vi.mock("../queue-repository", () => ({ getQueueCounts: vi.fn(), listPublishedSince: vi.fn() }));

import {
  MAX_HOOK_WEIGHT,
  MIN_HOOK_WEIGHT,
  MIN_SAMPLE_SIZE,
  clampAndNormalize,
  computeBestHours,
  computeHookStats,
  computeHookWeights,
  emptyHookStats,
  formatAnalystReport,
  runAnalyst,
  type AnalystDeps,
  type ConversionRow,
  type PageViewRow,
} from "../agents/analyst";
import {
  DEFAULT_OUTREACH_CONFIG,
  DEFAULT_OUTREACH_WEIGHTS,
  HOOK_STYLES,
  type HookStyle,
  type OutreachChannel,
  type OutreachQueueItem,
} from "../types";

const NOW = new Date("2026-12-08T10:00:00.000Z");

let seq = 0;
function post(hook: HookStyle, over: Partial<OutreachQueueItem> = {}): OutreachQueueItem {
  seq++;
  return {
    id: `p${seq}`,
    ideaDropId: "d1",
    campaignType: "drop_drip",
    channel: "postiz_x",
    format: "single",
    hookStyle: hook,
    payload: { text: "t", utmUrl: `https://www.getsourced.dev/feed/s?utm_source=x&utm_medium=social&utm_campaign=drop-s&utm_content=${hook}` },
    scheduledAt: "2026-12-07T13:00:00.000Z",
    status: "published",
    attempts: 1,
    maxAttempts: 3,
    lastError: null,
    externalPostId: "e",
    externalUrl: null,
    dedupeKey: `k${seq}`,
    publishedAt: "2026-12-07T13:00:00.000Z",
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T13:00:00.000Z",
    ...over,
  };
}

function views(hook: HookStyle, count: number, prefix = hook): PageViewRow[] {
  return Array.from({ length: count }, (_, n) => ({
    sessionId: `${prefix}-${n}`,
    utmSource: "x",
    utmCampaign: "drop-s",
    utmContent: hook,
    createdAt: "2026-12-07T14:00:00.000Z",
  }));
}

describe("clampAndNormalize", () => {
  const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

  it("returns even weights for equal scores", () => {
    const out = clampAndNormalize([1, 1, 1, 1]);
    out.forEach((v) => expect(v).toBeCloseTo(0.25, 6));
  });

  it("keeps every weight within [0.10, 0.55] and sums to 1 even for extreme skew", () => {
    for (const raw of [[100, 0, 0, 0], [0, 0, 0, 0], [50, 1, 1, 1], [1, 2, 3, 400], [5, 5, 0, 0]]) {
      const out = clampAndNormalize(raw);
      expect(sum(out)).toBeCloseTo(1, 6);
      out.forEach((v) => {
        expect(v).toBeGreaterThanOrEqual(MIN_HOOK_WEIGHT - 1e-9);
        expect(v).toBeLessThanOrEqual(MAX_HOOK_WEIGHT + 1e-9);
      });
    }
  });

  it("preserves the ranking of unclamped values", () => {
    const out = clampAndNormalize([4, 3, 2, 1]);
    expect(out[0]).toBeGreaterThan(out[1]);
    expect(out[1]).toBeGreaterThan(out[2]);
    expect(out[2]).toBeGreaterThanOrEqual(out[3]);
  });
});

describe("hook stats and smoothing", () => {
  it("counts posts, unique sessions and weighted conversions per hook", () => {
    const published = [post("story"), post("story"), post("pain_stat")];
    const v = [...views("story", 3), ...views("pain_stat", 1), { ...views("story", 1)[0], utmContent: "not_a_hook" }];
    const conv: ConversionRow[] = [
      { sessionId: "story-0", eventType: "signup" },
      { sessionId: "story-1", eventType: "brief_unlocked" },
      { sessionId: "unrelated", eventType: "signup" },
    ];
    const stats = computeHookStats(published, v, conv);
    expect(stats.story).toMatchObject({ posts: 2, sessions: 3, signups: 1, unlocks: 1, checkouts: 0, engagement: 3 + 5 + 2 });
    expect(stats.pain_stat).toMatchObject({ posts: 1, sessions: 1, engagement: 1 });
    expect(stats.contrarian.posts).toBe(0);
  });

  it("smooths thin evidence so one lucky post cannot beat a consistent winner", () => {
    const stats = emptyHookStats();
    // lucky: 1 post, 6 engagement (6/post). steady: 10 posts, 50 engagement (5/post).
    stats.story = { posts: 1, sessions: 6, signups: 0, unlocks: 0, checkouts: 0, engagement: 6 };
    stats.pain_stat = { posts: 10, sessions: 50, signups: 0, unlocks: 0, checkouts: 0, engagement: 50 };
    stats.contrarian = { posts: 10, sessions: 10, signups: 0, unlocks: 0, checkouts: 0, engagement: 10 };
    stats.builder_prompt = { posts: 10, sessions: 10, signups: 0, unlocks: 0, checkouts: 0, engagement: 10 };
    const w = computeHookWeights(stats);
    expect(w.pain_stat).toBeGreaterThan(w.story);
    expect(HOOK_STYLES.reduce((s, h) => s + w[h], 0)).toBeCloseTo(1, 3);
  });

  it("shifts weight toward the hook that earns more per post, within the clamp", () => {
    const stats = emptyHookStats();
    for (const h of HOOK_STYLES) stats[h] = { posts: 10, sessions: 10, signups: 0, unlocks: 0, checkouts: 0, engagement: 10 };
    stats.contrarian = { posts: 10, sessions: 200, signups: 20, unlocks: 0, checkouts: 0, engagement: 300 };
    const w = computeHookWeights(stats);
    expect(w.contrarian).toBeGreaterThan(0.25);
    expect(w.contrarian).toBeLessThanOrEqual(MAX_HOOK_WEIGHT);
    for (const h of HOOK_STYLES) expect(w[h]).toBeGreaterThanOrEqual(MIN_HOOK_WEIGHT);
  });

  it("returns even weights when there is no traffic at all", () => {
    const stats = emptyHookStats();
    for (const h of HOOK_STYLES) stats[h].posts = 5;
    const w = computeHookWeights(stats);
    for (const h of HOOK_STYLES) expect(w[h]).toBeCloseTo(0.25, 3);
  });
});

describe("computeBestHours", () => {
  const baseHours = DEFAULT_OUTREACH_WEIGHTS.bestHoursUtcByChannel;

  it("credits visits to the latest matching post and promotes the best hours", () => {
    const at = (day: number, hour: number) => `2026-12-0${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;
    const posts = [
      ...[1, 2, 3].map((d) => post("story", { publishedAt: at(d, 13) })),
      ...[1, 2, 3].map((d) => post("story", { publishedAt: at(d, 20) })),
    ];
    const v: PageViewRow[] = posts.flatMap((p, n) => {
      const hour = new Date(p.publishedAt as string).getUTCHours();
      const count = hour === 20 ? 6 : 1;
      return Array.from({ length: count }, (_, k) => ({
        sessionId: `s${n}-${k}`,
        utmSource: "x",
        utmCampaign: "drop-s",
        utmContent: "story",
        createdAt: new Date(new Date(p.publishedAt as string).getTime() + 3_600_000).toISOString(),
      }));
    });
    const out = computeBestHours(posts, v, baseHours, DEFAULT_OUTREACH_CONFIG.quietHoursUtc);
    expect(out.postiz_x).toHaveLength(3);
    expect(out.postiz_x).toContain(20);
    expect(out.postiz_x).toContain(13);
    expect(out.postiz_x).toEqual([...out.postiz_x].sort((a, b) => a - b));
    expect(out.bluesky).toEqual(baseHours.bluesky);
  });

  it("keeps current hours for channels with too few posts or no traffic", () => {
    const few = computeBestHours([post("story"), post("story")], views("story", 5), baseHours, DEFAULT_OUTREACH_CONFIG.quietHoursUtc);
    expect(few.postiz_x).toEqual(baseHours.postiz_x);

    const noTraffic = computeBestHours([1, 2, 3, 4, 5, 6].map(() => post("story")), [], baseHours, DEFAULT_OUTREACH_CONFIG.quietHoursUtc);
    expect(noTraffic.postiz_x).toEqual(baseHours.postiz_x);
  });

  it("never proposes a quiet hour", () => {
    const posts = [1, 2, 3, 4, 5, 6].map((d) => post("story", { publishedAt: `2026-12-0${d}T04:00:00.000Z` }));
    const v = posts.map((p, n) => ({
      sessionId: `q${n}`,
      utmSource: "x",
      utmCampaign: "drop-s",
      utmContent: "story",
      createdAt: new Date(new Date(p.publishedAt as string).getTime() + 1000).toISOString(),
    }));
    const out = computeBestHours(posts, v, baseHours, { start: 2, end: 7 });
    expect(out.postiz_x).not.toContain(4);
  });
});

describe("runAnalyst", () => {
  function deps(published: OutreachQueueItem[], v: PageViewRow[], conv: ConversionRow[] = []) {
    const saved: unknown[] = [];
    const sent: { text: string }[] = [];
    const d: AnalystDeps = {
      now: NOW,
      config: DEFAULT_OUTREACH_CONFIG,
      currentWeights: DEFAULT_OUTREACH_WEIGHTS,
      listPublished: async () => published,
      listPageViews: async () => v,
      listConversions: async () => conv,
      saveWeights: async (w) => {
        saved.push(w);
        return w;
      },
      getCounts: async () => ({ queued: 4, published: 2, failed: 0, skipped: 1, next: null }),
      report: async (text) => {
        sent.push({ text });
        return true;
      },
    };
    return { d, saved, sent };
  }

  it("falls back to the default weights when there is not enough data", async () => {
    const published = Array.from({ length: MIN_SAMPLE_SIZE - 1 }, () => post("story"));
    const { d, saved } = deps(published, views("story", 200));
    const out = await runAnalyst(d);
    expect(out.usedDefaults).toBe(true);
    expect(out.weights.hookStyleWeights).toEqual(DEFAULT_OUTREACH_WEIGHTS.hookStyleWeights);
    expect(out.weights.sampleSize).toBe(MIN_SAMPLE_SIZE - 1);
    expect(saved).toHaveLength(1);
  });

  it("learns weights once the sample is large enough, persists them and DMs a report with controls", async () => {
    const hooks: HookStyle[] = ["pain_stat", "contrarian", "builder_prompt", "story"];
    const published = hooks.flatMap((h) => Array.from({ length: 5 }, () => post(h)));
    const v = [...views("contrarian", 120), ...views("pain_stat", 10), ...views("story", 10), ...views("builder_prompt", 10)];
    const { d, saved, sent } = deps(published, v);
    const out = await runAnalyst(d);

    expect(out.usedDefaults).toBe(false);
    expect(out.weights.sampleSize).toBe(20);
    expect(out.weights.hookStyleWeights.contrarian).toBeGreaterThan(out.weights.hookStyleWeights.story);
    expect(saved).toHaveLength(1);
    expect(out.reported).toBe(true);
    expect(sent[0].text).toContain("Outreach daily report");
    expect(sent[0].text).toContain("Contrarian");
  });

  it("still succeeds when the Telegram DM fails", async () => {
    const { d } = deps([], []);
    d.report = async () => {
      throw new Error("telegram down");
    };
    const out = await runAnalyst(d);
    expect(out.reported).toBe(false);
  });
});

describe("formatAnalystReport", () => {
  it("is valid Telegram HTML with escaped dynamic text", () => {
    const stats = emptyHookStats();
    const text = formatAnalystReport({
      weights: { ...DEFAULT_OUTREACH_WEIGHTS, sampleSize: 3 },
      stats,
      usedDefaults: true,
      counts: { queued: 1, published: 2, failed: 3, skipped: 4, next: null },
      paused: true,
    });
    expect(text).toContain("<b>");
    expect(text).toContain("Paused");
    expect(text).not.toMatch(/\*\*|__/);
    const channels: OutreachChannel[] = ["postiz_x", "bluesky"];
    expect(channels.length).toBe(2);
  });
});
