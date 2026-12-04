import { createHash } from "node:crypto";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const REFERRAL_EVENT_TYPE = "referral_converted";
export const REFERRAL_SESSION_ID = "system:referrals";
export const MAX_MONTHLY_BONUS_UNLOCKS = 10;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_PATTERN = /^(?:ref_)?([a-z0-9]{8})$/;

export interface ReferralRecordResult {
  recorded: boolean;
  reason?: "invalid" | "self_referral" | "duplicate" | "error";
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Normalizes a referral code (accepting optional `ref_` prefix) to 8 lowercase alphanumeric chars, or null. */
export function normalizeReferralCode(code: string): string | null {
  if (typeof code !== "string") return null;
  const match = code.trim().toLowerCase().match(CODE_PATTERN);
  return match ? match[1] : null;
}

/** Deterministic 8-char lowercase hex referral code derived via SHA-256 of normalized email. */
export function getReferralCode(email: string): string {
  const normalized = normalizeEmail(email);
  const salt = process.env.REFERRAL_SALT ?? "";
  const input = salt ? `${salt}:${normalized}` : normalized;
  return createHash("sha256").update(input).digest("hex").slice(0, 8);
}

/**
 * Records a referral conversion in `events` (`event_type = "referral_converted"`,
 * `session_id = "system:referrals"`). Idempotent per `referredEmail` and skips self-referrals.
 */
export async function recordReferralConversion(
  referrerCode: string,
  referredEmail: string,
): Promise<ReferralRecordResult> {
  const normalizedCode = normalizeReferralCode(referrerCode);
  const normalizedEmail = typeof referredEmail === "string" ? normalizeEmail(referredEmail) : "";

  if (!normalizedCode || !EMAIL_PATTERN.test(normalizedEmail)) {
    return { recorded: false, reason: "invalid" };
  }

  if (getReferralCode(normalizedEmail) === normalizedCode) {
    return { recorded: false, reason: "self_referral" };
  }

  try {
    const supabase = getSupabaseServerClient();
    const { data: existing, error: lookupError } = await supabase
      .from("events")
      .select("id")
      .eq("event_type", REFERRAL_EVENT_TYPE)
      .contains("metadata", { referredEmail: normalizedEmail })
      .limit(1);

    if (lookupError) {
      console.error("[Referrals] lookup error:", lookupError.message);
      return { recorded: false, reason: "error" };
    }

    if (existing && existing.length > 0) {
      return { recorded: false, reason: "duplicate" };
    }

    const { error: insertError } = await supabase.from("events").insert({
      event_type: REFERRAL_EVENT_TYPE,
      session_id: REFERRAL_SESSION_ID,
      metadata: {
        referrerCode: normalizedCode,
        referredEmail: normalizedEmail,
      },
    });

    if (insertError) {
      console.error("[Referrals] insert error:", insertError.message);
      return { recorded: false, reason: "error" };
    }

    return { recorded: true };
  } catch (err) {
    console.error("[Referrals] unexpected error:", err);
    return { recorded: false, reason: "error" };
  }
}

/**
 * Counts unique `referral_converted` events attributed to `email`'s referral code,
 * capped at `MAX_MONTHLY_BONUS_UNLOCKS` (10). Fails safe to 0 on DB error.
 */
export async function getReferralBonusUnlocks(email: string): Promise<number> {
  const normalizedEmail = typeof email === "string" ? normalizeEmail(email) : "";
  if (!EMAIL_PATTERN.test(normalizedEmail)) return 0;

  const code = getReferralCode(normalizedEmail);

  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("events")
      .select("metadata")
      .eq("event_type", REFERRAL_EVENT_TYPE)
      .contains("metadata", { referrerCode: code });

    if (error) {
      console.error("[Referrals] bonus lookup error:", error.message);
      return 0;
    }

    const uniqueReferred = new Set<string>();
    for (const row of data ?? []) {
      const meta = (row as { metadata?: Record<string, unknown> | null }).metadata;
      const referred = typeof meta?.referredEmail === "string" ? normalizeEmail(meta.referredEmail) : "";
      if (referred) uniqueReferred.add(referred);
    }

    return Math.min(MAX_MONTHLY_BONUS_UNLOCKS, uniqueReferred.size);
  } catch (err) {
    console.error("[Referrals] unexpected bonus lookup error:", err);
    return 0;
  }
}
