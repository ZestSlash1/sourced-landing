import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPostizCredentials, publishPostizPost } from "@/lib/agents/publishers/postiz";

const ENV_KEYS = [
  "POSTIZ_API_URL",
  "POSTIZ_API_KEY",
  "POSTIZ_X_INTEGRATION_ID",
  "POSTIZ_LINKEDIN_INTEGRATION_ID",
  "POSTIZ_INTEGRATION_IDS",
] as const;
const saved: Record<string, string | undefined> = {};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.POSTIZ_API_URL = "http://127.0.0.1:4007/api/";
  process.env.POSTIZ_API_KEY = "postiz-secret";
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function lastPostBody(spy: ReturnType<typeof vi.spyOn>) {
  const call = spy.mock.calls.find((c) => String(c[0]).endsWith("/public/v1/posts"));
  return JSON.parse(String((call?.[1] as RequestInit).body));
}

describe("publishPostizPost targeting", () => {
  it("is skipped without URL/key and never calls fetch", async () => {
    delete process.env.POSTIZ_API_KEY;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(hasPostizCredentials()).toBe(false);
    expect(await publishPostizPost({ target: "x", parts: ["hi"] })).toEqual({
      status: "skipped",
      reason: "missing_credentials",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("x target uses POSTIZ_X_INTEGRATION_ID only and posts a multi-part thread as ordered values", async () => {
    process.env.POSTIZ_X_INTEGRATION_ID = "int-x";
    process.env.POSTIZ_LINKEDIN_INTEGRATION_ID = "int-li";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json([{ postId: "p-9", integration: "int-x" }], 201));

    const res = await publishPostizPost({ target: "x", parts: ["1/3 a", "2/3 b", "3/3 c"] });

    expect(fetchSpy).toHaveBeenCalledTimes(1); // no integration discovery needed
    expect(fetchSpy.mock.calls[0][0]).toBe("http://127.0.0.1:4007/api/public/v1/posts");
    const body = lastPostBody(fetchSpy);
    expect(body.type).toBe("now");
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0].integration).toEqual({ id: "int-x" });
    expect(body.posts[0].value).toEqual([
      { content: "1/3 a", image: [] },
      { content: "2/3 b", image: [] },
      { content: "3/3 c", image: [] },
    ]);
    expect(res).toEqual({ status: "published", externalPostId: "p-9" });
  });

  it("linkedin target uses POSTIZ_LINKEDIN_INTEGRATION_ID", async () => {
    process.env.POSTIZ_X_INTEGRATION_ID = "int-x";
    process.env.POSTIZ_LINKEDIN_INTEGRATION_ID = "int-li";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json([{ postId: "p-1" }]));

    await publishPostizPost({ target: "linkedin", parts: ["editorial post"] });
    expect(lastPostBody(fetchSpy).posts.map((p: { integration: { id: string } }) => p.integration.id)).toEqual(["int-li"]);
  });

  it("schedules future posts (`type: schedule`) and sends `now` for past / imminent dates", async () => {
    process.env.POSTIZ_X_INTEGRATION_ID = "int-x";
    const now = new Date("2026-12-08T10:00:00.000Z");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => json([{ postId: "p" }]));

    await publishPostizPost({ target: "x", parts: ["later"], scheduledAt: "2026-12-08T15:00:00.000Z" }, now);
    let body = lastPostBody(fetchSpy);
    expect(body.type).toBe("schedule");
    expect(body.date).toBe("2026-12-08T15:00:00.000Z");

    fetchSpy.mockClear();
    await publishPostizPost({ target: "x", parts: ["asap"], scheduledAt: "2026-12-08T09:00:00.000Z" }, now);
    body = lastPostBody(fetchSpy);
    expect(body.type).toBe("now");
    expect(body.date).toBe(now.toISOString());

    fetchSpy.mockClear();
    await publishPostizPost({ target: "x", parts: ["imminent"], scheduledAt: "2026-12-08T10:00:10.000Z" }, now);
    expect(lastPostBody(fetchSpy).type).toBe("now");
  });

  it("without an explicit ID, discovers the right integration by Postiz provider identifier (ignores disabled)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/public/v1/integrations")) {
        return json([
          { id: "li-1", identifier: "linkedin" },
          { id: "x-off", identifier: "x", disabled: true },
          { id: "x-1", identifier: "x" },
          { id: "li-page", identifier: "linkedin-page" },
          { id: "bsky", identifier: "bluesky" },
        ]);
      }
      return json([{ postId: "p" }]);
    });

    await publishPostizPost({ target: "x", parts: ["a"] });
    expect(lastPostBody(fetchSpy).posts.map((p: { integration: { id: string } }) => p.integration.id)).toEqual(["x-1"]);

    fetchSpy.mockClear();
    await publishPostizPost({ target: "linkedin", parts: ["a"] });
    expect(lastPostBody(fetchSpy).posts.map((p: { integration: { id: string } }) => p.integration.id)).toEqual([
      "li-1",
      "li-page",
    ]);
  });

  it("skips (not fails) when Postiz has no integration for the target", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json([{ id: "bsky", identifier: "bluesky" }]));
    expect(await publishPostizPost({ target: "x", parts: ["a"] })).toEqual({
      status: "skipped",
      reason: "no_integration_for_x",
    });
  });

  it("falls back to the legacy POSTIZ_INTEGRATION_IDS when integrations cannot be listed", async () => {
    process.env.POSTIZ_INTEGRATION_IDS = "legacy-1, legacy-2";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/public/v1/integrations")) return new Response("down", { status: 503 });
      return json([{ postId: "p" }]);
    });
    await publishPostizPost({ target: "x", parts: ["a"] });
    expect(lastPostBody(fetchSpy).posts.map((p: { integration: { id: string } }) => p.integration.id)).toEqual([
      "legacy-1",
      "legacy-2",
    ]);
  });

  it("`all` keeps the legacy behaviour of posting to every configured integration", async () => {
    process.env.POSTIZ_INTEGRATION_IDS = "a, b";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json([{ postId: "p" }]));
    await publishPostizPost({ target: "all", parts: ["x"] });
    expect(lastPostBody(fetchSpy).posts).toHaveLength(2);
  });

  it("classifies failures: 4xx permanent, 5xx/429 retryable, network errors retryable", async () => {
    process.env.POSTIZ_X_INTEGRATION_ID = "int-x";
    const spy = vi.spyOn(globalThis, "fetch");

    spy.mockResolvedValueOnce(new Response("unauthorized", { status: 401 }));
    expect(await publishPostizPost({ target: "x", parts: ["a"] })).toEqual({
      status: "failed",
      reason: "HTTP 401",
      retryable: false,
    });

    spy.mockResolvedValueOnce(new Response("busy", { status: 429 }));
    expect(await publishPostizPost({ target: "x", parts: ["a"] })).toMatchObject({ reason: "HTTP 429", retryable: true });

    spy.mockResolvedValueOnce(new Response("boom", { status: 500 }));
    expect(await publishPostizPost({ target: "x", parts: ["a"] })).toMatchObject({ reason: "HTTP 500", retryable: true });

    spy.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    expect(await publishPostizPost({ target: "x", parts: ["a"] })).toMatchObject({
      status: "failed",
      reason: "ECONNREFUSED",
      retryable: true,
    });
  });

  it("rejects an empty post permanently", async () => {
    expect(await publishPostizPost({ target: "x", parts: ["  "] })).toMatchObject({
      status: "failed",
      reason: "empty_post",
      retryable: false,
    });
  });
});
