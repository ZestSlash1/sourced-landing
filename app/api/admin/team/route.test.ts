import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig, createDefaultRuntime, type TeamSnapshot } from "@/lib/agents/types";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/auth/require-admin", () => ({
  requireAdmin: vi.fn(),
}));

const mockSnapshot: TeamSnapshot = {
  config: createDefaultConfig(),
  runtime: createDefaultRuntime(),
  recentPacks: [],
  workerOnline: true,
  telegramConfigured: true,
};

vi.mock("@/lib/agents/crew-runners", () => ({
  sendStudioPulseNow: vi.fn(async () => true),
}));

vi.mock("@/lib/agents/state-store", () => ({
  getTeamSnapshot: vi.fn(async () => mockSnapshot),
  updateAgentConfig: vi.fn(async (mutator: (prev: TeamSnapshot["config"]) => TeamSnapshot["config"]) => {
    mockSnapshot.config = mutator(mockSnapshot.config);
    return mockSnapshot.config;
  }),
}));

import { GET, POST } from "./route";
import { requireAdmin } from "@/lib/auth/require-admin";

function post(body: unknown): Request {
  return new Request("http://localhost/api/admin/team", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("/api/admin/team", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireAdmin).mockResolvedValue({ ok: true });
    mockSnapshot.config = createDefaultConfig();
  });

  it("rejects non-admins on GET and POST", async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ ok: false, status: 403 });
    expect((await GET()).status).toBe(403);
    expect((await POST(post({ action: "set_autopilot", enabled: false }))).status).toBe(403);
  });

  it("returns team snapshot on GET", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = (await res.json()) as TeamSnapshot;
    expect(json.workerOnline).toBe(true);
    expect(json.config.agents.scout.enabled).toBe(true);
  });

  it("toggles autopilot, updates agent cadence, and queues run_now", async () => {
    const resAuto = await POST(post({ action: "set_autopilot", enabled: false }));
    expect(resAuto.status).toBe(200);
    expect(((await resAuto.json()) as TeamSnapshot).config.autopilotEnabled).toBe(false);

    const resUpd = await POST(post({ action: "update_agent", agentId: "triage", enabled: false, intervalSec: 600 }));
    expect(resUpd.status).toBe(200);
    const updJson = (await resUpd.json()) as TeamSnapshot;
    expect(updJson.config.agents.triage.enabled).toBe(false);
    expect(updJson.config.agents.triage.intervalSec).toBe(600);

    const resRun = await POST(post({ action: "run_now", agentId: "arbiter" }));
    expect(resRun.status).toBe(200);
    const runJson = (await resRun.json()) as TeamSnapshot;
    expect(typeof runJson.config.runNowRequests.arbiter).toBe("string");

    const resPulse = await POST(post({ action: "send_pulse" }));
    expect(resPulse.status).toBe(200);
    const pulseJson = (await resPulse.json()) as TeamSnapshot & { pulseSent: boolean };
    expect(pulseJson.pulseSent).toBe(true);
  });

  it("returns 400 for invalid payloads", async () => {
    expect((await POST(post({ action: "unknown" }))).status).toBe(400);
    expect((await POST(post({ action: "run_now", agentId: "invalid-agent" }))).status).toBe(400);
    expect((await POST(post({ action: "update_agent", agentId: "scout" }))).status).toBe(400);
  });
});
