import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const sent: { text: string; options?: { chatId?: number; replyMarkup?: { inline_keyboard: { text: string; callback_data?: string }[][] } } }[] = [];
vi.mock("@/lib/agents/telegram-reporter", () => ({
  sendTelegramMessage: vi.fn(async (text: string, options?: unknown) => {
    sent.push({ text, options: options as never });
    return true;
  }),
}));

let config = { paused: false } as import("../types").OutreachConfig;
vi.mock("../config", () => ({
  getOutreachConfig: vi.fn(async () => config),
  getOutreachRuntime: vi.fn(async () => ({
    workerHost: "falcon",
    workerHeartbeatAt: new Date().toISOString(),
    lastRunAt: {},
    lastSummary: {},
    lastError: {},
    runNowRequests: {},
  })),
  getOutreachWeights: vi.fn(async () => {
    const { DEFAULT_OUTREACH_WEIGHTS } = await import("../types");
    return DEFAULT_OUTREACH_WEIGHTS;
  }),
  updateOutreachConfig: vi.fn(async (mutator: (c: typeof config) => typeof config) => (config = mutator(config))),
  logOutreachActivity: vi.fn(async () => undefined),
}));
vi.mock("../adapters", () => ({
  getAllChannelCredentialStatus: vi.fn(() => ({
    postiz_x: { configured: true, missing: [] },
    postiz_linkedin: { configured: true, missing: [] },
    bluesky: { configured: false, missing: ["BLUESKY_HANDLE", "BLUESKY_APP_PASSWORD"] },
    devto: { configured: true, missing: [] },
    email: { configured: true, missing: [] },
  })),
}));
vi.mock("../queue-repository", () => ({
  getQueueCounts: vi.fn(async () => ({ queued: 6, published: 3, failed: 1, skipped: 2, next: null })),
  listQueue: vi.fn(async () => [
    {
      id: "q1",
      channel: "bluesky",
      hookStyle: "pain_stat",
      scheduledAt: "2026-12-08T13:00:00.000Z",
      payload: { label: "Invoice <Chaser> & co", utmUrl: "https://x/?a=1&b_c=2" },
    },
  ]),
}));

import { DEFAULT_OUTREACH_CONFIG } from "../types";
import {
  formatOutreachQueue,
  handleOutreachAction,
  handleOutreachCommand,
  outreachKeyboard,
} from "../telegram-controls";

beforeEach(() => {
  sent.length = 0;
  config = { ...DEFAULT_OUTREACH_CONFIG };
});

describe("handleOutreachAction", () => {
  it("ignores actions that are not outreach actions", async () => {
    expect(await handleOutreachAction("menu:team", 1)).toBe(false);
    expect(await handleOutreachAction("or:bogus", 1)).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("or:pause flips the shared pause flag and confirms with a Resume button", async () => {
    expect(await handleOutreachAction("or:pause", 42)).toBe(true);
    expect(config.paused).toBe(true);
    expect(sent[0].options?.chatId).toBe(42);
    expect(sent[0].text).toContain("<b>Outreach paused.</b>");
    expect(sent[0].options?.replyMarkup?.inline_keyboard[0][0].callback_data).toBe("or:resume");
  });

  it("or:resume clears the pause flag and offers Pause again", async () => {
    config = { ...config, paused: true };
    await handleOutreachAction("or:resume", 42);
    expect(config.paused).toBe(false);
    expect(sent[0].options?.replyMarkup?.inline_keyboard[0][0].callback_data).toBe("or:pause");
  });

  it("or:status reports state, worker, queue counts, credential gaps and weights as HTML", async () => {
    await handleOutreachAction("or:status", 7);
    const text = sent[0].text;
    expect(text).toContain("ACTIVE");
    expect(text).toContain("Worker: online");
    expect(text).toContain("6 queued");
    expect(text).toContain("3 published");
    expect(text).toContain("missing BLUESKY_HANDLE, BLUESKY_APP_PASSWORD");
    expect(text).toContain("Pain stat");
    expect(text).not.toMatch(/\*\*/);
  });

  it("or:queue lists upcoming posts with escaped labels (UTM underscores stay safe)", async () => {
    await handleOutreachAction("or:queue", 7);
    const text = sent[0].text;
    expect(text).toContain("Bluesky");
    expect(text).toContain("Invoice &lt;Chaser&gt; &amp; co");
    expect(text).not.toContain("<Chaser>");
  });
});

describe("handleOutreachCommand", () => {
  it("defaults to status and accepts pause/resume/queue", async () => {
    await handleOutreachCommand([], 1);
    expect(sent[0].text).toContain("Outreach Team");
    await handleOutreachCommand(["pause"], 1);
    expect(config.paused).toBe(true);
    await handleOutreachCommand(["resume"], 1);
    expect(config.paused).toBe(false);
    await handleOutreachCommand(["queue"], 1);
    expect(sent[sent.length - 1].text).toContain("Outreach queue");
  });

  it("prints usage for an unknown subcommand without changing anything", async () => {
    await handleOutreachCommand(["nuke"], 1);
    expect(sent[0].text).toContain("/outreach [status|pause|resume|queue]");
    expect(config.paused).toBe(false);
  });
});

describe("formatters", () => {
  it("shows an empty-queue message", () => {
    expect(formatOutreachQueue([])).toContain("Nothing queued");
  });

  it("keyboard always links to the console and toggles pause/resume", () => {
    const kb = outreachKeyboard(true).inline_keyboard;
    expect(kb[0][0].callback_data).toBe("or:resume");
    expect(kb[kb.length - 1][0]).toMatchObject({ url: "https://www.getsourced.dev/admin/outreach" });
  });
});
