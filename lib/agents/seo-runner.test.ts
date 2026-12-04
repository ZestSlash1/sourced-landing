import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const listPublishedIdeasMock = vi.fn();
const submitUrlsToIndexNowMock = vi.fn();
const eventsSelectEqMock = vi.fn();
const eventsUpsertMock = vi.fn();

vi.mock("@/lib/idea-drops/repository", () => ({
  listPublishedIdeas: () => listPublishedIdeasMock(),
}));

vi.mock("@/lib/seo/indexnow", () => ({
  submitUrlsToIndexNow: (urls: string[]) => submitUrlsToIndexNowMock(urls),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_col: string, val: string) => ({
          limit: () => eventsSelectEqMock(val),
        }),
      }),
      upsert: (rows: unknown, opts: unknown) => eventsUpsertMock(rows, opts),
    }),
  }),
}));

import { executeCrewAgent, runSeoAgent } from "./crew-runners";
import { AGENT_IDS, AGENT_ROSTER, createDefaultConfig, createDefaultRuntime } from "./types";

describe("seo autonomous worker", () => {
  beforeEach(() => {
    listPublishedIdeasMock.mockReset();
    submitUrlsToIndexNowMock.mockReset();
    eventsSelectEqMock.mockReset();
    eventsUpsertMock.mockReset();
    eventsUpsertMock.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("registers seo as the 7th agent with a 6-hour default interval", () => {
    expect(AGENT_IDS).toContain("seo");
    expect(AGENT_IDS).toHaveLength(7);

    const seoMeta = AGENT_ROSTER.find((a) => a.id === "seo");
    expect(seoMeta).toBeDefined();
    expect(seoMeta?.role).toBe("SEO & GEO Maintainer");
    expect(seoMeta?.defaultIntervalSec).toBe(21_600);

    const cfg = createDefaultConfig();
    expect(cfg.agents.seo).toEqual({ enabled: true, intervalSec: 21_600 });

    const rt = createDefaultRuntime();
    expect(rt.agents.seo.status).toBe("idle");
  });

  it("submits unpinged drops + sitemap.xml + llms.txt to IndexNow and records pinged slugs", async () => {
    const recentIso = new Date().toISOString();
    listPublishedIdeasMock.mockResolvedValue([
      {
        id: "idea-1",
        slug: "already-pinged-drop",
        title: "Already Pinged Drop",
        problem: { summary: "Founders need reliable invoice reconciliation across gateways.", whoFeelsIt: "SaaS" },
        publishedAt: recentIso,
        updatedAt: recentIso,
      },
      {
        id: "idea-2",
        slug: "fresh-drop",
        title: "Fresh Validated Drop",
        problem: { summary: "Developers waste hours debugging multi-region webhook retries.", whoFeelsIt: "Devs" },
        publishedAt: recentIso,
        updatedAt: recentIso,
      },
    ]);
    eventsSelectEqMock.mockResolvedValue({
      data: [{ metadata: { slug: "already-pinged-drop" } }],
      error: null,
    });
    submitUrlsToIndexNowMock.mockResolvedValue({ ok: true, status: 202, submitted: 3, urls: [] });

    const output = await executeCrewAgent("seo");

    expect(submitUrlsToIndexNowMock).toHaveBeenCalledTimes(1);
    expect(submitUrlsToIndexNowMock).toHaveBeenCalledWith([
      "https://www.getsourced.dev/feed/fresh-drop",
      "https://www.getsourced.dev/sitemap.xml",
      "https://www.getsourced.dev/llms.txt",
    ]);

    expect(eventsUpsertMock).toHaveBeenCalledTimes(1);
    const [rows, opts] = eventsUpsertMock.mock.calls[0] as [Array<Record<string, unknown>>, Record<string, unknown>];
    expect(opts).toEqual({ onConflict: "id" });
    expect(rows).toHaveLength(1);
    expect(rows[0].event_type).toBe("seo_indexnow_ping");
    expect(rows[0].session_id).toBe("system:agent-crew");
    expect((rows[0].metadata as Record<string, unknown>).slug).toBe("fresh-drop");

    expect(output.metrics).toMatchObject({
      publishedCount: 2,
      pingedCount: 1,
      alreadyPingedCount: 1,
      auditGaps: 0,
    });
    expect(output.summary).toContain("IndexNow pinged 1 drop(s)");
    expect(output.summary).toContain("0 gaps");
  });

  it("skips IndexNow when all published drops are already pinged and audits SEO gaps", async () => {
    const staleIso = "2024-01-01T00:00:00.000Z";
    listPublishedIdeasMock.mockResolvedValue([
      {
        id: "idea-1",
        slug: "Bad_Slug!",
        title: "Hi",
        problem: { summary: "Too short", whoFeelsIt: "Devs" },
        publishedAt: staleIso,
        updatedAt: staleIso,
      },
    ]);
    eventsSelectEqMock.mockResolvedValue({
      data: [{ metadata: { slug: "Bad_Slug!" } }],
      error: null,
    });

    const output = await runSeoAgent();

    expect(submitUrlsToIndexNowMock).not.toHaveBeenCalled();
    expect(eventsUpsertMock).not.toHaveBeenCalled();
    expect(output.metrics).toMatchObject({
      publishedCount: 1,
      pingedCount: 0,
      alreadyPingedCount: 1,
      auditGaps: 4,
      missingTitle: 1,
      missingSummary: 1,
      invalidSlug: 1,
      staleMetadata: 1,
    });
    expect(output.summary).toContain("IndexNow up to date");
    expect(output.summary).toContain("4 gap(s)");
  });

  it("throws without recording pinged events when IndexNow submission fails", async () => {
    const recentIso = new Date().toISOString();
    listPublishedIdeasMock.mockResolvedValue([
      {
        id: "idea-3",
        slug: "failing-drop",
        title: "Failing Drop Title",
        problem: { summary: "Detailed complaint summary with enough length to pass audit.", whoFeelsIt: "Devs" },
        publishedAt: recentIso,
        updatedAt: recentIso,
      },
    ]);
    eventsSelectEqMock.mockResolvedValue({ data: [], error: null });
    submitUrlsToIndexNowMock.mockResolvedValue({
      ok: false,
      status: 500,
      submitted: 0,
      urls: [],
      error: "HTTP 500",
    });

    await expect(runSeoAgent()).rejects.toThrow("IndexNow submission failed");
    expect(eventsUpsertMock).not.toHaveBeenCalled();
  });
});
