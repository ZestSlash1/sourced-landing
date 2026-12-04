import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IdeaDrop } from "@/types/idea-drop";
import type { AgentConfigState, DistributionPack } from "./types";

vi.mock("server-only", () => ({}));

const listPublishedIdeasMock = vi.fn();
const getAgentConfigMock = vi.fn();
const getDistributionPacksMock = vi.fn();
const upsertDistributionPackMock = vi.fn();
const reportNewLaunchPackMock = vi.fn();
const publishLaunchPackMock = vi.fn();
const eventsQueryMock = vi.fn();
const eventsUpsertMock = vi.fn();

vi.mock("@/lib/idea-drops/repository", () => ({
  listPublishedIdeas: () => listPublishedIdeasMock(),
}));

vi.mock("./state-store", () => ({
  getAgentConfig: () => getAgentConfigMock(),
  getAgentRuntime: vi.fn(),
  getDistributionPacks: () => getDistributionPacksMock(),
  getTeamSnapshot: vi.fn(),
  updateAgentRuntime: vi.fn(),
  upsertDistributionPack: (pack: DistributionPack) => upsertDistributionPackMock(pack),
}));

vi.mock("./telegram-reporter", () => ({
  formatPulseMessage: vi.fn(),
  reportNewDraftReady: vi.fn(),
  reportNewLaunchPack: (pack: DistributionPack, quiet: boolean, summary?: unknown) =>
    reportNewLaunchPackMock(pack, quiet, summary),
  sendTelegramMessage: vi.fn(),
}));

vi.mock("./publishers", () => ({
  PUBLISH_CHANNELS: ["bluesky", "devto", "postiz"],
  publishLaunchPack: (args: unknown) => publishLaunchPackMock(args),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            limit: () => eventsQueryMock(),
          }),
          limit: () => eventsQueryMock(),
        }),
      }),
      upsert: (rows: unknown, opts: unknown) => eventsUpsertMock(rows, opts),
    }),
  }),
}));

import { runDistributor } from "./crew-runners";

function sampleIdea(id = "idea-1", slug = "stripe-quickbooks-sync"): IdeaDrop {
  return {
    id,
    slug,
    title: "Automated Stripe Payout to QuickBooks Reconciliation",
    category: "Fintech Ops",
    demandScore: 84,
    tags: ["stripe", "quickbooks"],
    publishedAt: "2026-12-01T00:00:00Z",
    tier: "free",
    problem: {
      summary: "Founders spend hours matching batched Stripe payouts.",
      whoFeelsIt: "SaaS founders",
    },
    evidence: [
      { platform: "hackernews", quote: "Painful.", url: "https://news.ycombinator.com/1", date: "2026-11-20" },
      { platform: "github", quote: "Broken.", url: "https://github.com/2", date: "2026-11-21" },
      { platform: "devto", quote: "Slow.", url: "https://dev.to/3", date: "2026-11-22" },
    ],
    whyNow: "API updates.",
    buildBrief: {
      coreLoop: ["Ingest", "Match", "Export"],
      mvpScope: ["Stripe webhook", "QuickBooks sync"],
      explicitlyCut: ["Multi-currency"],
      dataModel: [],
    },
    matchedApis: [],
    launchStack: [],
    agentPrompts: { claudeCode: "Build it.", cursorWindsurf: "Build it.", v0Bolt: "Build it." },
    difficulty: { soloWeekendProject: true, estimatedHours: 12, skillFloor: "intermediate" },
    status: "published",
  };
}

describe("runDistributor idempotent auto-publishing", () => {
  beforeEach(() => {
    listPublishedIdeasMock.mockReset();
    getAgentConfigMock.mockReset();
    getDistributionPacksMock.mockReset();
    upsertDistributionPackMock.mockReset();
    reportNewLaunchPackMock.mockReset();
    publishLaunchPackMock.mockReset();
    eventsQueryMock.mockReset();
    eventsUpsertMock.mockReset();

    getAgentConfigMock.mockResolvedValue({ quietAlerts: false } as AgentConfigState);
    upsertDistributionPackMock.mockResolvedValue(undefined);
    reportNewLaunchPackMock.mockResolvedValue(true);
    eventsUpsertMock.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("generates pack, calls publishLaunchPack for unposted channels, and persists distribution_published event", async () => {
    const idea = sampleIdea();
    listPublishedIdeasMock.mockResolvedValue([idea]);
    getDistributionPacksMock.mockResolvedValue([]);
    eventsQueryMock.mockResolvedValue({ data: [], error: null });
    publishLaunchPackMock.mockResolvedValue({
      results: [
        { channel: "bluesky", status: "published", externalUrl: "https://bsky.app/post/1" },
        { channel: "devto", status: "published", externalUrl: "https://dev.to/article/1" },
        { channel: "postiz", status: "skipped", reason: "missing_credentials" },
      ],
      newlyPublishedChannels: ["bluesky", "devto"],
      pendingManualChannels: ["postiz"],
    });

    const out = await runDistributor();

    expect(upsertDistributionPackMock).toHaveBeenCalledTimes(1);
    expect(publishLaunchPackMock).toHaveBeenCalledWith(
      expect.objectContaining({
        idea,
        alreadyPublishedChannels: new Set(),
      }),
    );
    expect(eventsUpsertMock).toHaveBeenCalledTimes(1);
    const [row, opts] = eventsUpsertMock.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(opts).toEqual({ onConflict: "id" });
    expect(row.session_id).toBe("system:agent-crew");
    expect(row.event_type).toBe("distribution_published");
    expect(row.metadata).toMatchObject({
      slug: "stripe-quickbooks-sync",
      channels: ["bluesky", "devto"],
      externalUrls: {
        bluesky: "https://bsky.app/post/1",
        devto: "https://dev.to/article/1",
      },
    });
    expect(out.metrics).toMatchObject({
      generated: 1,
      autoPublished: 2,
      manualFallback: 1,
    });
    expect(out.summary).toContain("2");
  });

  it("skips already-published channels and does not double-post when all channels are done", async () => {
    const idea = sampleIdea();
    listPublishedIdeasMock.mockResolvedValue([idea]);
    getDistributionPacksMock.mockResolvedValue([
      {
        ideaId: "idea-1",
        slug: "stripe-quickbooks-sync",
        title: idea.title,
        url: "https://www.getsourced.dev/feed/stripe-quickbooks-sync",
        shortHook: "Hook",
        blueskyPost: "Bsky",
        xThread: ["1", "2", "3"],
        newsletterBlurb: "NL",
        generatedAt: "2026-12-01T00:00:00Z",
      },
    ]);
    eventsQueryMock.mockResolvedValue({
      data: [
        {
          metadata: {
            slug: "stripe-quickbooks-sync",
            channels: ["bluesky", "devto", "postiz"],
            externalUrls: { bluesky: "https://bsky.app/post/1" },
          },
        },
      ],
      error: null,
    });

    const out = await runDistributor();

    expect(publishLaunchPackMock).not.toHaveBeenCalled();
    expect(eventsUpsertMock).not.toHaveBeenCalled();
    expect(out.metrics).toMatchObject({
      generated: 0,
      autoPublished: 0,
      manualFallback: 0,
    });
  });
});
