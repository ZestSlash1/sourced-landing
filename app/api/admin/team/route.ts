import { NextResponse } from "next/server";
import { sendStudioPulseNow } from "@/lib/agents/crew-runners";
import { getTeamSnapshot, updateAgentConfig } from "@/lib/agents/state-store";
import { isAgentId } from "@/lib/agents/types";
import { requireAdmin } from "@/lib/auth/require-admin";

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

export async function GET() {
  const denied = await adminGate();
  if (denied) return denied;

  try {
    return NextResponse.json(await getTeamSnapshot());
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

  let body: { action?: unknown; agentId?: unknown; enabled?: unknown; intervalSec?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    if (body.action === "set_autopilot" && typeof body.enabled === "boolean") {
      const enabled = body.enabled;
      await updateAgentConfig((prev) => ({ ...prev, autopilotEnabled: enabled }));
      return NextResponse.json(await getTeamSnapshot());
    }

    if (body.action === "update_agent" && isAgentId(body.agentId)) {
      const agentId = body.agentId;
      const hasEnabled = typeof body.enabled === "boolean";
      const hasInterval = typeof body.intervalSec === "number" && Number.isFinite(body.intervalSec);
      if (!hasEnabled && !hasInterval) {
        return NextResponse.json({ error: "Provide enabled or intervalSec" }, { status: 400 });
      }
      await updateAgentConfig((prev) => {
        const cur = prev.agents[agentId];
        return {
          ...prev,
          agents: {
            ...prev.agents,
            [agentId]: {
              enabled: hasEnabled ? (body.enabled as boolean) : cur.enabled,
              intervalSec: hasInterval
                ? Math.max(60, Math.min(86_400, Math.round(body.intervalSec as number)))
                : cur.intervalSec,
            },
          },
        };
      });
      return NextResponse.json(await getTeamSnapshot());
    }

    if (body.action === "run_now" && isAgentId(body.agentId)) {
      const agentId = body.agentId;
      await updateAgentConfig((prev) => ({
        ...prev,
        runNowRequests: {
          ...prev.runNowRequests,
          [agentId]: new Date().toISOString(),
        },
      }));
      return NextResponse.json(await getTeamSnapshot());
    }

    if (body.action === "send_pulse") {
      const pulseSent = await sendStudioPulseNow();
      return NextResponse.json({ ...(await getTeamSnapshot()), pulseSent });
    }

    return NextResponse.json({ error: "Invalid action or parameters" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 },
    );
  }
}
