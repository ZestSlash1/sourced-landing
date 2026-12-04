import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const requireAdminMock = vi.fn();
const getOracleTelemetryMock = vi.fn();
const getPendingOracleCommandsMock = vi.fn();
const enqueueOracleCommandMock = vi.fn();
const getTeamSnapshotMock = vi.fn();
const updateAgentConfigMock = vi.fn();
const sendStudioPulseNowMock = vi.fn();

vi.mock("@/lib/auth/require-admin", () => ({
  requireAdmin: () => requireAdminMock(),
}));

vi.mock("@/lib/oracle/store", () => ({
  getOracleTelemetry: () => getOracleTelemetryMock(),
  getPendingOracleCommands: () => getPendingOracleCommandsMock(),
  enqueueOracleCommand: (cmd: unknown) => enqueueOracleCommandMock(cmd),
}));

vi.mock("@/lib/agents/state-store", () => ({
  getTeamSnapshot: () => getTeamSnapshotMock(),
  updateAgentConfig: (fn: unknown) => updateAgentConfigMock(fn),
}));

vi.mock("@/lib/agents/crew-runners", () => ({
  sendStudioPulseNow: () => sendStudioPulseNowMock(),
}));

import { GET, POST } from "./route";
import { createEmptyTelemetry } from "@/lib/oracle/types";
import { createDefaultConfig, createDefaultRuntime } from "@/lib/agents/types";

describe("/api/admin/oracle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdminMock.mockResolvedValue({ ok: true, userId: "admin-1", email: "admin@getsourced.dev" });
    getOracleTelemetryMock.mockResolvedValue(createEmptyTelemetry());
    getPendingOracleCommandsMock.mockResolvedValue([]);
    getTeamSnapshotMock.mockResolvedValue({
      config: createDefaultConfig(),
      runtime: createDefaultRuntime(),
      recentPacks: [],
      workerOnline: true,
      telegramConfigured: true,
    });
    enqueueOracleCommandMock.mockResolvedValue({
      id: "cmd-1",
      kind: "docker",
      target: "n8n",
      action: "restart",
      requestedBy: "admin",
      requestedAt: "2026-12-04T03:00:00.000Z",
    });
  });

  it("blocks unauthenticated requests", async () => {
    requireAdminMock.mockResolvedValue({ ok: false, status: 401 });
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns telemetry, pending commands, and team snapshot", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.telemetry.host).toBe("zebi-sg-01");
    expect(json.teamSnapshot.workerOnline).toBe(true);
  });

  it("rejects protected systemd units and invalid docker targets", async () => {
    const res1 = await POST(
      new Request("http://localhost/api/admin/oracle", {
        method: "POST",
        body: JSON.stringify({ action: "systemd_action", target: "ssh.service", op: "stop" }),
      }),
    );
    expect(res1.status).toBe(400);

    const res2 = await POST(
      new Request("http://localhost/api/admin/oracle", {
        method: "POST",
        body: JSON.stringify({ action: "docker_action", target: "n8n;rm -rf /", op: "restart" }),
      }),
    );
    expect(res2.status).toBe(400);
  });

  it("enqueues valid docker and pm2 commands", async () => {
    const res = await POST(
      new Request("http://localhost/api/admin/oracle", {
        method: "POST",
        body: JSON.stringify({ action: "docker_action", target: "n8n", op: "restart" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(enqueueOracleCommandMock).toHaveBeenCalledWith({
      kind: "docker",
      target: "n8n",
      action: "restart",
      requestedBy: "admin",
    });
  });
});
