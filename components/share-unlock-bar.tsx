"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { captureReferralCodeFromLocation } from "@/lib/referrals/client";
import { trackEvent } from "@/lib/track-client";

export interface ShareUnlockBarProps {
  slug?: string;
  referralCode?: string | null;
  bonusUnlocks?: number;
  maxBonusUnlocks?: number;
  signedIn?: boolean;
}

const BASE_ORIGIN = "https://www.getsourced.dev";

function buildShareUrl(
  slug: string | undefined,
  referralCode: string | null | undefined,
  utmSource: string,
  utmMedium: string,
): string {
  const path = slug ? `/feed/${slug}` : "/feed";
  const params = new URLSearchParams();
  if (referralCode) params.set("ref", referralCode);
  params.set("utm_source", utmSource);
  params.set("utm_medium", utmMedium);
  params.set("utm_campaign", slug ? `drop-${slug}` : "referral-share");
  return `${BASE_ORIGIN}${path}?${params.toString()}`;
}

export default function ShareUnlockBar({
  slug,
  referralCode,
  bonusUnlocks = 0,
  maxBonusUnlocks = 10,
  signedIn = false,
}: ShareUnlockBarProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    captureReferralCodeFromLocation();
  }, []);

  const displayUrl = `${BASE_ORIGIN}${slug ? `/feed/${slug}` : "/feed"}${referralCode ? `?ref=${referralCode}` : ""}`;
  const copyUrl = buildShareUrl(slug, referralCode, "referral_copy", "referral");
  const xShareUrl = buildShareUrl(slug, referralCode, "x", "social");
  const bskyShareUrl = buildShareUrl(slug, referralCode, "bluesky", "social");

  const shareText = slug
    ? "Real developer complaints turned into a scoped micro-SaaS build brief on @getsourced:"
    : "Curated micro-SaaS build briefs mined from real developer complaints on @getsourced:";

  const xIntentHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(xShareUrl)}`;
  const bskyIntentHref = `https://bsky.app/intent/compose?text=${encodeURIComponent(`${shareText} ${bskyShareUrl}`)}`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(copyUrl);
      setCopied(true);
      trackEvent("referral_link_copied", { slug: slug ?? "feed", channel: "copy" });
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      style={{
        background: "#0F1118",
        border: "1px solid rgba(255, 255, 255, 0.1)",
        borderRadius: 12,
        padding: "16px 20px",
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div>
          <div
            style={{
              fontFamily: "var(--font-jetbrains-mono), monospace",
              fontSize: 10.5,
              fontWeight: 700,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: "#A78BFA",
              marginBottom: 3,
            }}
          >
            Share-to-Unlock Referral Loop
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: "#F4F4F6" }}>
            Invite a builder, earn +1 bonus monthly unlock (up to {maxBonusUnlocks}/mo)
          </div>
        </div>

        {signedIn ? (
          <span
            style={{
              fontFamily: "var(--font-jetbrains-mono), monospace",
              fontVariantNumeric: "tabular-nums",
              fontSize: 11.5,
              fontWeight: 700,
              padding: "5px 11px",
              borderRadius: 999,
              background: "rgba(16, 185, 129, 0.14)",
              color: "#34D399",
              border: "1px solid rgba(16, 185, 129, 0.35)",
              whiteSpace: "nowrap",
            }}
          >
            +{bonusUnlocks} / {maxBonusUnlocks} bonus unlocks
          </span>
        ) : (
          <Link
            href={slug ? `/login?next=${encodeURIComponent(`/feed/${slug}`)}` : "/login"}
            style={{
              fontFamily: "var(--font-jetbrains-mono), monospace",
              fontSize: 11.5,
              fontWeight: 600,
              padding: "5px 11px",
              borderRadius: 999,
              background: "rgba(124, 58, 237, 0.16)",
              color: "#C4B5FD",
              border: "1px solid rgba(124, 58, 237, 0.35)",
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            Sign in for your ref link →
          </Link>
        )}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <code
          style={{
            flex: "1 1 260px",
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            background: "#08090E",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: 8,
            padding: "8px 12px",
            fontFamily: "var(--font-jetbrains-mono), monospace",
            fontSize: 12,
            color: "#D1D5DB",
          }}
        >
          {displayUrl}
        </code>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={handleCopy}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid rgba(124, 58, 237, 0.45)",
              background: copied ? "rgba(16, 185, 129, 0.16)" : "rgba(124, 58, 237, 0.2)",
              color: copied ? "#34D399" : "#E9D5FF",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {copied ? "✓ Copied" : "Copy Link"}
          </button>

          <a
            href={xIntentHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent("referral_shared", { slug: slug ?? "feed", channel: "x" })}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid rgba(255, 255, 255, 0.12)",
              background: "#151822",
              color: "#F4F4F6",
              fontSize: 12.5,
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            Share on 𝕏
          </a>

          <a
            href={bskyIntentHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent("referral_shared", { slug: slug ?? "feed", channel: "bluesky" })}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid rgba(255, 255, 255, 0.12)",
              background: "#151822",
              color: "#F4F4F6",
              fontSize: 12.5,
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            Share on Bluesky
          </a>
        </div>
      </div>
    </div>
  );
}
