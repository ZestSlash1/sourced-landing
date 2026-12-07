import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/require-admin";
import {
  logOutreachActivity,
  updateOutreachConfig,
  updateOutreachRuntime,
} from "@/lib/outreach/config";
import { getOutreachOverview } from "@/lib/outreach/overview";
import { cancelItem, publishItemNow, retryItem } from "@/lib/outreach/queue-repository";
import {
  OUTREACH_CHANNELS,
  isOutreachChannel,
  type OutreachAgentId,
  type OutreachConfig,
} from "@/lib/outreach/types";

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

/**
 * The LLM only runs on falcon, so "Run now" never runs an agent inside this
 * request: it stamps a flag the outreach worker consumes on its next wake-up
 * (within ~10s while idle).
 */
const TRIGGER_ACTIONS: Record<string, OutreachAgentId> = {
  trigger_strategist: "outreach_strategist",
  trigger_pulse: "outreach_pulse",
  trigger_analyst: "outreach_analyst",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Applies an `update_config` patch field by field so one bad field can't wipe the rest. */
function applyConfigPatch(prev: OutreachConfig, patch: Record<string, unknown>): OutreachConfig {
  const next: OutreachConfig = {
    ...prev,
    quietHoursUtc: { ...prev.quietHoursUtc },
    dailyCapsByChannel: { ...prev.dailyCapsByChannel },
    enabledChannels: [...prev.enabledChannels],
  };

  if (isRecord(patch.quietHoursUtc)) {
    const { start, end } = patch.quietHoursUtc;
    if (typeof start === "number") next.quietHoursUtc.start = start;
    if (typeof end === "number") next.quietHoursUtc.end = end;
  }
  if (isRecord(patch.dailyCapsByChannel)) {
    for (const channel of OUTREACH_CHANNELS) {
      const cap = patch.dailyCapsByChannel[channel];
      if (typeof cap === "number") next.dailyCapsByChannel[channel] = cap;
    }
  }
  if (Array.isArray(patch.enabledChannels)) {
    next.enabledChannels = patch.enabledChannels.filter(isOutreachChannel);
  }
  if (typeof patch.pulsePostsPerDay === "number") next.pulsePostsPerDay = patch.pulsePostsPerDay;
  if (typeof patch.digestWeekdayUtc === "number") next.digestWeekdayUtc = patch.digestWeekdayUtc;
  return next; // updateOutreachConfig clamps every field to its legal range
}

export async function GET() {
  const denied = await adminGate();
  if (denied) return denied;

  try {
    return NextResponse.json(await getOutreachOverview());
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const denied = await adminGate();
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!isRecord(parsed)) throw new Error("not an object");
    body = parsed;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "";
  const id = typeof body.id === "string" ? body.id.trim() : "";
  let notice: string | undefined;

  try {
    if (action === "toggle_pause") {
      if (typeof body.paused !== "boolean") {
        return NextResponse.json({ error: "paused (boolean) is required" }, { status: 400 });
      }
      const paused = body.paused;
      await updateOutreachConfig((prev) => ({ ...prev, paused }));
      await logOutreachActivity({
        agentId: "outreach_dispatcher",
        level: "warn",
        summary: paused ? "Outreach paused from the admin console" : "Outreach resumed from the admin console",
      });
    } else if (action === "update_config") {
      if (!isRecord(body.patch)) {
        return NextResponse.json({ error: "patch (object) is required" }, { status: 400 });
      }
      const patch = body.patch;
      await updateOutreachConfig((prev) => applyConfigPatch(prev, patch));
    } else if (action === "cancel_item" || action === "retry_item" || action === "publish_now") {
      if (!id || id.length > 64) {
        return NextResponse.json({ error: "id is required" }, { status: 400 });
      }
      const changed =
        action === "cancel_item" ? await cancelItem(id) : action === "retry_item" ? await retryItem(id) : await publishItemNow(id);
      if (!changed) {
        const why =
          action === "cancel_item"
            ? "Only queued posts can be cancelled"
            : action === "retry_item"
              ? "Only failed, skipped or cancelled posts can be retried"
              : "Only queued posts can be published now";
        return NextResponse.json({ error: why }, { status: 409 });
      }
      if (action !== "cancel_item") {
        const overview = await getOutreachOverview();
        if (overview.config.paused) notice = "Outreach is paused: this post goes out after you resume.";
        else if (!overview.worker.online) notice = "The outreach worker looks offline: the post goes out when it starts.";
      }
    } else if (TRIGGER_ACTIONS[action]) {
      const agent = TRIGGER_ACTIONS[action];
      await updateOutreachRuntime((prev) => ({
        ...prev,
        runNowRequests: { ...prev.runNowRequests, [agent]: new Date().toISOString() },
      }));
      notice = "Requested: the worker starts it within about 10 seconds (not while outreach is paused).";
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }

    return NextResponse.json({ ok: true, ...(notice ? { notice } : {}), overview: await getOutreachOverview() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
