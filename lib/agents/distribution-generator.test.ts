import { afterEach, describe, expect, it, vi } from "vitest";
import type { IdeaDrop } from "@/types/idea-drop";
import { buildDeterministicPack, buildUtmUrl, generateDistributionPack } from "./distribution-generator";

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

  it("builds deterministic packs respecting character limits and channel UTM URLs", () => {
    const idea = sampleIdea();
    const pack = buildDeterministicPack(idea);
    const expectedUrl = "https://www.getsourced.dev/feed/stripe-quickbooks-sync";
    const expectedBluesky = buildUtmUrl("stripe-quickbooks-sync", "bluesky", "social");
    const expectedX = buildUtmUrl("stripe-quickbooks-sync", "x", "social");
    const expectedNewsletter = buildUtmUrl("stripe-quickbooks-sync", "newsletter", "email");

    expect(pack.url).toBe(expectedUrl);
    expect(pack.blueskyPost.length).toBeLessThanOrEqual(295);
    expect(pack.blueskyPost).toContain(expectedBluesky);
    expect(pack.shortHook).toContain(expectedX);
    expect(pack.xThread).toHaveLength(3);
    for (const tweet of pack.xThread) {
      expect(tweet.length).toBeLessThanOrEqual(275);
    }
    expect(pack.xThread[2]).toContain(expectedX);
    expect(pack.newsletterBlurb).toContain(expectedNewsletter);
  });

  it("instructs Ollama to use channel UTM URLs and stamps bare URLs if returned", async () => {
    process.env.OLLAMA_URL = "http://localhost:11434";
    const expectedBluesky = buildUtmUrl("stripe-quickbooks-sync", "bluesky", "social");
    const expectedX = buildUtmUrl("stripe-quickbooks-sync", "x", "social");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          response: JSON.stringify({
            short_hook: "Reconcile Stripe payouts fast: https://www.getsourced.dev/feed/stripe-quickbooks-sync",
            bluesky_post: `Stripe payouts to QuickBooks without tears. Brief: ${expectedBluesky}`,
            x_thread: [
              "1/3 Founders hate matching batched Stripe payouts.",
              "2/3 Weekend MVP: webhook + QuickBooks OAuth sync.",
              `3/3 Grab the brief + prompts: ${expectedX}`,
            ],
          }),
        }),
        { status: 200 },
      ),
    );

    const pack = await generateDistributionPack(sampleIdea());
    const promptBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)).prompt as string;
    expect(promptBody).toContain(expectedBluesky);
    expect(promptBody).toContain(expectedX);
    expect(pack.shortHook).toContain(expectedX);
    expect(pack.blueskyPost).toContain(expectedBluesky);
    expect(pack.xThread[2]).toContain(expectedX);
  });

  it("falls back safely when Ollama errors or omits the required URL", async () => {
    process.env.OLLAMA_URL = "http://localhost:11434";
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("timeout"));

    const pack = await generateDistributionPack(sampleIdea());
    expect(pack.blueskyPost).toContain("https://www.getsourced.dev/feed/stripe-quickbooks-sync");
    expect(pack.xThread).toHaveLength(3);
  });
});
