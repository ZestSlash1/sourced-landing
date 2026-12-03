import { afterEach, describe, expect, it, vi } from "vitest";
import type { IdeaDrop } from "@/types/idea-drop";
import { buildDeterministicPack, generateDistributionPack } from "./distribution-generator";

function sampleIdea(): IdeaDrop {
  return {
    id: "idea-1",
    slug: "stripe-quickbooks-sync",
    title: "Automated Stripe Payout to QuickBooks Reconciliation",
    category: "Fintech Ops",
    demandScore: 84,
    tags: ["stripe", "quickbooks", "fintech"],
    publishedAt: "2026-12-01T00:00:00Z",
    tier: "free",
    problem: {
      summary: "Founders spend hours matching batched Stripe payouts and fees to individual QuickBooks invoices.",
      whoFeelsIt: "Small SaaS founders and bookkeepers",
    },
    evidence: [
      { platform: "hackernews", quote: "Matching payouts is painful.", url: "https://news.ycombinator.com/1", date: "2026-11-20" },
      { platform: "appstore", quote: "QuickBooks mobile sync breaks.", url: "https://apps.apple.com/2", date: "2026-11-21" },
      { platform: "github", quote: "Webhook fee rounding mismatch.", url: "https://github.com/3", date: "2026-11-22" },
    ],
    whyNow: "Stripe fee structures changed.",
    buildBrief: {
      coreLoop: ["Ingest payouts", "Split fees", "Post journal entry"],
      mvpScope: ["Stripe webhook ingestion", "QuickBooks OAuth journal export"],
      explicitlyCut: ["Multi-entity consolidation"],
      dataModel: [],
    },
    matchedApis: [],
    launchStack: [],
    agentPrompts: { claudeCode: "", cursorWindsurf: "", v0Bolt: "" },
    difficulty: { soloWeekendProject: true, estimatedHours: 16, skillFloor: "intermediate" },
    status: "published",
  };
}

describe("distribution-generator", () => {
  const origOllama = process.env.OLLAMA_URL;

  afterEach(() => {
    vi.restoreAllMocks();
    if (origOllama === undefined) delete process.env.OLLAMA_URL;
    else process.env.OLLAMA_URL = origOllama;
  });

  it("builds deterministic packs respecting character limits and canonical URL", () => {
    const idea = sampleIdea();
    const pack = buildDeterministicPack(idea);
    const expectedUrl = "https://www.getsourced.dev/feed/stripe-quickbooks-sync";

    expect(pack.url).toBe(expectedUrl);
    expect(pack.blueskyPost.length).toBeLessThanOrEqual(295);
    expect(pack.blueskyPost).toContain(expectedUrl);
    expect(pack.xThread).toHaveLength(3);
    for (const tweet of pack.xThread) {
      expect(tweet.length).toBeLessThanOrEqual(275);
    }
    expect(pack.xThread[2]).toContain(expectedUrl);
    expect(pack.newsletterBlurb).toContain(expectedUrl);
  });

  it("falls back safely when Ollama errors or omits the required URL", async () => {
    process.env.OLLAMA_URL = "http://localhost:11434";
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("timeout"));

    const pack = await generateDistributionPack(sampleIdea());
    expect(pack.blueskyPost).toContain("https://www.getsourced.dev/feed/stripe-quickbooks-sync");
    expect(pack.xThread).toHaveLength(3);
  });
});
