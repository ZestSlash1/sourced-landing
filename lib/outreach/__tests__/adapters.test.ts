import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const postizMock = vi.fn();
const blueskyMock = vi.fn();
const devtoMock = vi.fn();
const emailMock = vi.fn();

vi.mock("@/lib/agents/publishers/postiz", () => ({ publishPostizPost: (...a: unknown[]) => postizMock(...a) }));
vi.mock("@/lib/agents/publishers/bluesky", () => ({ publishBlueskyThread: (...a: unknown[]) => blueskyMock(...a) }));
vi.mock("@/lib/agents/publishers/devto", () => ({ postDevtoArticle: (...a: unknown[]) => devtoMock(...a) }));
vi.mock("@/lib/email/dispatcher", () => ({ dispatchEmailPayload: (...a: unknown[]) => emailMock(...a) }));

import {
  getAllChannelCredentialStatus,
  getChannelCredentialStatus,
  publishOutreachItem,
} from "../adapters";
import { OUTREACH_CHANNELS, type OutreachChannel, type OutreachQueueItem } from "../types";

const ENV = [
  "POSTIZ_API_URL",
  "POSTIZ_API_KEY",
  "BLUESKY_HANDLE",
  "BLUESKY_APP_PASSWORD",
  "DEVTO_API_KEY",
  "RESEND_API_KEY",
] as const;
const saved: Record<string, string | undefined> = {};

function item(channel: OutreachChannel, payload: OutreachQueueItem["payload"]): OutreachQueueItem {
  return {
    id: "q-1",
    ideaDropId: "drop-1",
    campaignType: "drop_drip",
    channel,
    format: "single",
    hookStyle: "story",
    payload,
    scheduledAt: "2026-12-08T10:00:00.000Z",
    status: "publishing",
    attempts: 1,
    maxAttempts: 3,
    lastError: null,
    externalPostId: null,
    externalUrl: null,
    dedupeKey: `k:${channel}`,
    publishedAt: null,
    createdAt: "2026-12-08T09:00:00.000Z",
    updatedAt: "2026-12-08T09:00:00.000Z",
  };
}

function setAllCredentials() {
  for (const k of ENV) process.env[k] = "set";
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("credential status", () => {
  it("reports every channel as missing when env is empty, listing names but never values", () => {
    const all = getAllChannelCredentialStatus();
    expect(Object.keys(all).sort()).toEqual([...OUTREACH_CHANNELS].sort());
    expect(all.postiz_x).toEqual({ configured: false, missing: ["POSTIZ_API_URL", "POSTIZ_API_KEY"] });
    expect(all.bluesky.missing).toEqual(["BLUESKY_HANDLE", "BLUESKY_APP_PASSWORD"]);
    expect(all.devto.missing).toEqual(["DEVTO_API_KEY"]);
    expect(all.email.missing).toEqual(["RESEND_API_KEY"]);
  });

  it("is configured once the required vars are set (blank / whitespace counts as unset)", () => {
    process.env.DEVTO_API_KEY = "   ";
    expect(getChannelCredentialStatus("devto").configured).toBe(false);
    process.env.DEVTO_API_KEY = "abc";
    expect(getChannelCredentialStatus("devto")).toEqual({ configured: true, missing: [] });
  });
});

describe("missing credentials => skipped, never an exception or a network call", () => {
  it.each(OUTREACH_CHANNELS)("%s", async (channel) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await publishOutreachItem(
      item(channel, { text: "hi", utmUrl: "u", title: "t", markdownBody: "m", html: "<p>x</p>", slug: "s" }),
    );
    expect(res).toEqual({ status: "skipped", reason: "missing_credentials" });
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const m of [postizMock, blueskyMock, devtoMock, emailMock]) expect(m).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("routing with credentials present", () => {
  beforeEach(setAllCredentials);

  it("postiz_x posts a thread to the x target", async () => {
    postizMock.mockResolvedValue({ status: "published", externalPostId: "p1" });
    const res = await publishOutreachItem(item("postiz_x", { threadParts: ["1/3", "2/3", "3/3"], utmUrl: "u" }));
    expect(postizMock).toHaveBeenCalledWith({ target: "x", parts: ["1/3", "2/3", "3/3"] });
    expect(res).toEqual({ status: "published", externalPostId: "p1" });
  });

  it("postiz_x falls back to single text when there is no thread", async () => {
    postizMock.mockResolvedValue({ status: "published" });
    await publishOutreachItem(item("postiz_x", { text: " solo ", utmUrl: "u" }));
    expect(postizMock).toHaveBeenCalledWith({ target: "x", parts: ["solo"] });
  });

  it("postiz_linkedin posts one long-form post to the linkedin target", async () => {
    postizMock.mockResolvedValue({ status: "published" });
    await publishOutreachItem(item("postiz_linkedin", { threadParts: ["a", "b"], utmUrl: "u" }));
    expect(postizMock).toHaveBeenCalledWith({ target: "linkedin", parts: ["a\n\nb"] });
  });

  it("bluesky forwards thread parts and surfaces partial-thread warnings", async () => {
    blueskyMock.mockResolvedValue({
      status: "published",
      externalPostId: "at://x/1",
      externalUrl: "https://bsky.app/profile/h/post/1",
      warning: "partial_thread 1/3: boom",
    });
    const res = await publishOutreachItem(item("bluesky", { threadParts: ["a", "b", "c"], utmUrl: "u" }));
    expect(blueskyMock).toHaveBeenCalledWith({ parts: ["a", "b", "c"] });
    expect(res).toMatchObject({ status: "published", warning: "partial_thread 1/3: boom", externalPostId: "at://x/1" });
  });

  it("devto uses the clean canonical feed URL (no UTM) and passes tags through", async () => {
    devtoMock.mockResolvedValue({ status: "published", externalUrl: "https://dev.to/a/b" });
    await publishOutreachItem(
      item("devto", { title: "T", markdownBody: "# body", tags: ["a", "b"], slug: "stripe-sync", utmUrl: "u?utm_source=devto" }),
    );
    expect(devtoMock).toHaveBeenCalledWith({
      title: "T",
      markdownBody: "# body",
      tags: ["a", "b"],
      canonicalUrl: "https://www.getsourced.dev/feed/stripe-sync",
    });
  });

  it("email maps a successful blast, a partial one, and the skip/failure cases", async () => {
    const payload = { title: "Digest", html: "<p>x</p>", text: "x", utmUrl: "u" };

    emailMock.mockResolvedValueOnce({ success: true, sent: 40, failed: 0, recipientCount: 40, dryRun: false, subject: "Digest" });
    expect(await publishOutreachItem(item("email", payload))).toEqual({ status: "published", externalPostId: "resend:40" });

    emailMock.mockResolvedValueOnce({ success: true, sent: 30, failed: 10, recipientCount: 40, dryRun: false, subject: "Digest" });
    expect(await publishOutreachItem(item("email", payload))).toMatchObject({
      status: "published",
      warning: "partial_send: 30 sent, 10 rejected",
    });

    emailMock.mockResolvedValueOnce({ success: false, error: "no_recipients", sent: 0, failed: 0, recipientCount: 0, dryRun: false, subject: "Digest" });
    expect(await publishOutreachItem(item("email", payload))).toEqual({ status: "skipped", reason: "no_recipients" });

    emailMock.mockResolvedValueOnce({ success: false, error: "resend_failed_40_recipients", sent: 0, failed: 40, recipientCount: 40, dryRun: false, subject: "Digest" });
    expect(await publishOutreachItem(item("email", payload))).toEqual({
      status: "failed",
      reason: "resend_failed_40_recipients",
      retryable: true,
    });
  });

  it("rejects structurally empty payloads permanently instead of retrying forever", async () => {
    const bad = { status: "failed", reason: "invalid_payload", retryable: false };
    expect(await publishOutreachItem(item("postiz_x", { utmUrl: "u" }))).toEqual(bad);
    expect(await publishOutreachItem(item("bluesky", { utmUrl: "u" }))).toEqual(bad);
    expect(await publishOutreachItem(item("devto", { utmUrl: "u", title: "T" }))).toEqual(bad);
    expect(await publishOutreachItem(item("email", { utmUrl: "u", title: "T" }))).toEqual(bad);
    expect(postizMock).not.toHaveBeenCalled();
  });

  it("converts a thrown publisher error into a retryable failure", async () => {
    postizMock.mockRejectedValue(new Error("socket hang up"));
    expect(await publishOutreachItem(item("postiz_x", { text: "a", utmUrl: "u" }))).toEqual({
      status: "failed",
      reason: "socket hang up",
      retryable: true,
    });
  });
});
