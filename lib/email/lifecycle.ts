import { listPublishedIdeas } from "@/lib/idea-drops/repository";
import { getReferralCode } from "@/lib/referrals/store";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { IdeaDrop } from "@/types/idea-drop";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const QUOTA_EMAIL_EVENT_TYPE = "quota_email_sent";
const QUOTA_EMAIL_SESSION_ID = "system:lifecycle";
const QUOTA_THROTTLE_DAYS = 14;

export interface LifecycleEmailResult {
  sent: boolean;
  skipped?: "invalid_email" | "no_api_key" | "throttled" | "send_failed" | "error";
}

function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || "https://www.getsourced.dev";
}

function emailFrom(): string {
  return process.env.EMAIL_FROM || "Sourced Drops <drops@getsourced.dev>";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function sendViaResend(payload: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from: emailFrom(),
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.error(`[LifecycleEmail] Resend failed (${res.status}):`, errText);
    return false;
  }

  return true;
}

async function pickBestFreeDrop(): Promise<IdeaDrop | null> {
  try {
    const ideas = await listPublishedIdeas();
    if (!ideas || ideas.length === 0) return null;
    const freeDrops = ideas.filter((idea) => idea.tier === "free");
    const pool = freeDrops.length > 0 ? freeDrops : ideas;
    return [...pool].sort((a, b) => b.demandScore - a.demandScore)[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Sends a welcome email with the best current free drop + prompt pack preview.
 * No-ops gracefully if `RESEND_API_KEY` is unset; never throws.
 */
export async function sendWelcomeEmail(email: string): Promise<LifecycleEmailResult> {
  const normalized = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!EMAIL_PATTERN.test(normalized)) {
    return { sent: false, skipped: "invalid_email" };
  }

  if (!process.env.RESEND_API_KEY) {
    return { sent: false, skipped: "no_api_key" };
  }

  try {
    const base = appUrl();
    const drop = await pickBestFreeDrop();
    const refCode = getReferralCode(normalized);
    const referralUrl = `${base}/feed?ref=${refCode}&utm_source=lifecycle_welcome&utm_medium=email`;

    const dropUrl = drop
      ? `${base}/feed/${drop.slug}?utm_source=lifecycle_welcome&utm_medium=email`
      : `${base}/feed?utm_source=lifecycle_welcome&utm_medium=email`;

    const promptPreviewRaw = drop?.agentPrompts?.claudeCode || "";
    const promptPreview =
      promptPreviewRaw.length > 260 ? `${promptPreviewRaw.slice(0, 260).trim()}...` : promptPreviewRaw;

    const subject = drop
      ? `Welcome to Sourced — Start with "${drop.title}" (${drop.demandScore}% signal)`
      : "Welcome to Sourced — Your first verified micro-SaaS build brief";

    const dropSectionHtml = drop
      ? `
        <div style="background:#0F1118;border:1px solid rgba(255,255,255,0.1);border-radius:10px;padding:18px;margin:20px 0;">
          <div style="font-family:monospace;font-size:11px;color:#10B981;font-weight:700;margin-bottom:6px;">
            TOP FREE DROP · ${drop.demandScore}/100 DEMAND SIGNAL
          </div>
          <h2 style="margin:0 0 8px;font-size:18px;color:#F4F4F6;">${escapeHtml(drop.title)}</h2>
          <p style="margin:0 0 14px;font-size:14px;color:#9496A6;line-height:1.55;">${escapeHtml(drop.problem.summary)}</p>
          ${
            promptPreview
              ? `<div style="background:#08090E;border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:12px;font-family:monospace;font-size:12px;color:#DDD6FE;line-height:1.5;">
                  <div style="font-size:10px;color:#A78BFA;text-transform:uppercase;margin-bottom:4px;">Claude Code Prompt Preview</div>
                  ${escapeHtml(promptPreview)}
                </div>`
              : ""
          }
        </div>
      `
      : "";

    const html = `<!DOCTYPE html>
<html lang="en">
<body style="background:#08090E;color:#F4F4F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:0;padding:24px 16px;">
  <div style="max-width:600px;margin:0 auto;background:#10121A;border:1px solid rgba(255,255,255,0.1);border-radius:12px;overflow:hidden;">
    <div style="padding:20px 24px;border-bottom:1px solid rgba(255,255,255,0.08);">
      <span style="font-family:monospace;font-weight:700;font-size:14px;letter-spacing:0.06em;color:#A78BFA;">SOURCED // WELCOME</span>
    </div>
    <div style="padding:26px 24px;">
      <h1 style="margin:0 0 10px;font-size:22px;color:#F4F4F6;">Real user complaints, ready to build.</h1>
      <p style="margin:0 0 16px;font-size:14.5px;color:#9496A6;line-height:1.6;">
        Each Sourced drop clusters validated developer complaints and pairs them with a scoped MVP brief, matched APIs, and paste-ready prompts for Claude Code, Cursor, Windsurf, v0, and Bolt.
      </p>
      ${dropSectionHtml}
      <div style="text-align:center;margin:24px 0;">
        <a href="${dropUrl}" style="display:inline-block;background:#7C3AED;color:#FFFFFF;font-weight:600;font-size:14px;padding:12px 24px;border-radius:8px;text-decoration:none;">
          Open Your Free Build Brief →
        </a>
      </div>
      <div style="background:#0F1118;border:1px solid rgba(16,185,129,0.28);border-radius:8px;padding:14px 16px;font-size:13px;color:#9496A6;">
        <strong style="color:#10B981;">Need more monthly unlocks?</strong> Share your link for +1 bonus unlock per friend (up to 10/mo):<br />
        <a href="${referralUrl}" style="color:#A78BFA;word-break:break-all;">${referralUrl}</a>
      </div>
    </div>
  </div>
</body>
</html>`;

    const text = [
      "SOURCED // WELCOME",
      "",
      "Real user complaints, ready to build.",
      drop ? `Top free drop: ${drop.title} (${drop.demandScore}/100)` : "Explore our live feed of verified briefs.",
      drop ? drop.problem.summary : "",
      promptPreview ? `Prompt preview: ${promptPreview}` : "",
      `Open brief: ${dropUrl}`,
      "",
      `Earn +1 bonus unlock per friend: ${referralUrl}`,
    ]
      .filter(Boolean)
      .join("\n");

    const ok = await sendViaResend({ to: normalized, subject, html, text });
    return ok ? { sent: true } : { sent: false, skipped: "send_failed" };
  } catch (err) {
    console.error("[LifecycleEmail] sendWelcomeEmail error:", err);
    return { sent: false, skipped: "error" };
  }
}

/**
 * Sends a quota-exhausted nudge email when a free user hits their monthly unlock limit.
 * Throttled via `events` (`event_type = "quota_email_sent"`) to at most once per 14 days per email.
 */
export async function sendQuotaExhaustedEmail(email: string, slug: string): Promise<LifecycleEmailResult> {
  const normalized = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!EMAIL_PATTERN.test(normalized)) {
    return { sent: false, skipped: "invalid_email" };
  }

  if (!process.env.RESEND_API_KEY) {
    return { sent: false, skipped: "no_api_key" };
  }

  try {
    const supabase = getSupabaseServerClient();
    const cutoffIso = new Date(Date.now() - QUOTA_THROTTLE_DAYS * 24 * 60 * 60 * 1000).toISOString();

    const { data: recent, error: lookupError } = await supabase
      .from("events")
      .select("id")
      .eq("event_type", QUOTA_EMAIL_EVENT_TYPE)
      .contains("metadata", { email: normalized })
      .gte("created_at", cutoffIso)
      .limit(1);

    if (lookupError) {
      console.error("[LifecycleEmail] throttle lookup error:", lookupError.message);
      return { sent: false, skipped: "error" };
    }

    if (recent && recent.length > 0) {
      return { sent: false, skipped: "throttled" };
    }

    const base = appUrl();
    const safeSlug = encodeURIComponent(slug);
    const upgradeUrl = `${base}/feed/${safeSlug}?upgrade=builder-monthly&utm_source=lifecycle_quota&utm_medium=email`;
    const refUrl = `${base}/feed/${safeSlug}?ref=${getReferralCode(normalized)}&utm_source=lifecycle_quota&utm_medium=email`;

    const subject = "You reached your monthly Sourced unlock limit — keep building";
    const html = `<!DOCTYPE html>
<html lang="en">
<body style="background:#08090E;color:#F4F4F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:0;padding:24px 16px;">
  <div style="max-width:600px;margin:0 auto;background:#10121A;border:1px solid rgba(255,255,255,0.1);border-radius:12px;overflow:hidden;">
    <div style="padding:20px 24px;border-bottom:1px solid rgba(255,255,255,0.08);">
      <span style="font-family:monospace;font-weight:700;font-size:14px;color:#A78BFA;">SOURCED // UNLOCK LIMIT</span>
    </div>
    <div style="padding:26px 24px;">
      <h1 style="margin:0 0 10px;font-size:20px;color:#F4F4F6;">Unlock this brief &amp; full agent prompts</h1>
      <p style="margin:0 0 18px;font-size:14.5px;color:#9496A6;line-height:1.6;">
        You&apos;ve used your monthly free unlocks. Upgrade to <strong style="color:#F4F4F6;">Builder (₹399/mo)</strong> for 4 briefs/month + DDL schemas, or <strong style="color:#F4F4F6;">Studio (₹999/mo)</strong> for unlimited access.
      </p>
      <div style="text-align:center;margin:24px 0;">
        <a href="${upgradeUrl}" style="display:inline-block;background:#7C3AED;color:#FFFFFF;font-weight:600;font-size:14px;padding:12px 24px;border-radius:8px;text-decoration:none;">
          Unlock Brief with Builder →
        </a>
      </div>
      <div style="background:#0F1118;border:1px solid rgba(16,185,129,0.28);border-radius:8px;padding:14px 16px;font-size:13px;color:#9496A6;">
        <strong style="color:#10B981;">Or unlock free via referral:</strong> Invite a builder with your link to earn +1 bonus unlock immediately:<br />
        <a href="${refUrl}" style="color:#A78BFA;word-break:break-all;">${refUrl}</a>
      </div>
    </div>
  </div>
</body>
</html>`;

    const text = [
      "SOURCED // UNLOCK LIMIT",
      "",
      "You reached your monthly free unlock limit on Sourced.",
      "Upgrade to Builder (₹399/mo) or Studio (₹999/mo) to unlock this brief immediately:",
      upgradeUrl,
      "",
      `Or share your referral link to earn +1 bonus unlock per friend: ${refUrl}`,
    ].join("\n");

    const ok = await sendViaResend({ to: normalized, subject, html, text });
    if (!ok) {
      return { sent: false, skipped: "send_failed" };
    }

    const { error: insertError } = await supabase.from("events").insert({
      event_type: QUOTA_EMAIL_EVENT_TYPE,
      session_id: QUOTA_EMAIL_SESSION_ID,
      metadata: { email: normalized, slug },
    });

    if (insertError) {
      console.error("[LifecycleEmail] failed to log quota_email_sent:", insertError.message);
    }

    return { sent: true };
  } catch (err) {
    console.error("[LifecycleEmail] sendQuotaExhaustedEmail error:", err);
    return { sent: false, skipped: "error" };
  }
}
