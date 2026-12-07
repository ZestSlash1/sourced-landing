import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: () => ({}) }));
vi.mock("@/lib/agents/state-store", () => ({
  deterministicId: (k: string) => k,
  readEventJson: vi.fn(),
  writeEventJson: vi.fn(),
}));

import { normalizeOutreachConfig, normalizeOutreachRuntime, normalizeOutreachWeights } from "../config";
import { DEFAULT_OUTREACH_CONFIG, DEFAULT_OUTREACH_WEIGHTS, HOOK_STYLES } from "../types";

describe("normalizeOutreachConfig", () => {
  it("returns the spec defaults for missing / malformed storage", () => {
    expect(normalizeOutreachConfig(null)).toEqual(DEFAULT_OUTREACH_CONFIG);
    expect(normalizeOutreachConfig("garbage")).toEqual(DEFAULT_OUTREACH_CONFIG);
    expect(normalizeOutreachConfig({})).toEqual(DEFAULT_OUTREACH_CONFIG);
  });

  it("keeps valid overrides, clamps out-of-range numbers, and drops unknown channels", () => {
    const cfg = normalizeOutreachConfig({
      paused: true,
      quietHoursUtc: { start: 30, end: -4 },
      dailyCapsByChannel: { bluesky: 99, postiz_x: -3, devto: "x" },
      enabledChannels: ["bluesky", "reddit", "bluesky", "email"],
      pulsePostsPerDay: 10,
      digestWeekdayUtc: 9,
    });
    expect(cfg.paused).toBe(true);
    expect(cfg.quietHoursUtc).toEqual({ start: 23, end: 0 });
    expect(cfg.dailyCapsByChannel.bluesky).toBe(50);
    expect(cfg.dailyCapsByChannel.postiz_x).toBe(0);
    expect(cfg.dailyCapsByChannel.devto).toBe(DEFAULT_OUTREACH_CONFIG.dailyCapsByChannel.devto);
    expect(cfg.enabledChannels).toEqual(["bluesky", "email"]);
    expect(cfg.pulsePostsPerDay).toBe(3);
    expect(cfg.digestWeekdayUtc).toBe(6);
  });

  it("an explicitly empty enabledChannels list stays empty (operator switched everything off)", () => {
    expect(normalizeOutreachConfig({ enabledChannels: [] }).enabledChannels).toEqual([]);
  });
});

describe("normalizeOutreachWeights", () => {
  it("defaults to uniform weights summing to 1", () => {
    const w = normalizeOutreachWeights(undefined);
    expect(w).toEqual(DEFAULT_OUTREACH_WEIGHTS);
  });

  it("renormalizes stored hook weights to sum to 1 and repairs invalid hours", () => {
    const w = normalizeOutreachWeights({
      hookStyleWeights: { pain_stat: 2, contrarian: 1, builder_prompt: 1, story: 0 },
      bestHoursUtcByChannel: { bluesky: [25, 9, 9, "x"], devto: [] },
      sampleSize: 42,
      updatedAt: "2026-12-08T00:00:00.000Z",
    });
    const sum = HOOK_STYLES.reduce((acc, s) => acc + w.hookStyleWeights[s], 0);
    expect(sum).toBeCloseTo(1, 10);
    expect(w.hookStyleWeights.pain_stat).toBeGreaterThan(w.hookStyleWeights.contrarian);
    expect(w.bestHoursUtcByChannel.bluesky).toEqual([9]);
    expect(w.bestHoursUtcByChannel.devto).toEqual(DEFAULT_OUTREACH_WEIGHTS.bestHoursUtcByChannel.devto);
    expect(w.sampleSize).toBe(42);
  });
});

describe("normalizeOutreachRuntime", () => {
  it("keeps only string timestamps and tolerates garbage", () => {
    const rt = normalizeOutreachRuntime({
      workerHost: "falcon",
      lastRunAt: { outreach_strategist: "2026-12-08T10:00:00.000Z", outreach_pulse: 5 },
      runNowRequests: { outreach_analyst: "2026-12-08T10:01:00.000Z" },
    });
    expect(rt.workerHost).toBe("falcon");
    expect(rt.lastRunAt).toEqual({ outreach_strategist: "2026-12-08T10:00:00.000Z" });
    expect(rt.runNowRequests.outreach_analyst).toBe("2026-12-08T10:01:00.000Z");
    expect(normalizeOutreachRuntime(null).lastRunAt).toEqual({});
  });
});
