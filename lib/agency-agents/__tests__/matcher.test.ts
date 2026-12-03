import { describe, expect, it } from "vitest";
import type { IdeaDrop } from "@/types/idea-drop";
import { matchSquadForIdea } from "../matcher";

function makeIdea(overrides: Partial<IdeaDrop> = {}): IdeaDrop {
  return {
    id: "sourced-2026-12-03-001",
    slug: "webhook-replay-vault",
    title: "Webhook Replay Vault",
    category: "Developer Tools",
    demandScore: 82,
    tags: ["webhooks", "saas"],
    publishedAt: "2026-12-03T00:00:00.000Z",
    tier: "builder",
    problem: {
      summary: "Teams lose failed Stripe and GitHub webhooks when workers crash.",
      whoFeelsIt: "Indie SaaS founders running serverless queues",
    },
    evidence: [
      { platform: "github", quote: "Webhook lost during deploy", url: "https://github.com/ex/1", date: "2026-12-01" },
      { platform: "hackernews", quote: "Need dead-letter replay", url: "https://news.ycombinator.com/item?id=1", date: "2026-12-01" },
      { platform: "devto", quote: "Debugging webhook retries sucks", url: "https://dev.to/ex/1", date: "2026-12-01" },
    ],
    whyNow: "Serverless functions time out silently on burst webhook traffic.",
    buildBrief: {
      coreLoop: ["Ingest webhook", "Store payload", "Replay with backoff"],
      mvpScope: ["Signed webhook endpoint", "Dead-letter queue UI", "1-click replay"],
      explicitlyCut: ["Multi-region active-active", "Custom RBAC"],
      dataModel: [
        { name: "Endpoint", fields: "id, secret, target_url" },
        { name: "Delivery", fields: "id, endpoint_id, status, payload" },
      ],
    },
    matchedApis: [],
    launchStack: [
      { layer: "hosting", tool: "Vercel", freeTierNote: "Hobby free" },
      { layer: "database", tool: "Supabase", freeTierNote: "500MB free" },
    ],
    agentPrompts: {
      claudeCode: "Build Webhook Replay Vault",
      cursorWindsurf: "Build Webhook Replay Vault",
      v0Bolt: "Build Webhook Replay Vault",
    },
    difficulty: {
      soloWeekendProject: true,
      estimatedHours: 14,
      skillFloor: "intermediate",
    },
    status: "published",
    ...overrides,
  };
}

describe("matchSquadForIdea", () => {
  it("returns 4 to 5 unique specialists and always includes reality-checker and growth-hacker", () => {
    const squad = matchSquadForIdea(makeIdea());
    expect(squad.length).toBeGreaterThanOrEqual(4);
    expect(squad.length).toBeLessThanOrEqual(5);

    const ids = squad.map((s) => s.persona.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("reality-checker");
    expect(ids).toContain("growth-hacker");
    for (const member of squad) {
      expect(member.matchReason.length).toBeGreaterThan(10);
    }
  });

  it("includes payments-billing-engineer when launchStack has a payments layer", () => {
    const squad = matchSquadForIdea(
      makeIdea({
        launchStack: [
          { layer: "database", tool: "Supabase", freeTierNote: "500MB" },
          { layer: "payments", tool: "Razorpay", freeTierNote: "Standard fee" },
        ],
      }),
    );
    expect(squad.map((s) => s.persona.id)).toContain("payments-billing-engineer");
  });

  it("includes ai-engineer when problem or tags involve AI/LLM workflows", () => {
    const squad = matchSquadForIdea(
      makeIdea({
        title: "LLM Prompt Regression Diff",
        tags: ["ai", "llm"],
        problem: {
          summary: "Prompt edits silently break structured JSON outputs in production.",
          whoFeelsIt: "AI app builders",
        },
      }),
    );
    expect(squad.map((s) => s.persona.id)).toContain("ai-engineer");
  });

  it("includes api-tester when 2 or more external APIs are matched", () => {
    const squad = matchSquadForIdea(
      makeIdea({
        matchedApis: [
          { name: "GitHub", purpose: "Fetch issues", freeTierLimit: "5k/hr", sourceUrl: "https://api.github.com" },
          { name: "Resend", purpose: "Send alerts", freeTierLimit: "3k/mo", sourceUrl: "https://resend.com" },
        ],
      }),
    );
    expect(squad.map((s) => s.persona.id)).toContain("api-tester");
  });
});
