import { NextResponse } from "next/server";
import { generateDistributionPack } from "@/lib/agents/distribution-generator";
import { publishAndRecordChannels } from "@/lib/agents/publishers/events";
import { buildTelegramChannelPayload } from "@/lib/agents/publishers/telegram";
import { PUBLISH_CHANNELS, type PublishChannel } from "@/lib/agents/publishers/types";
import { getDistributionPacks, upsertDistributionPack } from "@/lib/agents/state-store";
import { getTelegramCredentials, sendTelegramMessage } from "@/lib/agents/telegram-reporter";
import { getTelegramStudioState } from "@/lib/agents/telegram-studio";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getIdeaById, upsertIdeaDrop } from "@/lib/idea-drops/repository";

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
    return NextResponse.json(await getTelegramStudioState());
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
    ideaId?: unknown;
    channel?: unknown;
    customText?: unknown;
    featured?: unknown;
    force?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const ideaId = typeof body.ideaId === "string" ? body.ideaId.trim() : "";
  if (!ideaId) {
    return NextResponse.json({ error: "ideaId is required" }, { status: 400 });
  }

  const customText = typeof body.customText === "string" ? body.customText : undefined;

  try {
    const idea = await getIdeaById(ideaId);
    if (!idea) {
      return NextResponse.json({ error: "Drop not found" }, { status: 404 });
    }

    if (body.action === "test_dm") {
      const creds = getTelegramCredentials();
      if (!creds) {
        return NextResponse.json(
          { error: "Telegram bot credentials (SOURCED_TELEGRAM_BOT_TOKEN / allowed user ID) are not configured" },
          { status: 400 },
        );
      }
      const payload = buildTelegramChannelPayload(idea, customText);
      const ok = await sendTelegramMessage(payload.text, {
        chatId: creds.chatId,
        replyMarkup: {
          inline_keyboard: [[{ text: payload.ctaLabel, url: payload.ctaUrl }]],
        },
      });
      if (!ok) {
        return NextResponse.json({ error: "Failed to deliver test DM to Telegram" }, { status: 502 });
      }
      return NextResponse.json({ ok: true, sentTo: "admin_dm" });
    }

    if (body.action === "publish_drop") {
      const updated = await upsertIdeaDrop({
        ...idea,
        status: "published",
        publishedAt: idea.publishedAt || new Date().toISOString(),
        ...(typeof body.featured === "boolean" ? { featured: body.featured } : {}),
      });
      return NextResponse.json({
        ok: updated.status === "published",
        idea: updated,
        heldByGate: updated.status !== "published",
      });
    }

    if (body.action === "dispatch_channel" || body.action === "dispatch_all") {
      const channel =
        body.action === "dispatch_channel" &&
        typeof body.channel === "string" &&
        PUBLISH_CHANNELS.includes(body.channel as PublishChannel)
          ? (body.channel as PublishChannel)
          : null;

      if (body.action === "dispatch_channel" && !channel) {
        return NextResponse.json({ error: "Invalid publish channel" }, { status: 400 });
      }

      const packs = await getDistributionPacks();
      let pack = packs.find((p) => p.ideaId === idea.id);
      if (!pack) {
        pack = await generateDistributionPack(idea);
        await upsertDistributionPack(pack);
      }

      const out = await publishAndRecordChannels({
        idea,
        pack,
        ...(channel ? { channels: [channel], force: body.force !== false } : { force: Boolean(body.force) }),
        ...(customText ? { customTelegramText: customText } : {}),
      });

      return NextResponse.json({
        ok: true,
        pack,
        ...out,
      });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 },
    );
  }
}
