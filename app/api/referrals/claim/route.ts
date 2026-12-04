import { NextResponse } from "next/server";
import { verifySameOrigin } from "@/lib/security/csrf";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { normalizeReferralCode, recordReferralConversion } from "@/lib/referrals/store";

export const dynamic = "force-dynamic";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  const originCheck = verifySameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.reason ?? "Forbidden" }, { status: 403 });
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "anonymous";

  const rateResult = checkRateLimit(`referral_claim_${ip}`, 20, 60_000);
  if (!rateResult.success) {
    return NextResponse.json({ error: "Too many referral attempts. Please wait a minute." }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as {
    referrerCode?: unknown;
    email?: unknown;
  } | null;

  const rawCode = typeof body?.referrerCode === "string" ? body.referrerCode : "";
  const normalizedCode = normalizeReferralCode(rawCode);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";

  if (!normalizedCode) {
    return NextResponse.json({ error: "Enter a valid 8-character referral code." }, { status: 400 });
  }

  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const result = await recordReferralConversion(normalizedCode, email);

  if (result.reason === "self_referral") {
    return NextResponse.json({ error: "You cannot claim your own referral code." }, { status: 400 });
  }

  if (result.reason === "error") {
    return NextResponse.json({ error: "Could not record referral right now." }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    recorded: result.recorded,
    duplicate: result.reason === "duplicate",
  });
}
