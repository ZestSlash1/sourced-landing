import "server-only";
import { publishBlueskyThread } from "@/lib/agents/publishers/bluesky";
import { postDevtoArticle } from "@/lib/agents/publishers/devto";
import { publishPostizPost } from "@/lib/agents/publishers/postiz";
import { dispatchEmailPayload } from "@/lib/email/dispatcher";
import type { AdapterResult, OutreachChannel, OutreachPayload, OutreachQueueItem } from "./types";
import { OUTREACH_CHANNELS } from "./types";

const SITE_URL = "https://www.getsourced.dev";

/** Env vars a channel cannot post without. Optional ones (e.g. EMAIL_FROM has a default) are not listed. */
const REQUIRED_ENV: Record<OutreachChannel, readonly string[]> = {
  postiz_x: ["POSTIZ_API_URL", "POSTIZ_API_KEY"],
  postiz_linkedin: ["POSTIZ_API_URL", "POSTIZ_API_KEY"],
  bluesky: ["BLUESKY_HANDLE", "BLUESKY_APP_PASSWORD"],
  devto: ["DEVTO_API_KEY"],
  email: ["RESEND_API_KEY"],
};

export interface ChannelCredentialStatus {
  configured: boolean;
  /** Names of the required env vars that are unset (never values). */
  missing: string[];
}

export function getChannelCredentialStatus(channel: OutreachChannel): ChannelCredentialStatus {
  const missing = REQUIRED_ENV[channel].filter((name) => !(process.env[name] || "").trim());
  return { configured: missing.length === 0, missing };
}

export function getAllChannelCredentialStatus(): Record<OutreachChannel, ChannelCredentialStatus> {
  const out = {} as Record<OutreachChannel, ChannelCredentialStatus>;
  for (const channel of OUTREACH_CHANNELS) out[channel] = getChannelCredentialStatus(channel);
  return out;
}

export function hasChannelCredentials(channel: OutreachChannel): boolean {
  return getChannelCredentialStatus(channel).configured;
}

function postParts(payload: OutreachPayload): string[] {
  const thread = (payload.threadParts ?? []).map((p) => p.trim()).filter(Boolean);
  if (thread.length > 0) return thread;
  const single = (payload.text ?? "").trim();
  return single ? [single] : [];
}

/** LinkedIn has no thread concept: a thread becomes one long-form post. */
function linkedinText(payload: OutreachPayload): string {
  return postParts(payload).join("\n\n");
}

const INVALID_PAYLOAD: AdapterResult = { status: "failed", reason: "invalid_payload", retryable: false };

/**
 * Publishes one claimed queue row to its channel. Always resolves (never throws):
 *  - missing credentials          -> `skipped` / `missing_credentials` (terminal, no retry loop)
 *  - bad payload / permanent 4xx  -> `failed` with `retryable: false`
 *  - transient errors             -> `failed` with `retryable` left true
 */
export async function publishOutreachItem(item: OutreachQueueItem): Promise<AdapterResult> {
  if (!hasChannelCredentials(item.channel)) {
    return { status: "skipped", reason: "missing_credentials" };
  }

  try {
    const { payload } = item;

    switch (item.channel) {
      case "postiz_x": {
        const parts = postParts(payload);
        if (parts.length === 0) return INVALID_PAYLOAD;
        return await publishPostizPost({ target: "x", parts });
      }

      case "postiz_linkedin": {
        const text = linkedinText(payload);
        if (!text) return INVALID_PAYLOAD;
        return await publishPostizPost({ target: "linkedin", parts: [text] });
      }

      case "bluesky": {
        const parts = postParts(payload);
        if (parts.length === 0) return INVALID_PAYLOAD;
        const out = await publishBlueskyThread({ parts });
        return {
          status: out.status,
          ...(out.externalPostId ? { externalPostId: out.externalPostId } : {}),
          ...(out.externalUrl ? { externalUrl: out.externalUrl } : {}),
          ...(out.reason ? { reason: out.reason } : {}),
          ...(out.warning ? { warning: out.warning } : {}),
          ...(out.retryable !== undefined ? { retryable: out.retryable } : {}),
        };
      }

      case "devto": {
        const slug = payload.slug?.trim();
        if (!payload.title?.trim() || !payload.markdownBody?.trim() || !slug) return INVALID_PAYLOAD;
        return await postDevtoArticle({
          title: payload.title.trim(),
          markdownBody: payload.markdownBody,
          tags: payload.tags ?? [],
          // Canonical is the clean feed URL (no UTM) so SEO credit consolidates on getsourced.dev.
          canonicalUrl: `${SITE_URL}/feed/${encodeURIComponent(slug)}`,
        });
      }

      case "email": {
        if (!payload.title?.trim() || !payload.html?.trim() || !payload.text?.trim()) return INVALID_PAYLOAD;
        const out = await dispatchEmailPayload({ subject: payload.title.trim(), html: payload.html, text: payload.text });

        if (out.success) {
          return {
            status: "published",
            externalPostId: `resend:${out.sent}`,
            ...(out.failed > 0 ? { warning: `partial_send: ${out.sent} sent, ${out.failed} rejected` } : {}),
          };
        }
        if (out.error === "missing_credentials") return { status: "skipped", reason: "missing_credentials" };
        if (out.error === "no_recipients") return { status: "skipped", reason: "no_recipients" };
        return { status: "failed", reason: out.error ?? "email_failed", retryable: true };
      }
    }
  } catch (err) {
    return { status: "failed", reason: err instanceof Error ? err.message : String(err), retryable: true };
  }

  return INVALID_PAYLOAD;
}
