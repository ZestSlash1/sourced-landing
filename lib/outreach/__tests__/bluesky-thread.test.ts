import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fitBlueskyText,
  graphemeCount,
  publishBlueskyThread,
  truncateGraphemes,
} from "@/lib/agents/publishers/bluesky";

const FAMILY = "👨‍👩‍👧‍👦"; // one grapheme, 11 UTF-16 units, 25 UTF-8 bytes
const UTM =
  "https://www.getsourced.dev/feed/stripe-sync?utm_source=bluesky&utm_medium=social&utm_campaign=drop-stripe-sync&utm_content=story";

interface RecordCall {
  record: {
    text: string;
    facets?: { index: { byteStart: number; byteEnd: number }; features: { uri: string }[] }[];
    reply?: { root: { uri: string; cid: string }; parent: { uri: string; cid: string } };
  };
  repo: string;
}

/** Mocks ATProto: createSession then N createRecord calls returning uri/cid `at://did:plc:abc/app.bsky.feed.post/rk<n>` / `cid<n>`. */
function mockAtproto(options: { failRecordAt?: number; failStatus?: number; omitCid?: boolean } = {}) {
  let n = 0;
  const records: RecordCall[] = [];
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("createSession")) {
      return new Response(JSON.stringify({ did: "did:plc:abc", accessJwt: "jwt", handle: "sourced.bsky.social" }), {
        status: 200,
      });
    }
    n += 1;
    records.push(JSON.parse(String(init?.body)) as RecordCall);
    if (options.failRecordAt === n) {
      return new Response("nope", { status: options.failStatus ?? 500 });
    }
    return new Response(
      JSON.stringify({
        uri: `at://did:plc:abc/app.bsky.feed.post/rk${n}`,
        ...(options.omitCid ? {} : { cid: `cid${n}` }),
      }),
      { status: 200 },
    );
  });
  return { fetchSpy, records };
}

describe("publishBlueskyThread", () => {
  const saved = { handle: process.env.BLUESKY_HANDLE, pass: process.env.BLUESKY_APP_PASSWORD };

  beforeEach(() => {
    process.env.BLUESKY_HANDLE = "sourced.bsky.social";
    process.env.BLUESKY_APP_PASSWORD = "app-pass";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (saved.handle === undefined) delete process.env.BLUESKY_HANDLE;
    else process.env.BLUESKY_HANDLE = saved.handle;
    if (saved.pass === undefined) delete process.env.BLUESKY_APP_PASSWORD;
    else process.env.BLUESKY_APP_PASSWORD = saved.pass;
  });

  it("is skipped (not failed) without credentials and never touches the network", async () => {
    delete process.env.BLUESKY_HANDLE;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(await publishBlueskyThread({ parts: ["hi"] })).toEqual({ status: "skipped", reason: "missing_credentials" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("chains root/parent replies: part 2 replies to part 1, part 3 replies to part 2 with the ORIGINAL root", async () => {
    const { records, fetchSpy } = mockAtproto();
    const res = await publishBlueskyThread({ parts: ["one", "two", "three"] });

    expect(fetchSpy).toHaveBeenCalledTimes(4); // 1 session + 3 records
    expect(records).toHaveLength(3);

    expect(records[0].record.reply).toBeUndefined();

    const first = { uri: "at://did:plc:abc/app.bsky.feed.post/rk1", cid: "cid1" };
    const second = { uri: "at://did:plc:abc/app.bsky.feed.post/rk2", cid: "cid2" };
    expect(records[1].record.reply).toEqual({ root: first, parent: first });
    expect(records[2].record.reply).toEqual({ root: first, parent: second });

    expect(records.map((r) => r.record.text)).toEqual(["one", "two", "three"]);
    expect(res).toMatchObject({
      status: "published",
      postedParts: 3,
      totalParts: 3,
      externalPostId: first.uri,
      externalUrl: "https://bsky.app/profile/sourced.bsky.social/post/rk1",
    });
    expect(res.warning).toBeUndefined();
  });

  it("a single part is a plain post with no reply and only two network calls", async () => {
    const { records, fetchSpy } = mockAtproto();
    const res = await publishBlueskyThread({ parts: ["solo"] });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(records[0].record.reply).toBeUndefined();
    expect(res.status).toBe("published");
  });

  it("clamps every part to 300 graphemes without splitting a ZWJ emoji sequence", async () => {
    const { records } = mockAtproto();
    const long = FAMILY.repeat(400);
    expect(long.length).toBeGreaterThan(300); // UTF-16 length is NOT the grapheme count

    await publishBlueskyThread({ parts: [long, `${"a".repeat(299)}${FAMILY}${FAMILY}`] });

    for (const { record } of records) {
      expect(graphemeCount(record.text)).toBeLessThanOrEqual(300);
    }
    // Truncation keeps whole family emoji (no lone ZWJ / broken surrogate).
    expect(records[0].record.text.replace(/…$/, "")).toBe(FAMILY.repeat(299));
    expect(records[0].record.text.endsWith("…")).toBe(true);
    expect(records[1].record.text).not.toMatch(/‍$/);
    expect(records[1].record.text.endsWith("…")).toBe(true);
  });

  it("keeps the trailing UTM link whole when prose must be shortened", async () => {
    const { records } = mockAtproto();
    const prose = "Founders keep hitting the same payout reconciliation wall and nobody ships a fix. ".repeat(6);
    await publishBlueskyThread({ parts: [`${prose}${UTM}`] });

    const { text, facets } = records[0].record;
    expect(graphemeCount(text)).toBeLessThanOrEqual(300);
    expect(text.endsWith(UTM)).toBe(true);
    expect(facets).toHaveLength(1);
    expect(facets?.[0].features[0].uri).toBe(UTM);
  });

  it("emits per-part link facets with UTF-8 byte offsets", async () => {
    const { records } = mockAtproto();
    const prefix = "🚀 Résumé — ";
    await publishBlueskyThread({ parts: ["no link here", `${prefix}${UTM}`] });

    expect(records[0].record.facets).toBeUndefined();
    const facet = records[1].record.facets?.[0];
    const byteStart = Buffer.byteLength(prefix, "utf8");
    expect(facet?.index).toEqual({ byteStart, byteEnd: byteStart + Buffer.byteLength(UTM, "utf8") });
  });

  it("when a later part fails the root stays published, reports a warning, and is NOT retryable", async () => {
    const { fetchSpy } = mockAtproto({ failRecordAt: 3 });
    const res = await publishBlueskyThread({ parts: ["a", "b", "c", "d"] });

    expect(fetchSpy).toHaveBeenCalledTimes(4); // session + 3 record attempts, then stop
    expect(res.status).toBe("published");
    expect(res.postedParts).toBe(2);
    expect(res.totalParts).toBe(4);
    expect(res.warning).toContain("partial_thread 2/4");
    expect(res.warning).toContain("createRecord HTTP 500 at part 3/4");
    expect(res.externalUrl).toBe("https://bsky.app/profile/sourced.bsky.social/post/rk1");
  });

  it("stops chaining (published + warning) if the API returns no cid for a non-final part", async () => {
    mockAtproto({ omitCid: true });
    const res = await publishBlueskyThread({ parts: ["a", "b"] });
    expect(res.status).toBe("published");
    expect(res.postedParts).toBe(1);
    expect(res.warning).toContain("cannot chain part 2/2");
  });

  it("fails (retryable on 5xx, permanent on 4xx) when the first record is rejected", async () => {
    mockAtproto({ failRecordAt: 1, failStatus: 502 });
    expect(await publishBlueskyThread({ parts: ["a"] })).toMatchObject({
      status: "failed",
      reason: "createRecord HTTP 502",
      retryable: true,
    });
    vi.restoreAllMocks();
    mockAtproto({ failRecordAt: 1, failStatus: 400 });
    expect(await publishBlueskyThread({ parts: ["a"] })).toMatchObject({
      status: "failed",
      reason: "createRecord HTTP 400",
      retryable: false,
    });
  });

  it("fails with a permanent error when login is rejected", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("no", { status: 401 }));
    expect(await publishBlueskyThread({ parts: ["a"] })).toMatchObject({
      status: "failed",
      reason: "createSession HTTP 401",
      retryable: false,
    });
  });

  it("rejects an all-blank thread without calling the network", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(await publishBlueskyThread({ parts: ["  ", ""] })).toMatchObject({ status: "failed", reason: "empty_thread" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("grapheme helpers", () => {
  it("counts user-perceived characters", () => {
    expect(graphemeCount("abc")).toBe(3);
    expect(graphemeCount(FAMILY)).toBe(1);
    expect(graphemeCount("é")).toBe(1); // e + combining acute
  });

  it("truncateGraphemes appends an ellipsis within the budget", () => {
    const out = truncateGraphemes("x".repeat(500), 300);
    expect(graphemeCount(out)).toBe(300);
    expect(out.endsWith("…")).toBe(true);
    expect(truncateGraphemes("short", 300)).toBe("short");
  });

  it("fitBlueskyText leaves text that already fits untouched", () => {
    expect(fitBlueskyText("  hello  ")).toBe("hello");
  });
});
