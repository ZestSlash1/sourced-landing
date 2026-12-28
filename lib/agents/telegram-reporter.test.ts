import { afterEach, describe, expect, it, vi } from "vitest";
import {
  escapeHtml,
  formatActivityLogMessage,
  formatPulseMessage,
  formatTeamRosterMessage,
  reportAgentFailure,
  reportNewDraftReady,
  reportNewLaunchPack,
  sendTelegramMessage,
} from "./telegram-reporter";
import { AGENT_ROSTER, createDefaultConfig, createDefaultRuntime, type TeamSnapshot } from "./types";

function makeSnapshot(): TeamSnapshot {
  const config = createDefaultConfig();
  const runtime = createDefaultRuntime();
  runtime.workerHost = "falcon";
  runtime.workerHeartbeatAt = "2026-12-03T09:00:00.000Z";
  runtime.ollamaOk = true;
  runtime.omnirouteOk = false;
  runtime.agents.scout.lastRunAt = "2026-12-03T08:55:00.000Z";
  runtime.agents.scout.lastSummary = "Polled hackernews(+4), github(+2)";
  runtime.sourceRoi = [
    {
      source: "hackernews",
      rawSignals: 100,
      complaints: 32,
      draftedSignals: 6,
      publishedDrops: 2,
      complaintYieldPct: 32,
      priorityWeight: 1.6,
    },
  ];
  return {
    config,
    runtime,
    recentPacks: [],
    workerOnline: true,
    telegramConfigured: true,
  };
}

describe("telegram-reporter", () => {
  const origSourcedToken = process.env.SOURCED_TELEGRAM_BOT_TOKEN;
  const origFallbackToken = process.env.TELEGRAM_BOT_TOKEN;
  const origUid = process.env.TELEGRAM_ALLOWED_USER_ID;

  afterEach(() => {
    vi.restoreAllMocks();
    if (origSourcedToken === undefined) delete process.env.SOURCED_TELEGRAM_BOT_TOKEN;
    else process.env.SOURCED_TELEGRAM_BOT_TOKEN = origSourcedToken;
    if (origFallbackToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = origFallbackToken;
    if (origUid === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID;
    else process.env.TELEGRAM_ALLOWED_USER_ID = origUid;
  });

  it("escapes only the three characters Telegram HTML mode reserves", () => {
    expect(escapeHtml("a < b && c > d")).toBe("a &lt; b &amp;&amp; c &gt; d");
    // Underscores, asterisks and backticks are inert in HTML mode.
    expect(escapeHtml("hello_world *bold* `code` [link")).toBe("hello_world *bold* `code` [link");
  });

  it("formats /team roster with all 7 agents and valid <=64-byte callback_data", () => {
    const snap = makeSnapshot();
    const { text, replyMarkup } = formatTeamRosterMessage(snap, Date.parse("2026-12-03T09:01:00.000Z"));
    expect(text).toContain("Sourced Autonomous Crew");
    expect(AGENT_ROSTER).toHaveLength(7);
    for (const meta of AGENT_ROSTER) {
      expect(text).toContain(meta.name);
    }
    for (const row of replyMarkup.inline_keyboard) {
      for (const btn of row) {
        if (btn.callback_data) {
          expect(Buffer.byteLength(btn.callback_data, "utf8")).toBeLessThanOrEqual(64);
        }
      }
    }
  });

  it("formats /pulse and /teamlog cleanly", () => {
    const snap = makeSnapshot();
    const pulse = formatPulseMessage({
      snap,
      counts: { published: 31, pendingReview: 1, drafts: 2 },
      nowMs: Date.parse("2026-12-03T09:00:00.000Z"),
    });
    expect(pulse).toContain("Sourced — Autonomous Studio Pulse");
    expect(pulse).toContain("<b>31</b> drops");
    expect(pulse).toContain("hackernews (32%)");

    const logText = formatActivityLogMessage([
      {
        id: "1",
        ts: "2026-12-03T08:55:00.000Z",
        agentId: "arbiter",
        level: "warn",
        summary: "Filtered CVE cluster",
      },
    ]);
    expect(logText).toContain("08:55");
    expect(logText).toContain("Arbiter");
  });

  it("never falls back to TELEGRAM_BOT_TOKEN when SOURCED_TELEGRAM_BOT_TOKEN is unset", async () => {
    delete process.env.SOURCED_TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = "999:youtube-bot";
    process.env.TELEGRAM_ALLOWED_USER_ID = "999999";

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ok = await sendTelegramMessage("should not route to youtube bot");
    expect(ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends with parse_mode HTML first", async () => {
    process.env.SOURCED_TELEGRAM_BOT_TOKEN = "123:test";
    process.env.TELEGRAM_ALLOWED_USER_ID = "999999";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    expect(await sendTelegramMessage("<b>hello</b>")).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body.parse_mode).toBe("HTML");
    expect(body.text).toBe("<b>hello</b>");
  });

  it("falls back to tag-free plain text only if Telegram unexpectedly rejects the HTML", async () => {
    process.env.SOURCED_TELEGRAM_BOT_TOKEN = "123:test";
    process.env.TELEGRAM_ALLOWED_USER_ID = "999999";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("Bad Request: can't parse entities", { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const ok = await sendTelegramMessage("<b>Ship</b> it &amp; relax");
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(secondBody.parse_mode).toBeUndefined();
    expect(secondBody.text).toBe("Ship it & relax");
  });

  it("keeps UTM URLs with underscores intact in Launch Vault cards (the original Markdown bug)", async () => {
    process.env.SOURCED_TELEGRAM_BOT_TOKEN = "123:test";
    process.env.TELEGRAM_ALLOWED_USER_ID = "999999";

    const bodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const utm = "https://www.getsourced.dev/feed/x?utm_source=x&utm_medium=social&utm_campaign=drop-x";
    await reportNewLaunchPack(
      {
        ideaId: "i-1",
        slug: "x",
        title: "A & B <Tool>",
        url: "https://www.getsourced.dev/feed/x",
        shortHook: `Hook ${utm}`,
        blueskyPost: "b",
        xThread: ["1"],
        newsletterBlurb: "n",
        generatedAt: "2026-12-08T00:00:00.000Z",
      },
      false,
    );

    expect(bodies).toHaveLength(1);
    const text = String(bodies[0].text);
    expect(bodies[0].parse_mode).toBe("HTML");
    // `&` is the only character in the URL that needs escaping; `_` is left alone.
    expect(text).toContain("utm_source=x&amp;utm_medium=social&amp;utm_campaign=drop-x");
    expect(text).not.toContain("\\_");
    expect(text).toContain("<b>A &amp; B &lt;Tool&gt;</b>");
  });

  it("keeps callback_data within 64 bytes on alerts, drafts, and vault cards", async () => {
    process.env.SOURCED_TELEGRAM_BOT_TOKEN = "123:test";
    process.env.TELEGRAM_ALLOWED_USER_ID = "999999";

    const bodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    await reportAgentFailure("triage", "Ollama offline");
    await reportNewDraftReady(
      {
        id: "57306e25-9dc8-435c-861a-79a67f7919bc",
        title: "Stripe Payout Reconciler",
        slug: "stripe-payout-reconciler",
        category: "Fintech",
        demandScore: 88,
        evidenceCount: 4,
        platformCount: 2,
        problemSummary: "Hard to reconcile batched payouts.",
        status: "pending_review",
      },
      false,
    );
    await reportNewLaunchPack(
      {
        ideaId: "57306e25-9dc8-435c-861a-79a67f7919bc",
        slug: "stripe-payout-reconciler",
        title: "Stripe Payout Reconciler",
        url: "https://www.getsourced.dev/feed/stripe-payout-reconciler",
        shortHook: "Hook",
        blueskyPost: "Bsky",
        xThread: ["1", "2", "3"],
        newsletterBlurb: "NL",
        generatedAt: "2026-12-03T09:00:00.000Z",
      },
      false,
    );

    expect(bodies).toHaveLength(3);
    for (const body of bodies) {
      const kb = (body.reply_markup as { inline_keyboard: { callback_data?: string }[][] }).inline_keyboard;
      for (const row of kb) {
        for (const btn of row) {
          if (btn.callback_data) {
            expect(Buffer.byteLength(btn.callback_data, "utf8")).toBeLessThanOrEqual(64);
          }
        }
      }
    }
  });
});
