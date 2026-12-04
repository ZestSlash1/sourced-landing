import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { shouldNotifyStageUpdate } from "./orchestrator";

describe("shouldNotifyStageUpdate", () => {
  it("suppresses routine background stage updates for all agents", () => {
    expect(shouldNotifyStageUpdate("scout", { lastInserted: 12 })).toBe(false);
    expect(shouldNotifyStageUpdate("triage", { complaintsFound: 24, embedded: 24 })).toBe(false);
    expect(shouldNotifyStageUpdate("arbiter", { approvedAdded: 1, rejectedAdded: 5 })).toBe(false);
    expect(shouldNotifyStageUpdate("architect", { drafted: 1 })).toBe(false);
    expect(shouldNotifyStageUpdate("distributor", { generated: 1 })).toBe(false);
    expect(shouldNotifyStageUpdate("guardian", { healedJobs: 1 })).toBe(false);
    expect(shouldNotifyStageUpdate("seo", { pingedCount: 0 })).toBe(false);
  });

  it("notifies when seo pings a new batch of URLs or when any agent is triggered manually", () => {
    expect(shouldNotifyStageUpdate("seo", { pingedCount: 2 })).toBe(true);
    expect(shouldNotifyStageUpdate("scout", { lastInserted: 0 }, true)).toBe(true);
    expect(shouldNotifyStageUpdate("triage", { complaintsFound: 4, embedded: 4 }, true)).toBe(true);
    expect(shouldNotifyStageUpdate("arbiter", { approvedAdded: 0, rejectedAdded: 0 }, true)).toBe(true);
  });
});
