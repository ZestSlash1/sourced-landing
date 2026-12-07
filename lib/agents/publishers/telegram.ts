import { buildUtmUrl } from "@/lib/agents/distribution-generator";
import { codeSafe, escMd, TELEGRAM_MAX_TEXT_LEN } from "@/lib/agents/telegram-reporter";
import type { IdeaDrop } from "@/types/idea-drop";
import type { PublishContext, PublishResult } from "./types";

export interface TelegramChannelPayload {
  text: string;
  ctaUrl: string;
  ctaLabel: string;
}

export function buildTelegramChannelPayload(idea: IdeaDrop, customText?: string): TelegramChannelPayload {
  const ctaUrl = buildUtmUrl(idea.slug, "telegram", "social");
  const ctaLabel = "Read Full Build Brief →";

  if (customText && customText.trim().length > 0) {
    const trimmed = customText.trim();
    return {
      text: trimmed.length > TELEGRAM_MAX_TEXT_LEN ? `${trimmed.slice(0, TELEGRAM_MAX_TEXT_LEN - 3)}...` : trimmed,
      ctaUrl,
      ctaLabel,
    };
  }

  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const platformLabel = platforms.length ? platforms.join(", ") : "developer forums";
  const mvpItems = idea.buildBrief.mvpScope.slice(0, 3);
  const topQuote = idea.evidence[0]?.quote?.trim();

  const lines = [
    `⚡ *NEW SOURCED BRIEF*  •  \`${codeSafe(idea.category)}\`  •  🎯 \`${idea.demandScore}/100\``,
    "",
    `*${escMd(idea.title)}*`,
    "",
    `${escMd(idea.problem.summary)}`,
    "",
    `👤 *Who feels it:* ${escMd(idea.problem.whoFeelsIt)}`,
    `📊 *Evidence:* \`${idea.evidence.length}\` verified signals across _${escMd(platformLabel)}_`,
  ];

  if (topQuote) {
    lines.push(`> _"${escMd(topQuote.slice(0, 180))}${topQuote.length > 180 ? "…" : ""}"_`);
  }

  if (mvpItems.length > 0) {
    lines.push("", "🛠️ *Weekend MVP Scope:*");
    for (const item of mvpItems) {
      lines.push(`• ${escMd(item)}`);
    }
  }

  lines.push("", `⏱️ *Build:* ~${idea.difficulty.estimatedHours}h · \`${codeSafe(idea.difficulty.skillFloor)}\``);

  const rawText = lines.join("\n");
  const text = rawText.length > TELEGRAM_MAX_TEXT_LEN ? `${rawText.slice(0, TELEGRAM_MAX_TEXT_LEN - 3)}...` : rawText;

  return { text, ctaUrl, ctaLabel };
}

function buildTelegramMessageLink(chatId: string, messageId?: number): string | undefined {
  if (!messageId) return undefined;
  if (chatId.startsWith("@")) {
    return `https://t.me/${chatId.slice(1)}/${messageId}`;
  }
  if (chatId.startsWith("-100")) {
    return `https://t.me/c/${chatId.slice(4)}/${messageId}`;
  }
  return undefined;
}

/**
 * Publishes an editorial drop card with an inline CTA button to the configured
 * public Telegram channel (`SOURCED_TELEGRAM_CHANNEL_ID`).
 */
export async function publishToTelegramChannel({ idea, customText }: PublishContext): Promise<PublishResult> {
  const token = (process.env.SOURCED_TELEGRAM_BOT_TOKEN || "").trim();
  const channelId = (process.env.SOURCED_TELEGRAM_CHANNEL_ID || "").trim();

  if (!token || !channelId) {
    return { channel: "telegram", status: "skipped", reason: "missing_credentials" };
  }

  const { text, ctaUrl, ctaLabel } = buildTelegramChannelPayload(idea, customText);
  const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
  const payloadBase = {
    chat_id: channelId,
    text,
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [[{ text: ctaLabel, url: ctaUrl }]],
    },
  };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payloadBase, parse_mode: "Markdown" }),
      signal: AbortSignal.timeout(15_000),
    });

    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as { result?: { message_id?: number } };
      return {
        channel: "telegram",
        status: "published",
        externalUrl: buildTelegramMessageLink(channelId, json.result?.message_id) ?? ctaUrl,
      };
    }

    // Retry without Markdown parse_mode so dynamic prose never blocks publishing.
    if (res.status === 400) {
      const retry = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadBase),
        signal: AbortSignal.timeout(15_000),
      });
      if (retry.ok) {
        const json = (await retry.json().catch(() => ({}))) as { result?: { message_id?: number } };
        return {
          channel: "telegram",
          status: "published",
          externalUrl: buildTelegramMessageLink(channelId, json.result?.message_id) ?? ctaUrl,
        };
      }
      return { channel: "telegram", status: "failed", reason: `telegram_http_${retry.status}` };
    }

    return { channel: "telegram", status: "failed", reason: `telegram_http_${res.status}` };
  } catch (err) {
    return {
      channel: "telegram",
      status: "failed",
      reason: err instanceof Error ? err.message : "telegram_network_error",
    };
  }
}
