import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getIndexNowKey, getIndexNowKeyLocation, submitUrlsToIndexNow } from "./indexnow";

describe("indexnow", () => {
  const origKey = process.env.INDEXNOW_KEY;

  afterEach(() => {
    vi.restoreAllMocks();
    if (origKey === undefined) delete process.env.INDEXNOW_KEY;
    else process.env.INDEXNOW_KEY = origKey;
  });

  it("reads INDEXNOW_KEY from env when valid and falls back deterministically otherwise", () => {
    delete process.env.INDEXNOW_KEY;
    const fallbackA = getIndexNowKey();
    const fallbackB = getIndexNowKey();
    expect(fallbackA).toBe(fallbackB);
    expect(fallbackA).toMatch(/^[a-f0-9]{32}$/);

    process.env.INDEXNOW_KEY = "sourced-custom-key-2026";
    expect(getIndexNowKey()).toBe("sourced-custom-key-2026");

    process.env.INDEXNOW_KEY = "bad";
    expect(getIndexNowKey()).toBe(fallbackA);
    expect(getIndexNowKeyLocation()).toBe("https://www.getsourced.dev/indexnow-key.txt");
  });

  it("posts normalized same-host URLs to IndexNow API", async () => {
    process.env.INDEXNOW_KEY = "test-indexnow-key-1234";
    const fetchMock = vi.fn(async () => new Response("", { status: 202 }));

    const res = await submitUrlsToIndexNow(
      [
        "/feed/invoice-reconciler",
        "https://www.getsourced.dev/sitemap.xml",
        "https://www.getsourced.dev/feed/invoice-reconciler",
        "https://evil.example.com/ignored",
      ],
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );

    expect(res.ok).toBe(true);
    expect(res.status).toBe(202);
    expect(res.submitted).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe("https://api.indexnow.org/indexnow");
    expect(init.method).toBe("POST");

    const payload = JSON.parse(String(init.body));
    expect(payload).toEqual({
      host: "www.getsourced.dev",
      key: "test-indexnow-key-1234",
      keyLocation: "https://www.getsourced.dev/indexnow-key.txt",
      urlList: [
        "https://www.getsourced.dev/feed/invoice-reconciler",
        "https://www.getsourced.dev/sitemap.xml",
      ],
    });
  });

  it("skips fetch when URL list has no valid same-host URLs", async () => {
    const fetchMock = vi.fn();
    const res = await submitUrlsToIndexNow(["", "https://other.com/foo"], {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(res.skipped).toBe(true);
    expect(res.submitted).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns structured failure when IndexNow responds with non-2xx", async () => {
    const fetchMock = vi.fn(async () => new Response("Invalid key", { status: 422 }));
    const res = await submitUrlsToIndexNow(["/llms.txt"], {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(false);
    expect(res.status).toBe(422);
    expect(res.error).toContain("HTTP 422");
  });
});
