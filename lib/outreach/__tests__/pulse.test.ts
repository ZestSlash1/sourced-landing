import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock("../queue-repository", () => ({
  enqueueOutreach: vi.fn(),
  findExistingDedupeKeys: vi.fn(),
  listQueuedSlots: vi.fn(),
}));
vi.mock("../config", () => ({ getOutreachConfig: vi.fn(), getOutreachWeights: vi.fn() }));

import {
  PULSE_MIN_COMPLAINTS,
  pulseDedupeKey,
  rankPulseThemes,
  runPulse,
  type PulseDeps,
  type PulseSignal,
} from "../agents/pulse";
import { DEFAULT_OUTREACH_CONFIG, DEFAULT_OUTREACH_WEIGHTS, type NewOutreachItem, type OutreachQueueItem } from "../types";

const NOW = new Date("2026-12-08T10:00:00.000Z");

function signal(n: number, over: Partial<PulseSignal> = {}): PulseSignal {
  return {
    id: `s${n}`,
    source: "reddit",
    title: `complaint ${n}`,
    problemStatement: "CI pipelines fail silently",
    domain: "devtools",
    ...over,
  };
}

function run(signals: PulseSignal[], overrides: Partial<PulseDeps> = {}) {
  const captured: NewOutreachItem[] = [];
  const deps: PulseDeps = {
    now: NOW,
    rng: () => 0.5,
    config: DEFAULT_OUTREACH_CONFIG,
    weights: DEFAULT_OUTREACH_WEIGHTS,
    listSignals: async () => signals,
    listQueuedSlots: async () => [],
    findExistingDedupeKeys: async () => new Set<string>(),
    enqueue: async (items) => {
      captured.push(...items);
      return items.map((i, n) => ({ ...i, id: `q${n}` }) as unknown as OutreachQueueItem);
    },
    ...overrides,
  };
  return { promise: runPulse(deps), captured };
}

describe("rankPulseThemes", () => {
  it("groups by domain, ranks by volume and uses the most repeated problem statement", () => {
    const signals = [
      ...[1, 2, 3, 4].map((n) => signal(n, { problemStatement: n === 4 ? "Slow builds" : "CI pipelines fail silently" })),
      ...[5, 6, 7].map((n) => signal(n, { domain: "finance", source: "hackernews", problemStatement: "Invoices are chased by hand" })),
      signal(8, { domain: "other" }),
    ];
    const themes = rankPulseThemes(signals);
    expect(themes.map((t) => t.complaintCount)).toEqual([4, 3]);
    expect(themes[0].theme).toBe("CI pipelines fail silently");
    expect(themes[1].sources).toEqual(["hackernews"]);
    expect(themes[0].examples).toHaveLength(2);
  });

  it("drops themes under the complaint threshold and falls back to source when domain is empty", () => {
    expect(rankPulseThemes([signal(1), signal(2)])).toHaveLength(0);
    const noDomain = [1, 2, 3].map((n) => signal(n, { domain: null, problemStatement: null }));
    const themes = rankPulseThemes(noDomain);
    expect(themes).toHaveLength(1);
    expect(themes[0].theme).toBe("recurring reddit problems");
    expect(PULSE_MIN_COMPLAINTS).toBe(3);
  });
});

describe("runPulse", () => {
  const strong = [1, 2, 3, 4, 5].map((n) => signal(n));

  it("enqueues one pulse post per social channel with a date-keyed dedupe key and pulse UTMs", async () => {
    const { promise, captured } = run(strong);
    const out = await promise;
    expect(out.itemsEnqueued).toBe(3);
    expect(captured.map((c) => c.dedupeKey).sort()).toEqual(
      ["postiz_x", "bluesky", "postiz_linkedin"].map((c) => `pain_pulse:2026-12-08:${c}`).sort(),
    );
    for (const item of captured) {
      expect(item.campaignType).toBe("pain_pulse");
      expect(item.format).toBe("single");
      expect(item.ideaDropId).toBeNull();
      expect(item.payload.utmUrl).toContain("/feed?");
      expect(item.payload.utmUrl).toContain("utm_campaign=pulse-2026-12-08");
      expect(item.payload.utmUrl).toContain(`utm_content=${item.hookStyle}`);
      expect(item.payload.text).toContain("5");
    }
    expect(new Set(captured.map((c) => c.hookStyle)).size).toBe(1);
  });

  it("suffixes keys for the second post of the day and honors pulsePostsPerDay", async () => {
    const two = [
      ...strong,
      ...[10, 11, 12].map((n) => signal(n, { domain: "finance", problemStatement: "Invoices are chased by hand" })),
    ];
    const { promise, captured } = run(two, { config: { ...DEFAULT_OUTREACH_CONFIG, pulsePostsPerDay: 2 } });
    await promise;
    expect(captured).toHaveLength(6);
    expect(captured.some((c) => c.dedupeKey === pulseDedupeKey("2026-12-08", "postiz_x", 2))).toBe(true);
    expect(pulseDedupeKey("2026-12-08", "postiz_x", 1)).toBe("pain_pulse:2026-12-08:postiz_x");
  });

  it("only targets enabled social channels", async () => {
    const { promise, captured } = run(strong, {
      config: { ...DEFAULT_OUTREACH_CONFIG, enabledChannels: ["bluesky", "email", "devto"] },
    });
    await promise;
    expect(captured.map((c) => c.channel)).toEqual(["bluesky"]);
  });

  it("is idempotent: skips channels already planned today", async () => {
    const { promise, captured } = run(strong, {
      findExistingDedupeKeys: async () => new Set(["pain_pulse:2026-12-08:postiz_x", "pain_pulse:2026-12-08:bluesky"]),
    });
    await promise;
    expect(captured.map((c) => c.channel)).toEqual(["postiz_linkedin"]);
  });

  it("does nothing when no theme is strong enough or pulse is disabled", async () => {
    const weak = run([signal(1), signal(2)]);
    expect((await weak.promise).summary).toBe("No theme reached the complaint threshold");
    expect(weak.captured).toHaveLength(0);

    const off = run(strong, { config: { ...DEFAULT_OUTREACH_CONFIG, pulsePostsPerDay: 0 } });
    expect((await off.promise).itemsEnqueued).toBe(0);
  });

  it("queries only the last 48 hours of signals", async () => {
    const listSignals = vi.fn(async () => strong);
    await run(strong, { listSignals }).promise;
    expect(listSignals).toHaveBeenCalledWith("2026-12-06T10:00:00.000Z");
  });
});
