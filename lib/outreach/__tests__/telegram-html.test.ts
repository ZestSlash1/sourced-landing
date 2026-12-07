import { afterEach, describe, expect, it, vi } from "vitest";
import {
  b,
  code,
  customTextToTelegramHtml,
  escapeHtml,
  escapeHtmlAttr,
  htmlToPlainText,
  i,
  link,
  pre,
  quote,
  truncateTelegramHtml,
} from "@/lib/agents/telegram-html";
import { buildTelegramChannelPayload, publishToTelegramChannel } from "@/lib/agents/publishers/telegram";
import type { IdeaDrop } from "@/types/idea-drop";

const UTM_URL =
  "https://www.getsourced.dev/feed/stripe-sync?utm_source=postiz_x&utm_medium=social&utm_campaign=drop-stripe-sync&utm_content=pain_stat";

function makeIdea(overrides: Partial<IdeaDrop> = {}): IdeaDrop {
  return {
    id: "idea-1",
    slug: "stripe_sync",
    title: "Stripe_Sync <for> *Teams* & `Co`",
    category: "Fin_tech",
    demandScore: 88,
    tags: [],
    publishedAt: "2026-12-01T00:00:00Z",
    tier: "free",
    problem: { summary: "Payout_rows don't match *ledger* entries <ever>", whoFeelsIt: "founders & ops_people" },
    evidence: [
      { platform: "hacker_news", url: "https://example.com/a?x=1&y=2", quote: 'It "breaks" _every_ month & <hurts>' },
    ],
    whyNow: "n",
    buildBrief: { coreLoop: [], mvpScope: ["sync_job & retries", "CSV <export>"], explicitlyCut: [], dataModel: [] },
    matchedApis: [],
    launchStack: [],
    agentPrompts: { claudeCode: "", cursorWindsurf: "", v0Bolt: "" },
    difficulty: { soloWeekendProject: true, estimatedHours: 10, skillFloor: "beginner" },
    status: "published",
    ...overrides,
  } as IdeaDrop;
}

describe("escapeHtml", () => {
  it("escapes only & < >", () => {
    expect(escapeHtml("a & b < c > d")).toBe("a &amp; b &lt; c &gt; d");
  });

  it("escapes & first so existing entities are not double-decoded", () => {
    expect(escapeHtml("&lt;")).toBe("&amp;lt;");
  });

  it("leaves UTM underscores, asterisks and backticks untouched (the Markdown breakers)", () => {
    expect(escapeHtml("utm_source=a_b *x* `y` _z_")).toBe("utm_source=a_b *x* `y` _z_");
  });

  it("only the & in a UTM query string needs escaping", () => {
    expect(escapeHtml(UTM_URL)).toBe(UTM_URL.replace(/&/g, "&amp;"));
    expect(escapeHtml(UTM_URL)).toContain("utm_source=postiz_x&amp;utm_medium=social");
    expect(escapeHtml(UTM_URL)).not.toContain("\\_");
  });

  it("coerces null / undefined / numbers", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(42)).toBe("42");
  });

  it("escapeHtmlAttr also escapes double quotes", () => {
    expect(escapeHtmlAttr('a"b&c')).toBe("a&quot;b&amp;c");
  });
});

describe("tag builders escape their arguments", () => {
  it("wraps and escapes", () => {
    expect(b("A & B")).toBe("<b>A &amp; B</b>");
    expect(i("<x>")).toBe("<i>&lt;x&gt;</i>");
    expect(code("a_b`c")).toBe("<code>a_b`c</code>");
    expect(pre("if (a < b) {}")).toBe("<pre>if (a &lt; b) {}</pre>");
    expect(quote("hi & bye")).toBe("<blockquote>hi &amp; bye</blockquote>");
  });

  it("link escapes both label and href attribute", () => {
    expect(link("Read <more>", 'https://x.dev/?a=1&b="2"')).toBe(
      '<a href="https://x.dev/?a=1&amp;b=&quot;2&quot;">Read &lt;more&gt;</a>',
    );
  });
});

describe("customTextToTelegramHtml (Studio Markdown-ish override)", () => {
  it("converts *bold*, _italic_ and `code`", () => {
    expect(customTextToTelegramHtml("*Big* news: _really_ `fast`")).toBe("<b>Big</b> news: <i>really</i> <code>fast</code>");
  });

  it("never formats inside URLs, so UTM underscores survive", () => {
    const out = customTextToTelegramHtml(`Read: ${UTM_URL} _now_`);
    expect(out).toContain("utm_source=postiz_x&amp;utm_medium=social");
    expect(out).toContain("utm_content=pain_stat");
    expect(out).toContain("<i>now</i>");
    expect(out).not.toMatch(/<i>[^<]*utm/);
  });

  it("does not italicize snake_case identifiers", () => {
    expect(customTextToTelegramHtml("run my_func_name now")).toBe("run my_func_name now");
  });

  it("escapes raw HTML in the editor text", () => {
    expect(customTextToTelegramHtml("<script>alert(1)</script> & co")).toBe("&lt;script&gt;alert(1)&lt;/script&gt; &amp; co");
  });

  it("groups > lines into one blockquote and fences into <pre>", () => {
    expect(customTextToTelegramHtml("> a\n> b\nplain")).toBe("<blockquote>a\nb</blockquote>\nplain");
    expect(customTextToTelegramHtml("x\n```\nconst a = 1 < 2;\n```\ny")).toBe("x\n<pre>const a = 1 &lt; 2;</pre>\ny");
  });
});

describe("htmlToPlainText (last-resort fallback)", () => {
  it("strips tags, unescapes entities and keeps link targets", () => {
    expect(htmlToPlainText("<b>A &amp; B</b> &lt;ok&gt; <a href=\"https://x.dev/?a=1&amp;b=2\">site</a>")).toBe(
      "A & B <ok> site (https://x.dev/?a=1&b=2)",
    );
  });

  it("does not repeat a link whose label is its own URL", () => {
    expect(htmlToPlainText('<a href="https://x.dev">https://x.dev</a>')).toBe("https://x.dev");
  });
});

describe("truncateTelegramHtml", () => {
  it("returns short input untouched", () => {
    expect(truncateTelegramHtml("<b>hi</b>", 100)).toBe("<b>hi</b>");
  });

  it("never exceeds the limit and re-closes open tags", () => {
    const html = `<b>${"word ".repeat(100)}</b>`;
    const out = truncateTelegramHtml(html, 60);
    expect(out.length).toBeLessThanOrEqual(60);
    expect(out.endsWith("…</b>")).toBe(true);
    expect((out.match(/<b>/g) ?? []).length).toBe((out.match(/<\/b>/g) ?? []).length);
  });

  it("does not cut through a tag or an entity", () => {
    const html = `${"x".repeat(50)}<a href="https://example.com/very/long/path">label</a> &amp; ${"y".repeat(50)}`;
    for (let max = 40; max < 120; max += 3) {
      const out = truncateTelegramHtml(html, max);
      expect(out.length).toBeLessThanOrEqual(max);
      // No dangling "<" or "&" fragments.
      expect(out).not.toMatch(/<[^>]*$/);
      expect(out).not.toMatch(/&[a-z]*$/i);
      expect((out.match(/<a /g) ?? []).length).toBe((out.match(/<\/a>/g) ?? []).length);
    }
  });
});

describe("buildTelegramChannelPayload (HTML)", () => {
  it("escapes every dynamic field and uses tags instead of Markdown tokens", () => {
    const { text, ctaUrl } = buildTelegramChannelPayload(makeIdea());

    expect(text).toContain("<b>NEW SOURCED BRIEF</b>");
    expect(text).toContain("<b>Stripe_Sync &lt;for&gt; *Teams* &amp; `Co`</b>");
    expect(text).toContain("Payout_rows don't match *ledger* entries &lt;ever&gt;");
    expect(text).toContain("<code>Fin_tech</code>");
    expect(text).toContain("<blockquote>");
    expect(text).toContain("&lt;hurts&gt;");
    // No legacy Markdown escape artefacts.
    expect(text).not.toContain("\\_");
    expect(text).not.toContain("\\*");
    // UTM link lives in the inline button, not the body.
    expect(ctaUrl).toContain("utm_source=telegram");
    expect(ctaUrl).toContain("utm_medium=social");
  });

  it("converts admin custom text via the safe converter", () => {
    const { text } = buildTelegramChannelPayload(makeIdea(), `*Launch* ${UTM_URL}`);
    expect(text).toBe(`<b>Launch</b> ${UTM_URL.replace(/&/g, "&amp;")}`);
  });
});

describe("publishToTelegramChannel sends HTML", () => {
  const origToken = process.env.SOURCED_TELEGRAM_BOT_TOKEN;
  const origChannel = process.env.SOURCED_TELEGRAM_CHANNEL_ID;

  afterEach(() => {
    vi.restoreAllMocks();
    if (origToken === undefined) delete process.env.SOURCED_TELEGRAM_BOT_TOKEN;
    else process.env.SOURCED_TELEGRAM_BOT_TOKEN = origToken;
    if (origChannel === undefined) delete process.env.SOURCED_TELEGRAM_CHANNEL_ID;
    else process.env.SOURCED_TELEGRAM_CHANNEL_ID = origChannel;
  });

  it("posts with parse_mode HTML and an inline CTA button (no plain-text retry needed)", async () => {
    process.env.SOURCED_TELEGRAM_BOT_TOKEN = "123:test";
    process.env.SOURCED_TELEGRAM_CHANNEL_ID = "@getsourced";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { status: 200 }));

    const res = await publishToTelegramChannel({
      idea: makeIdea(),
      pack: {} as never,
    });

    expect(res.status).toBe("published");
    expect(res.externalUrl).toBe("https://t.me/getsourced/7");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body.parse_mode).toBe("HTML");
    expect(body.reply_markup.inline_keyboard[0][0].url).toContain("utm_source=telegram");
  });

  it("falls back to plain text (tags stripped) only after an unexpected 400", async () => {
    process.env.SOURCED_TELEGRAM_BOT_TOKEN = "123:test";
    process.env.SOURCED_TELEGRAM_CHANNEL_ID = "@getsourced";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("bad", { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, result: { message_id: 8 } }), { status: 200 }));

    const res = await publishToTelegramChannel({ idea: makeIdea(), pack: {} as never });
    expect(res.status).toBe("published");
    const retryBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(retryBody.parse_mode).toBeUndefined();
    expect(retryBody.text).not.toContain("<b>");
    expect(retryBody.text).toContain("NEW SOURCED BRIEF");
  });

  it("is skipped (not failed) when credentials are missing", async () => {
    delete process.env.SOURCED_TELEGRAM_BOT_TOKEN;
    const res = await publishToTelegramChannel({ idea: makeIdea(), pack: {} as never });
    expect(res).toEqual({ channel: "telegram", status: "skipped", reason: "missing_credentials" });
  });
});
