import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IdeaDrop } from "@/types/idea-drop";

const requireAdminMock = vi.fn();
const getTelegramStudioStateMock = vi.fn();
const getIdeaByIdMock = vi.fn();
const upsertIdeaDropMock = vi.fn();
const getDistributionPacksMock = vi.fn();
const upsertDistributionPackMock = vi.fn();
const publishAndRecordChannelsMock = vi.fn();
const sendTelegramMessageMock = vi.fn();
const getTelegramCredentialsMock = vi.fn();

vi.mock("@/lib/auth/require-admin", () => ({
  requireAdmin: () => requireAdminMock(),
}));

vi.mock("@/lib/agents/telegram-studio", () => ({
  getTelegramStudioState: () => getTelegramStudioStateMock(),
}));

vi.mock("@/lib/idea-drops/repository", () => ({
  getIdeaById: (id: string) => getIdeaByIdMock(id),
  upsertIdeaDrop: (idea: IdeaDrop) => upsertIdeaDropMock(idea),
}));

vi.mock("@/lib/agents/state-store", () => ({
  getDistributionPacks: () => getDistributionPacksMock(),
  upsertDistributionPack: (pack: unknown) => upsertDistributionPackMock(pack),
}));

vi.mock("@/lib/agents/publishers/events", () => ({
  publishAndRecordChannels: (params: unknown) => publishAndRecordChannelsMock(params),
}));

vi.mock("@/lib/agents/telegram-reporter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agents/telegram-reporter")>();
  return {
    ...actual,
    getTelegramCredentials: () => getTelegramCredentialsMock(),
    sendTelegramMessage: (...args: unknown[]) => sendTelegramMessageMock(...args),
  };
});

import { GET, POST } from "./route";

function sampleIdea(): IdeaDrop {
  return {
    id: "idea-1",
    slug: "stripe-sync",
    title: "Stripe Sync",
    category: "Fintech Ops",
    demandScore: 86,
    tags: ["stripe"],
    publishedAt: "2026-12-01T00:00:00Z",
    tier: "free",
    problem: { summary: "Payout sync breaks", whoFeelsIt: "Bookkeepers" },
    evidence: [
      { platform: "github", quote: "Broken sync", url: "https://github.com/1", date: "2026-12-01" },
    ],
    whyNow: "API change",
    buildBrief: { coreLoop: ["Sync"], mvpScope: ["Webhook"], explicitlyCut: ["ERP"], dataModel: [] },
    matchedApis: [],
    launchStack: [],
    agentPrompts: { claudeCode: "", cursorWindsurf: "", v0Bolt: "" },
    difficulty: { soloWeekendProject: true, estimatedHours: 12, skillFloor: "intermediate" },
    status: "pending_review",
  };
}

describe("/api/admin/telegram", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdminMock.mockResolvedValue({ ok: true, user: { id: "admin-1" } });
    getIdeaByIdMock.mockResolvedValue(sampleIdea());
    getDistributionPacksMock.mockResolvedValue([]);
    upsertDistributionPackMock.mockImplementation(async (p: unknown) => p);
    getTelegramCredentialsMock.mockReturnValue({ token: "123:abc", chatId: 777777 });
    sendTelegramMessageMock.mockResolvedValue(true);
    publishAndRecordChannelsMock.mockResolvedValue({
      results: [{ channel: "telegram", status: "published", externalUrl: "https://t.me/getsourced/1" }],
      newlyPublishedChannels: ["telegram"],
      allPublishedChannels: ["telegram"],
      externalUrls: { telegram: "https://t.me/getsourced/1" },
    });
  });

  it("rejects unauthenticated GET requests", async () => {
    requireAdminMock.mockResolvedValueOnce({ ok: false, status: 401 });
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns studio state on authenticated GET", async () => {
    getTelegramStudioStateMock.mockResolvedValueOnce({ botConfigured: true, pendingDrops: [] });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ botConfigured: true, pendingDrops: [] });
  });

  it("sends test DM with inline CTA button", async () => {
    const req = new Request("http://localhost/api/admin/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "test_dm", ideaId: "idea-1" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(sendTelegramMessageMock).toHaveBeenCalledTimes(1);
  });

  it("dispatches to a specific channel and generates pack if missing", async () => {
    const req = new Request("http://localhost/api/admin/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "dispatch_channel", ideaId: "idea-1", channel: "telegram" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(upsertDistributionPackMock).toHaveBeenCalledTimes(1);
    expect(publishAndRecordChannelsMock).toHaveBeenCalledWith(
      expect.objectContaining({ channels: ["telegram"], force: true }),
    );
  });
});
