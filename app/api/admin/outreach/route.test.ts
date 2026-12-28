import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn();
const overviewMock = vi.fn();
const updateConfigMock = vi.fn();
const updateRuntimeMock = vi.fn();
const logMock = vi.fn();
const cancelMock = vi.fn();
const retryMock = vi.fn();
const publishNowMock = vi.fn();

vi.mock("@/lib/auth/require-admin", () => ({ requireAdmin: () => requireAdminMock() }));
vi.mock("@/lib/outreach/overview", () => ({ getOutreachOverview: () => overviewMock() }));
vi.mock("@/lib/outreach/config", () => ({
  updateOutreachConfig: (mutator: unknown) => updateConfigMock(mutator),
  updateOutreachRuntime: (mutator: unknown) => updateRuntimeMock(mutator),
  logOutreachActivity: (entry: unknown) => logMock(entry),
}));
vi.mock("@/lib/outreach/queue-repository", () => ({
  cancelItem: (id: string) => cancelMock(id),
  retryItem: (id: string) => retryMock(id),
  publishItemNow: (id: string) => publishNowMock(id),
}));

import { DEFAULT_OUTREACH_CONFIG } from "@/lib/outreach/types";
import { GET, POST } from "./route";

const OVERVIEW = { config: { paused: false }, worker: { online: true } };

function post(body: unknown): Request {
  return new Request("http://localhost/api/admin/outreach", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ ok: true });
  overviewMock.mockResolvedValue(OVERVIEW);
  updateConfigMock.mockResolvedValue(DEFAULT_OUTREACH_CONFIG);
  updateRuntimeMock.mockResolvedValue({});
  cancelMock.mockResolvedValue(true);
  retryMock.mockResolvedValue(true);
  publishNowMock.mockResolvedValue(true);
});

describe("admin gate", () => {
  it("returns 401 / 403 and never touches data for non-admins", async () => {
    requireAdminMock.mockResolvedValueOnce({ ok: false, status: 401 });
    expect((await GET()).status).toBe(401);
    requireAdminMock.mockResolvedValueOnce({ ok: false, status: 403 });
    const res = await POST(post({ action: "toggle_pause", paused: true }));
    expect(res.status).toBe(403);
    expect(updateConfigMock).not.toHaveBeenCalled();
    expect(overviewMock).not.toHaveBeenCalled();
  });
});

describe("GET", () => {
  it("returns the overview", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(OVERVIEW);
  });

  it("maps failures to 502", async () => {
    overviewMock.mockRejectedValueOnce(new Error("db down"));
    const res = await GET();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "db down" });
  });
});

describe("POST", () => {
  it("rejects bad JSON, unknown actions and missing fields", async () => {
    expect((await POST(post("{nope"))).status).toBe(400);
    expect((await POST(post({ action: "explode" }))).status).toBe(400);
    expect((await POST(post({ action: "toggle_pause" }))).status).toBe(400);
    expect((await POST(post({ action: "update_config" }))).status).toBe(400);
    expect((await POST(post({ action: "cancel_item" }))).status).toBe(400);
  });

  it("toggle_pause updates the shared config, logs it, and returns a fresh overview", async () => {
    const res = await POST(post({ action: "toggle_pause", paused: true }));
    expect(res.status).toBe(200);
    const mutator = updateConfigMock.mock.calls[0][0] as (c: typeof DEFAULT_OUTREACH_CONFIG) => typeof DEFAULT_OUTREACH_CONFIG;
    expect(mutator(DEFAULT_OUTREACH_CONFIG).paused).toBe(true);
    expect(logMock).toHaveBeenCalledWith(expect.objectContaining({ level: "warn" }));
    expect((await res.json()).overview).toEqual(OVERVIEW);
  });

  it("update_config merges only valid fields", async () => {
    await POST(
      post({
        action: "update_config",
        patch: {
          quietHoursUtc: { start: 1, end: "x" },
          dailyCapsByChannel: { postiz_x: 9, bogus: 5 },
          enabledChannels: ["bluesky", "myspace"],
          pulsePostsPerDay: 2,
          paused: true,
        },
      }),
    );
    const mutator = updateConfigMock.mock.calls[0][0] as (c: typeof DEFAULT_OUTREACH_CONFIG) => typeof DEFAULT_OUTREACH_CONFIG;
    const next = mutator(DEFAULT_OUTREACH_CONFIG);
    expect(next.quietHoursUtc).toEqual({ start: 1, end: DEFAULT_OUTREACH_CONFIG.quietHoursUtc.end });
    expect(next.dailyCapsByChannel.postiz_x).toBe(9);
    expect(next.dailyCapsByChannel.bluesky).toBe(DEFAULT_OUTREACH_CONFIG.dailyCapsByChannel.bluesky);
    expect(next.enabledChannels).toEqual(["bluesky"]);
    expect(next.pulsePostsPerDay).toBe(2);
    expect(next.paused).toBe(false); // pause has its own action, never via patch
  });

  it("cancel / retry / publish_now call the repository and 409 when the row is not eligible", async () => {
    expect((await POST(post({ action: "cancel_item", id: "q1" }))).status).toBe(200);
    expect(cancelMock).toHaveBeenCalledWith("q1");
    expect((await POST(post({ action: "retry_item", id: "q2" }))).status).toBe(200);
    expect(retryMock).toHaveBeenCalledWith("q2");
    expect((await POST(post({ action: "publish_now", id: "q3" }))).status).toBe(200);
    expect(publishNowMock).toHaveBeenCalledWith("q3");

    cancelMock.mockResolvedValueOnce(false);
    const res = await POST(post({ action: "cancel_item", id: "q9" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("queued");
  });

  it("publish_now warns when outreach is paused or the worker is offline", async () => {
    overviewMock.mockResolvedValue({ config: { paused: true }, worker: { online: true } });
    expect((await (await POST(post({ action: "publish_now", id: "q1" }))).json()).notice).toContain("paused");
    overviewMock.mockResolvedValue({ config: { paused: false }, worker: { online: false } });
    expect((await (await POST(post({ action: "publish_now", id: "q1" }))).json()).notice).toContain("offline");
  });

  it("trigger_* stamps a run-now flag for the right agent instead of running it inline", async () => {
    for (const [action, agent] of [
      ["trigger_strategist", "outreach_strategist"],
      ["trigger_pulse", "outreach_pulse"],
      ["trigger_analyst", "outreach_analyst"],
    ] as const) {
      updateRuntimeMock.mockClear();
      const res = await POST(post({ action }));
      expect(res.status).toBe(200);
      const mutator = updateRuntimeMock.mock.calls[0][0] as (r: { runNowRequests: Record<string, string> }) => {
        runNowRequests: Record<string, string>;
      };
      const next = mutator({ runNowRequests: { outreach_analyst: "old" } });
      expect(next.runNowRequests[agent]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
  });

  it("maps repository failures to 502", async () => {
    cancelMock.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(post({ action: "cancel_item", id: "q1" }));
    expect(res.status).toBe(502);
  });
});
