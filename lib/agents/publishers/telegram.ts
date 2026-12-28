import { buildUtmUrl } from "@/lib/agents/distribution-generator";
import {
  b,
  code,
  customTextToTelegramHtml,
  escapeHtml,
  htmlToPlainText,
  i,
  quote,
  truncateTelegramHtml,
} from "@/lib/agents/telegram-html";
import { TELEGRAM_MAX_TEXT_LEN } from "@/lib/agents/telegram-reporter";
import type { IdeaDrop } from "@/types/idea-drop";
import type { PublishContext, PublishResult } from "./types";

export interface TelegramChannelPayload {
  /** Telegram HTML (`parse_mode: "HTML"`): every dynamic value is escaped, so UTM `_`/`&` can never break it. */
  text: string;
  ctaUrl: string;
  ctaLabel: string;
}

export function buildTelegramChannelPayload(idea: IdeaDrop, customText?: string): TelegramChannelPayload {
  const ctaUrl = buildUtmUrl(idea.slug, "telegram", "social");
  const ctaLabel = "Read Full Build Brief →";

  if (customText && customText.trim().length > 0) {
    // The Studio editor uses a light Markdown-ish syntax (*bold*, _italic_, `code`).
    // Convert it to HTML with everything escaped and URLs left untouched.
    return {
      text: truncateTelegramHtml(customTextToTelegramHtml(customText.trim()), TELEGRAM_MAX_TEXT_LEN),
      ctaUrl,
      ctaLabel,
    };
  }

  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const platformLabel = platforms.length ? platforms.join(", ") : "developer forums";
  const mvpItems = idea.buildBrief.mvpScope.slice(0, 3);
  const topQuote = idea.evidence[0]?.quote?.trim();

  const lines = [
    `⚡ ${b("NEW SOURCED BRIEF")}  •  ${code(idea.category)}  •  🎯 ${code(`${idea.demandScore}/100`)}`,
    "",
    b(idea.title),
    "",
    escapeHtml(idea.problem.summary),
    "",
    `👤 ${b("Who feels it:")} ${escapeHtml(idea.problem.whoFeelsIt)}`,
    `📊 ${b("Evidence:")} ${code(idea.evidence.length)} verified signals across ${i(platformLabel)}`,
  ];

  if (topQuote) {
    lines.push(quote(`"${topQuote.slice(0, 180)}${topQuote.length > 180 ? "…" : ""}"`));
  }

  if (mvpItems.length > 0) {
    lines.push("", `🛠️ ${b("Weekend MVP Scope:")}`);
    for (const item of mvpItems) {
      lines.push(`• ${escapeHtml(item)}`);
    }
  }

  lines.push("", `⏱️ ${b("Build:")} ~${idea.difficulty.estimatedHours}h · ${code(idea.difficulty.skillFloor)}`);

  const text = truncateTelegramHtml(lines.join("\n"), TELEGRAM_MAX_TEXT_LEN);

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
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [[{ text: ctaLabel, url: ctaUrl }]],
    },
  };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payloadBase, text, parse_mode: "HTML" }),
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

    // HTML mode only reserves & < > (all escaped), so a 400 here is unexpected; retry as
    // plain text (tags stripped) so a formatting edge case never blocks publishing.
    if (res.status === 400) {
      const retry = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payloadBase, text: htmlToPlainText(text) }),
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
