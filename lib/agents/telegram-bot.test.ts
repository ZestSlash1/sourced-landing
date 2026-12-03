import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig, createDefaultRuntime, type TeamSnapshot } from "./types";

vi.mock("server-only", () => ({}));

const mockSnapshot: TeamSnapshot = {
  config: createDefaultConfig(),
  runtime: createDefaultRuntime(),
  recentPacks: [],
  workerOnline: true,
  telegramConfigured: true,
};

vi.mock("./state-store", () => ({
  getTeamSnapshot: vi.fn(async () => mockSnapshot),
  getDistributionPacks: vi.fn(async () => mockSnapshot.recentPacks),
  updateAgentConfig: vi.fn(async (mutator: (prev: TeamSnapshot["config"]) => TeamSnapshot["config"]) => {
    mockSnapshot.config = mutator(mockSnapshot.config);
    return mockSnapshot.config;
  }),
}));

vi.mock("./crew-runners", () => ({
  sendStudioPulseNow: vi.fn(async () => true),
}));

vi.mock("@/lib/idea-drops/repository", () => ({
  listPendingReviewIdeas: vi.fn(async () => []),
  getIdeaById: vi.fn(async (id: string) =>
    id === "idea-1"
      ? {
          id: "idea-1",
          slug: "stripe-sync",
          title: "Stripe Sync",
          category: "Fintech",
          demandScore: 85,
          tags: [],
          publishedAt: "2026-12-01T00:00:00Z",
          tier: "free",
          problem: { summary: "S", whoFeelsIt: "W" },
          evidence: [],
          whyNow: "N",
          buildBrief: { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] },
          matchedApis: [],
          launchStack: [],
          agentPrompts: { claudeCode: "", cursorWindsurf: "", v0Bolt: "" },
          difficulty: { soloWeekendProject: true, estimatedHours: 10, skillFloor: "beginner" },
          status: "pending_review",
        }
      : null,
  ),
  upsertIdeaDrop: vi.fn(async (idea: Record<string, unknown>) => ({ ...idea, status: "published" })),
}));

import { upsertIdeaDrop } from "@/lib/idea-drops/repository";
import { sendStudioPulseNow } from "./crew-runners";
import { handleTelegramUpdate, isAuthorizedTelegramUser } from "./telegram-bot";

describe("telegram-bot", () => {
  const origToken = process.env.SOURCED_TELEGRAM_BOT_TOKEN;
  const origUid = process.env.TELEGRAM_ALLOWED_USER_ID;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSnapshot.config = createDefaultConfig();
    process.env.SOURCED_TELEGRAM_BOT_TOKEN = "123:test";
    process.env.TELEGRAM_ALLOWED_USER_ID = "777777";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (origToken === undefined) delete process.env.SOURCED_TELEGRAM_BOT_TOKEN;
    else process.env.SOURCED_TELEGRAM_BOT_TOKEN = origToken;
    if (origUid === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID;
    else process.env.TELEGRAM_ALLOWED_USER_ID = origUid;
  });

  it("enforces fail-closed single-user authorization", () => {
    expect(isAuthorizedTelegramUser(777777, 777777)).toBe(true);
    expect(isAuthorizedTelegramUser(123456, 777777)).toBe(false);
    expect(isAuthorizedTelegramUser(undefined, 777777)).toBe(false);
    expect(isAuthorizedTelegramUser(777777, undefined)).toBe(false);
    expect(isAuthorizedTelegramUser(0, 0)).toBe(false);
  });

  it("ignores unauthorized /team commands without calling Telegram sendMessage", async () => {
    await handleTelegramUpdate({
      update_id: 1,
      message: { message_id: 1, from: { id: 111111 }, chat: { id: 111111 }, text: "/team" },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("handles /team, /pulse, and /autopilot off from the authorized owner", async () => {
    await handleTelegramUpdate({
      update_id: 2,
      message: { message_id: 2, from: { id: 777777 }, chat: { id: 777777 }, text: "/team" },
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);

    await handleTelegramUpdate({
      update_id: 3,
      message: { message_id: 3, from: { id: 777777 }, chat: { id: 777777 }, text: "/pulse" },
    });
    expect(sendStudioPulseNow).toHaveBeenCalledWith(777777);

    await handleTelegramUpdate({
      update_id: 4,
      message: { message_id: 4, from: { id: 777777 }, chat: { id: 777777 }, text: "/autopilot off" },
    });
    expect(mockSnapshot.config.autopilotEnabled).toBe(false);
  });

  it("handles agent_run and drop publish callbacks", async () => {
    await handleTelegramUpdate({
      update_id: 5,
      callback_query: {
        id: "cb-1",
        from: { id: 777777 },
        message: { chat: { id: 777777 } },
        data: "agent_run:arbiter",
      },
    });
    expect(typeof mockSnapshot.config.runNowRequests.arbiter).toBe("string");

    await handleTelegramUpdate({
      update_id: 6,
      callback_query: {
        id: "cb-2",
        from: { id: 777777 },
        message: { chat: { id: 777777 } },
        data: "dp:p:idea-1",
      },
    });
    expect(upsertIdeaDrop).toHaveBeenCalledWith(expect.objectContaining({ id: "idea-1", status: "published" }));
  });
});
