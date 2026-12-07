import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DistributionPack } from "@/lib/agents/types";
import type { IdeaDrop } from "@/types/idea-drop";
import { buildUtmUrl } from "@/lib/agents/distribution-generator";
import { publishToBluesky } from "./bluesky";
import { publishToDevto } from "./devto";
import { publishLaunchPack } from "./index";
import { publishToPostiz } from "./postiz";
import { publishToTelegramChannel } from "./telegram";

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
    agentPrompts: {
      claudeCode: "Build a Next.js + Stripe webhook reconciler that maps payouts to QuickBooks journal entries.",
      cursorWindsurf: "Create Stripe to QuickBooks reconciliation worker.",
      v0Bolt: "Design reconciliation dashboard.",
    },
    difficulty: { soloWeekendProject: true, estimatedHours: 16, skillFloor: "intermediate" },
    status: "published",
  };
}

function samplePack(): DistributionPack {
  const bskyUrl = buildUtmUrl("stripe-quickbooks-sync", "bluesky", "social");
  const xUrl = buildUtmUrl("stripe-quickbooks-sync", "x", "social");
  const nlUrl = buildUtmUrl("stripe-quickbooks-sync", "newsletter", "email");
  return {
    ideaId: "idea-1",
    slug: "stripe-quickbooks-sync",
    title: "Automated Stripe Payout to QuickBooks Reconciliation",
    url: "https://www.getsourced.dev/feed/stripe-quickbooks-sync",
    shortHook: `Automated Stripe Payout sync ${xUrl}`,
    blueskyPost: `Automated Stripe Payout — 3 complaints. Brief: ${bskyUrl}`,
    xThread: ["1/3 Pain", "2/3 MVP", `3/3 Brief: ${xUrl}`],
    newsletterBlurb: `### Automated Stripe Payout\n- [Read](${nlUrl})`,
    generatedAt: "2026-12-05T00:00:00.000Z",
  };
}

describe("publishers", () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    delete process.env.BLUESKY_HANDLE;
    delete process.env.BLUESKY_APP_PASSWORD;
    delete process.env.DEVTO_API_KEY;
    delete process.env.POSTIZ_API_URL;
    delete process.env.POSTIZ_API_KEY;
    delete process.env.POSTIZ_INTEGRATION_IDS;
    delete process.env.SOURCED_TELEGRAM_BOT_TOKEN;
    delete process.env.SOURCED_TELEGRAM_CHANNEL_ID;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...envBackup };
  });

  it("buildUtmUrl builds canonical UTM-tagged drop URLs", () => {
    expect(buildUtmUrl("stripe-quickbooks-sync", "bluesky", "social")).toBe(
      "https://www.getsourced.dev/feed/stripe-quickbooks-sync?utm_source=bluesky&utm_medium=social&utm_campaign=drop-stripe-quickbooks-sync",
    );
    expect(buildUtmUrl("stripe-quickbooks-sync", "x")).toBe(
      "https://www.getsourced.dev/feed/stripe-quickbooks-sync?utm_source=x&utm_medium=social&utm_campaign=drop-stripe-quickbooks-sync",
    );
    expect(buildUtmUrl("stripe-quickbooks-sync", "newsletter", "email")).toBe(
      "https://www.getsourced.dev/feed/stripe-quickbooks-sync?utm_source=newsletter&utm_medium=email&utm_campaign=drop-stripe-quickbooks-sync",
    );
  });

  describe("bluesky publisher", () => {
    it("skips when credentials are missing", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const res = await publishToBluesky({ idea: sampleIdea(), pack: samplePack() });
      expect(res).toEqual({
        channel: "bluesky",
        status: "skipped",
        reason: "missing_credentials",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("creates ATProto session, posts with UTF-8 byte-index link facet, and returns externalUrl", async () => {
      process.env.BLUESKY_HANDLE = "sourced.bsky.social";
      process.env.BLUESKY_APP_PASSWORD = "app-pass-1234";

      const url = buildUtmUrl("stripe-quickbooks-sync", "bluesky", "social");
      const postText = `🚀 Problem — check ${url}`;
      const pack = { ...samplePack(), blueskyPost: postText };

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ did: "did:plc:abc123", accessJwt: "jwt-token", handle: "sourced.bsky.social" }), {
            status: 200,
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ uri: "at://did:plc:abc123/app.bsky.feed.post/3kxyz", cid: "bafy" }), {
            status: 200,
          }),
        );

      const res = await publishToBluesky({ idea: sampleIdea(), pack });
      expect(res).toEqual({
        channel: "bluesky",
        status: "published",
        externalUrl: "https://bsky.app/profile/sourced.bsky.social/post/3kxyz",
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[0][0]).toBe("https://bsky.social/xrpc/com.atproto.server.createSession");
      expect(fetchSpy.mock.calls[1][0]).toBe("https://bsky.social/xrpc/com.atproto.repo.createRecord");

      const createBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
      expect(createBody.repo).toBe("did:plc:abc123");
      expect(createBody.collection).toBe("app.bsky.feed.post");
      expect(createBody.record.text).toBe(postText);

      // 🚀 is 4 UTF-8 bytes (2 UTF-16 code units), — is 3 UTF-8 bytes (1 UTF-16 unit)
      const expectedByteStart = Buffer.byteLength("🚀 Problem — check ", "utf8");
      const expectedByteEnd = expectedByteStart + Buffer.byteLength(url, "utf8");
      expect(createBody.record.facets).toEqual([
        {
          index: { byteStart: expectedByteStart, byteEnd: expectedByteEnd },
          features: [{ $type: "app.bsky.richtext.facet#link", uri: url }],
        },
      ]);
    });

    it("truncates oversized posts to <=300 graphemes", async () => {
      process.env.BLUESKY_HANDLE = "sourced.bsky.social";
      process.env.BLUESKY_APP_PASSWORD = "app-pass-1234";
      const longPack = { ...samplePack(), blueskyPost: "🔥".repeat(350) };

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response(JSON.stringify({ did: "did:plc:abc", accessJwt: "jwt" }), { status: 200 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ uri: "at://did:plc:abc/app.bsky.feed.post/999" }), { status: 200 }),
        );

      const res = await publishToBluesky({ idea: sampleIdea(), pack: longPack });
      expect(res.status).toBe("published");
      const createBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
      const graphemes = Array.from(new Intl.Segmenter("en", { granularity: "grapheme" }).segment(createBody.record.text));
      expect(graphemes.length).toBeLessThanOrEqual(300);
    });

    it("returns failed on HTTP error", async () => {
      process.env.BLUESKY_HANDLE = "sourced.bsky.social";
      process.env.BLUESKY_APP_PASSWORD = "bad";

      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));

      const res = await publishToBluesky({ idea: sampleIdea(), pack: samplePack() });
      expect(res.channel).toBe("bluesky");
      expect(res.status).toBe("failed");
      expect(res.reason).toContain("401");
    });
  });

  describe("devto publisher", () => {
    it("skips when DEVTO_API_KEY is unset", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const res = await publishToDevto({ idea: sampleIdea(), pack: samplePack() });
      expect(res).toEqual({
        channel: "devto",
        status: "skipped",
        reason: "missing_credentials",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("publishes developer teardown with canonical_url and tags", async () => {
      process.env.DEVTO_API_KEY = "devto-key-123";
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 42, url: "https://dev.to/sourced/stripe-quickbooks-sync" }), {
          status: 201,
        }),
      );

      const res = await publishToDevto({ idea: sampleIdea(), pack: samplePack() });
      expect(res).toEqual({
        channel: "devto",
        status: "published",
        externalUrl: "https://dev.to/sourced/stripe-quickbooks-sync",
      });

      expect(fetchSpy).toHaveBeenCalledWith(
        "https://dev.to/api/articles",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({ "api-key": "devto-key-123" }),
        }),
      );

      const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(body.article.published).toBe(true);
      expect(body.article.canonical_url).toBe("https://www.getsourced.dev/feed/stripe-quickbooks-sync");
      expect(body.article.tags).toEqual(["webdev", "saas", "ai", "buildinpublic"]);
      expect(body.article.body_markdown).toContain("Stripe webhook ingestion");
      expect(body.article.body_markdown).toContain("utm_source=devto");
    });

    it("returns failed on HTTP error", async () => {
      process.env.DEVTO_API_KEY = "devto-key-123";
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("Unprocessable", { status: 422 }));

      const res = await publishToDevto({ idea: sampleIdea(), pack: samplePack() });
      expect(res.channel).toBe("devto");
      expect(res.status).toBe("failed");
      expect(res.reason).toContain("422");
    });
  });

  describe("postiz publisher", () => {
    it("skips when POSTIZ_API_URL or POSTIZ_API_KEY is unset", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      expect(await publishToPostiz({ idea: sampleIdea(), pack: samplePack() })).toEqual({
        channel: "postiz",
        status: "skipped",
        reason: "missing_credentials",
      });

      process.env.POSTIZ_API_URL = "http://127.0.0.1:4007/api";
      expect(await publishToPostiz({ idea: sampleIdea(), pack: samplePack() })).toEqual({
        channel: "postiz",
        status: "skipped",
        reason: "missing_credentials",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("posts xThread to configured POSTIZ_INTEGRATION_IDS", async () => {
      process.env.POSTIZ_API_URL = "http://127.0.0.1:4007/api/";
      process.env.POSTIZ_API_KEY = "postiz-secret";
      process.env.POSTIZ_INTEGRATION_IDS = "int-x-1, int-li-2";

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify([{ postId: "p-1", integration: "int-x-1" }]), { status: 201 }),
      );

      const res = await publishToPostiz({ idea: sampleIdea(), pack: samplePack() });
      expect(res.channel).toBe("postiz");
      expect(res.status).toBe("published");

      expect(fetchSpy).toHaveBeenCalledWith(
        "http://127.0.0.1:4007/api/public/v1/posts",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({ Authorization: "postiz-secret" }),
        }),
      );

      const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(body.posts).toHaveLength(2);
      expect(body.posts[0].integration).toEqual({ id: "int-x-1" });
      expect(body.posts[0].value).toHaveLength(3);
      expect(body.posts[1].integration).toEqual({ id: "int-li-2" });
    });

    it("returns failed on HTTP error", async () => {
      process.env.POSTIZ_API_URL = "http://127.0.0.1:4007/api";
      process.env.POSTIZ_API_KEY = "postiz-secret";
      process.env.POSTIZ_INTEGRATION_IDS = "int-x-1";

      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("Server error", { status: 500 }));

      const res = await publishToPostiz({ idea: sampleIdea(), pack: samplePack() });
      expect(res.channel).toBe("postiz");
      expect(res.status).toBe("failed");
      expect(res.reason).toContain("500");
    });
  });

  describe("telegram publisher", () => {
    it("skips when SOURCED_TELEGRAM_CHANNEL_ID or bot token is missing", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      expect(await publishToTelegramChannel({ idea: sampleIdea(), pack: samplePack() })).toEqual({
        channel: "telegram",
        status: "skipped",
        reason: "missing_credentials",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("publishes an editorial brief card with inline UTM CTA button", async () => {
      process.env.SOURCED_TELEGRAM_BOT_TOKEN = "123:bot-token";
      process.env.SOURCED_TELEGRAM_CHANNEL_ID = "@getsourced";

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 }),
      );

      const res = await publishToTelegramChannel({ idea: sampleIdea(), pack: samplePack() });
      expect(res).toEqual({
        channel: "telegram",
        status: "published",
        externalUrl: "https://t.me/getsourced/42",
      });
      expect(fetchSpy).toHaveBeenCalledWith(
        "https://api.telegram.org/bot123:bot-token/sendMessage",
        expect.objectContaining({ method: "POST" }),
      );
      const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(body.chat_id).toBe("@getsourced");
      expect(body.reply_markup.inline_keyboard[0][0].url).toContain("utm_source=telegram");
    });
  });

  describe("publishLaunchPack", () => {
    it("skips alreadyPublishedChannels idempotently and separates newlyPublished vs pendingManual", async () => {
      process.env.DEVTO_API_KEY = "devto-key-123";
      // Bluesky is already published; Postiz & Telegram have no credentials -> pendingManual.
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ url: "https://dev.to/sourced/drop-1" }), { status: 201 }),
      );

      const out = await publishLaunchPack({
        idea: sampleIdea(),
        pack: samplePack(),
        alreadyPublishedChannels: ["bluesky"],
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(out.newlyPublishedChannels).toEqual(["devto"]);
      expect(out.pendingManualChannels).toEqual(["postiz", "telegram"]);
      expect(out.results.find((r) => r.channel === "bluesky")).toEqual({
        channel: "bluesky",
        status: "skipped",
        reason: "already_published",
      });
      expect(out.results.find((r) => r.channel === "devto")).toEqual({
        channel: "devto",
        status: "published",
        externalUrl: "https://dev.to/sourced/drop-1",
      });
    });
  });
});
