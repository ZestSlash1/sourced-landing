"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadRazorpayScript } from "@/lib/razorpay/browser";
import { captureReferralCodeFromLocation } from "@/lib/referrals/client";
import { trackEvent } from "@/lib/track-client";

type CheckoutPlanKey = "builder-monthly" | "studio-monthly";

export interface PaywallUpgradeCardProps {
  slug: string;
  lockReason: "signed-out" | "tier-locked" | "quota-locked";
  signedIn: boolean;
  isUsd?: boolean;
  quotaUsed?: number;
  quotaLimit?: number | null;
  resetIso?: string;
}

const TIERS: Array<{
  plan: CheckoutPlanKey;
  name: string;
  priceInr: string;
  priceUsd: string;
  badge?: string;
  accent: "violet" | "emerald";
  description: string;
  features: string[];
}> = [
  {
    plan: "builder-monthly",
    name: "Builder",
    priceInr: "₹399",
    priceUsd: "$4.80",
    badge: "MOST POPULAR",
    accent: "violet",
    description: "Ship one validated micro-SaaS every month.",
    features: [
      "4 full build briefs unlocked / month",
      "Turnkey Claude Code, Cursor & v0 prompts",
      "PostgreSQL DDL, .cursorrules & matched APIs",
    ],
  },
  {
    plan: "studio-monthly",
    name: "Studio",
    priceInr: "₹999",
    priceUsd: "$12",
    badge: "UNLIMITED",
    accent: "emerald",
    description: "Unrestricted research vault & AI squad bundles.",
    features: [
      "Unlimited full build briefs & exports",
      "Full AI agent squad bundles (.claude + skills)",
      "Outreach packs & production contracts",
    ],
  },
];

function normalizeUpgradePlan(value: string | null): CheckoutPlanKey | null {
  if (value === "builder" || value === "builder-monthly") return "builder-monthly";
  if (value === "studio" || value === "studio-monthly") return "studio-monthly";
  return null;
}

export default function PaywallUpgradeCard({
  slug,
  lockReason,
  signedIn,
  isUsd = false,
  quotaUsed,
  quotaLimit,
  resetIso,
}: PaywallUpgradeCardProps) {
  const [pendingPlan, setPendingPlan] = useState<CheckoutPlanKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  const briefPath = `/feed/${slug}`;
  const signInHref = `/login?next=${encodeURIComponent(briefPath)}`;

  async function startCheckout(plan: CheckoutPlanKey) {
    trackEvent("upgrade_cta_click", { plan, slug, source: "paywall_card" });
    setError(null);
    setPendingPlan(plan);

    try {
      const res = await fetch("/api/razorpay/create-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });

      if (res.status === 401) {
        const nextUrl = `${briefPath}?upgrade=${plan}`;
        window.location.href = `/login?next=${encodeURIComponent(nextUrl)}`;
        return;
      }

      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error || "Couldn't start checkout. Please try again.");
        return;
      }

      const { subscriptionId, keyId, email } = (await res.json()) as {
        subscriptionId: string;
        keyId: string;
        email: string;
      };

      await loadRazorpayScript();
      if (!window.Razorpay) {
        throw new Error("Razorpay SDK unavailable");
      }

      const razorpay = new window.Razorpay({
        key: keyId,
        subscription_id: subscriptionId,
        name: "Sourced",
        description: plan === "studio-monthly" ? "Studio Monthly" : "Builder Monthly",
        prefill: { email },
        theme: { color: "#7C3AED" },
        handler: () => {
          window.location.reload();
        },
      });
      razorpay.open();
    } catch {
      setError("Couldn't launch Razorpay checkout. Please try again.");
    } finally {
      setPendingPlan(null);
    }
  }

  useEffect(() => {
    captureReferralCodeFromLocation();
    if (!signedIn) return;
    const params = new URLSearchParams(window.location.search);
    const plan = normalizeUpgradePlan(params.get("upgrade"));
    if (plan) {
      params.delete("upgrade");
      const nextSearch = params.toString();
      const cleaned = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", cleaned);
      void startCheckout(plan);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  const resetLabel = resetIso
    ? new Date(resetIso).toLocaleDateString("en-US", { month: "long", day: "numeric" })
    : null;

  const heading =
    lockReason === "signed-out"
      ? "Full Build Brief Gated"
      : lockReason === "quota-locked"
        ? "Monthly Unlock Limit Reached"
        : "Available on Builder & Studio";

  const subtitle =
    lockReason === "signed-out"
      ? "Sign in to unlock free briefs or upgrade for instant access to turnkey agent prompts, DDL schemas, and squad bundles."
      : lockReason === "quota-locked"
        ? `You've used ${quotaUsed ?? 0} of ${quotaLimit ?? 1} monthly unlocks${resetLabel ? ` (resets ${resetLabel})` : ""}. Upgrade below or share your referral link below to earn bonus unlocks.`
        : "Unlock this full brief, PostgreSQL DDL schemas, .cursorrules exports, and tailored AI squad bundles.";

  return (
    <div
      style={{
        background: "#0F1118",
        border: "1px solid rgba(255, 255, 255, 0.12)",
        borderRadius: 14,
        padding: "24px",
        position: "relative",
        overflow: "hidden",
        boxShadow: "0 20px 50px rgba(0, 0, 0, 0.45)",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 2,
          background: "linear-gradient(90deg, #7C3AED 0%, #10B981 100%)",
        }}
      />

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 18,
        }}
      >
        <div style={{ maxWidth: 620 }}>
          <div
            style={{
              fontFamily: "var(--font-jetbrains-mono), monospace",
              fontSize: 10.5,
              fontWeight: 700,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: "#A78BFA",
              marginBottom: 6,
            }}
          >
            {lockReason === "quota-locked" ? "QUOTA EXHAUSTED" : "UPGRADE ACCESS"}
          </div>
          <h3
            style={{
              fontFamily: "var(--font-space-grotesk), sans-serif",
              margin: "0 0 6px",
              fontSize: 20,
              fontWeight: 700,
              color: "#F4F4F6",
            }}
          >
            {heading}
          </h3>
          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "#9496A6" }}>{subtitle}</p>
        </div>

        {!signedIn && (
          <Link
            href={signInHref}
            className="btn btn-primary"
            style={{
              padding: "9px 18px",
              fontSize: 13,
              textDecoration: "none",
              background: "#7C3AED",
              borderRadius: 8,
              color: "#fff",
              fontWeight: 600,
              whiteSpace: "nowrap",
            }}
          >
            Sign in to unlock
          </Link>
        )}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
          gap: 14,
        }}
      >
        {TIERS.map((tier) => {
          const isViolet = tier.accent === "violet";
          const borderColor = isViolet ? "rgba(124, 58, 237, 0.45)" : "rgba(16, 185, 129, 0.35)";
          const badgeBg = isViolet ? "rgba(124, 58, 237, 0.2)" : "rgba(16, 185, 129, 0.16)";
          const badgeColor = isViolet ? "#C4B5FD" : "#34D399";
          const upgradeNext = `${briefPath}?upgrade=${tier.plan}`;

          return (
            <div
              key={tier.plan}
              style={{
                background: "#151822",
                border: `1px solid ${borderColor}`,
                borderRadius: 12,
                padding: "18px 20px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 14,
              }}
            >
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <span
                    style={{
                      fontFamily: "var(--font-space-grotesk), sans-serif",
                      fontSize: 16,
                      fontWeight: 700,
                      color: "#F4F4F6",
                    }}
                  >
                    {tier.name}
                  </span>
                  {tier.badge && (
                    <span
                      style={{
                        fontFamily: "var(--font-jetbrains-mono), monospace",
                        fontSize: 10,
                        fontWeight: 700,
                        padding: "2px 8px",
                        borderRadius: 999,
                        background: badgeBg,
                        color: badgeColor,
                        border: `1px solid ${borderColor}`,
                      }}
                    >
                      {tier.badge}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    gap: 6,
                    fontFamily: "var(--font-jetbrains-mono), monospace",
                    fontVariantNumeric: "tabular-nums",
                    marginBottom: 6,
                  }}
                >
                  <span style={{ fontSize: 24, fontWeight: 700, color: "#F4F4F6" }}>
                    {isUsd ? tier.priceUsd : tier.priceInr}
                  </span>
                  <span style={{ fontSize: 12, color: "#9496A6" }}>/mo</span>
                  {isUsd && (
                    <span style={{ fontSize: 11, color: "#9496A6" }}>({tier.priceInr}/mo INR)</span>
                  )}
                </div>

                <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "#9496A6", lineHeight: 1.45 }}>
                  {tier.description}
                </p>

                <ul
                  style={{
                    margin: 0,
                    padding: 0,
                    listStyle: "none",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    fontSize: 12.5,
                    color: "#D1D5DB",
                  }}
                >
                  {tier.features.map((feat) => (
                    <li key={feat} style={{ display: "flex", alignItems: "flex-start", gap: 7 }}>
                      <span style={{ color: "#10B981", fontWeight: 700 }}>✓</span>
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {signedIn ? (
                <button
                  type="button"
                  disabled={pendingPlan !== null}
                  onClick={() => startCheckout(tier.plan)}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    borderRadius: 8,
                    border: isViolet ? "none" : "1px solid rgba(16, 185, 129, 0.45)",
                    background: isViolet ? "#7C3AED" : "rgba(16, 185, 129, 0.14)",
                    color: isViolet ? "#FFFFFF" : "#34D399",
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: pendingPlan !== null ? "wait" : "pointer",
                    opacity: pendingPlan !== null && pendingPlan !== tier.plan ? 0.6 : 1,
                  }}
                >
                  {pendingPlan === tier.plan
                    ? "Opening Razorpay…"
                    : `Unlock with ${tier.name} (${tier.priceInr}/mo)`}
                </button>
              ) : (
                <Link
                  href={`/login?next=${encodeURIComponent(upgradeNext)}`}
                  style={{
                    display: "block",
                    textAlign: "center",
                    width: "100%",
                    padding: "10px 14px",
                    borderRadius: 8,
                    border: isViolet ? "none" : "1px solid rgba(16, 185, 129, 0.45)",
                    background: isViolet ? "#7C3AED" : "rgba(16, 185, 129, 0.14)",
                    color: isViolet ? "#FFFFFF" : "#34D399",
                    fontWeight: 600,
                    fontSize: 13,
                    textDecoration: "none",
                  }}
                >
                  Sign in &amp; Upgrade ({tier.priceInr}/mo)
                </Link>
              )}
            </div>
          );
        })}
      </div>

      {error && (
        <p role="alert" style={{ margin: "12px 0 0", fontSize: 12.5, color: "#FF5E7E" }}>
          {error}
        </p>
      )}

      <div
        style={{
          marginTop: 14,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          fontSize: 12,
          color: "#9496A6",
        }}
      >
        <span>Secured via Razorpay · Cancel anytime</span>
        <Link href="/#sample" style={{ color: "#A78BFA", fontWeight: 600, textDecoration: "none" }}>
          Read the complete free sample first →
        </Link>
      </div>
    </div>
  );
}
