import { NextResponse } from "next/server";
import { sendStudioPulseNow } from "@/lib/agents/crew-runners";
import { getTeamSnapshot, updateAgentConfig } from "@/lib/agents/state-store";
import { isAgentId } from "@/lib/agents/types";
import { requireAdmin } from "@/lib/auth/require-admin";
import {
  enqueueOracleCommand,
  getOracleTelemetry,
  getPendingOracleCommands,
} from "@/lib/oracle/store";
import {
  ALLOWED_PM2_APPS,
  CONTROLLABLE_SYSTEMD_UNITS,
  isValidContainerName,
  isValidModelName,
} from "@/lib/oracle/types";

export const dynamic = "force-dynamic";

async function adminGate(): Promise<NextResponse | null> {
  const check = await requireAdmin();
  if (check.ok === false) {
    return NextResponse.json(
      { error: check.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: check.status },
    );
  }
  return null;
}

async function buildPayload() {
  const [telemetry, pendingCommands, teamSnapshot] = await Promise.all([
    getOracleTelemetry(),
    getPendingOracleCommands(),
    getTeamSnapshot(),
  ]);
  return { telemetry, pendingCommands, teamSnapshot };
}

export async function GET() {
  const denied = await adminGate();
  if (denied) return denied;

  try {
    return NextResponse.json(await buildPayload());
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 },
    );
  }
}

export async function POST(request: Request) {
  const denied = await adminGate();
  if (denied) return denied;

  let body: {
    action?: unknown;
    kind?: unknown;
    target?: unknown;
    op?: unknown;
    enabled?: unknown;
    agentId?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    if (body.action === "refresh_now") {
      const queued = await enqueueOracleCommand({
        kind: "host",
        target: "zebi-sg-01",
        action: "refresh",
        requestedBy: "admin",
      });
      return NextResponse.json({ ...(await buildPayload()), queued });
    }

    if (body.action === "pm2_action") {
      const target = String(body.target ?? "");
      const op = String(body.op ?? "");
      if (!ALLOWED_PM2_APPS.has(target) || !["restart", "stop", "start", "logs"].includes(op)) {
        return NextResponse.json({ error: "Invalid PM2 target or operation" }, { status: 400 });
      }
      const queued = await enqueueOracleCommand({
        kind: "pm2",
        target,
        action: op,
        requestedBy: "admin",
      });
      return NextResponse.json({ ...(await buildPayload()), queued });
    }

    if (body.action === "systemd_action") {
      const target = String(body.target ?? "");
      const op = String(body.op ?? "");
      if (
        !CONTROLLABLE_SYSTEMD_UNITS.has(target) ||
        !["start", "stop", "restart", "status"].includes(op)
      ) {
        return NextResponse.json({ error: "Invalid or protected systemd unit" }, { status: 400 });
      }
      const queued = await enqueueOracleCommand({
        kind: "systemd",
        target,
        action: op,
        requestedBy: "admin",
      });
      return NextResponse.json({ ...(await buildPayload()), queued });
    }

    if (body.action === "docker_action") {
      const op = String(body.op ?? "");
      if (!isValidContainerName(body.target) || !["start", "stop", "restart", "logs"].includes(op)) {
        return NextResponse.json({ error: "Invalid Docker container or operation" }, { status: 400 });
      }
      const queued = await enqueueOracleCommand({
        kind: "docker",
        target: body.target,
        action: op,
        requestedBy: "admin",
      });
      return NextResponse.json({ ...(await buildPayload()), queued });
    }

    if (body.action === "ollama_action") {
      const op = String(body.op ?? "");
      if (!isValidModelName(body.target) || !["pull", "unload"].includes(op)) {
        return NextResponse.json({ error: "Invalid Ollama model or operation" }, { status: 400 });
      }
      const queued = await enqueueOracleCommand({
        kind: "ollama",
        target: body.target,
        action: op,
        requestedBy: "admin",
      });
      return NextResponse.json({ ...(await buildPayload()), queued });
    }

    if (body.action === "host_action") {
      const op = String(body.op ?? "");
      if (!["df", "free", "refresh"].includes(op)) {
        return NextResponse.json({ error: "Invalid host diagnostic action" }, { status: 400 });
      }
      const queued = await enqueueOracleCommand({
        kind: "host",
        target: "zebi-sg-01",
        action: op,
        requestedBy: "admin",
      });
      return NextResponse.json({ ...(await buildPayload()), queued });
    }

    if (body.action === "toggle_autopilot" && typeof body.enabled === "boolean") {
      const enabled = body.enabled;
      await updateAgentConfig((prev) => ({ ...prev, autopilotEnabled: enabled }));
      return NextResponse.json(await buildPayload());
    }

    if (body.action === "toggle_quiet_alerts" && typeof body.enabled === "boolean") {
      const quietAlerts = body.enabled;
      await updateAgentConfig((prev) => ({ ...prev, quietAlerts }));
      return NextResponse.json(await buildPayload());
    }

    if (body.action === "send_pulse") {
      const pulseSent = await sendStudioPulseNow();
      return NextResponse.json({ ...(await buildPayload()), pulseSent });
    }

    if (body.action === "run_agent" && isAgentId(body.agentId)) {
      const agentId = body.agentId;
      await updateAgentConfig((prev) => ({
        ...prev,
        runNowRequests: {
          ...prev.runNowRequests,
          [agentId]: new Date().toISOString(),
        },
      }));
      return NextResponse.json(await buildPayload());
    }

    return NextResponse.json({ error: "Invalid action or parameters" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 },
    );
  }
}
