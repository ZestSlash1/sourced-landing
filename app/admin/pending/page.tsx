import Link from "next/link";
import { redirect } from "next/navigation";
import { MorphIcon } from "morphicons/react";
import { Check } from "lucide";
import { requireAdmin } from "@/lib/auth/require-admin";
import { listPendingReviewIdeas } from "@/lib/idea-drops/repository";
import AdminShell from "../admin-shell";
import PendingList from "./pending-list";
import styles from "./pending.module.css";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Part A4: the human check between an auto-drafted idea and it going live. */
export default async function PendingReviewPage() {
  const check = await requireAdmin();
  if (check.ok === false && check.status === 401) redirect("/admin/login");
  if (check.ok === false) {
    return (
      <AdminShell active="/admin/pending" pageTitle="Pending Queue">
        <p className="adm-muted">Signed in, but this account isn&apos;t an admin.</p>
      </AdminShell>
    );
  }

  const ideas = await listPendingReviewIdeas();
  const multiPlatformCount = ideas.filter(
    (i) => (i.platformCount ?? new Set(i.evidence.map((e) => e.platform)).size) >= 2
  ).length;
  const singlePlatformCount = ideas.length - multiPlatformCount;
  const competitorFlaggedCount = ideas.filter(
    (i) => i.competitiveLandscape?.verdict === "close_competitor_exists"
  ).length;

  return (
    <AdminShell active="/admin/pending" pendingCount={ideas.length} pageTitle="Pending Queue">
      <div className="adm-page-header">
        <div>
          <h1 className="adm-page-title">Pending Review Queue</h1>
          <p className="adm-page-sub">
            Fast-triage command center: review auto-drafted candidates, inspect signal triangulation, and approve or reject in-place.
          </p>
        </div>

        {ideas.length > 0 && (
          <div className="adm-page-actions">
            <span className="adm-badge adm-badge-amber">
              <span className="adm-dot adm-dot-amber is-pulsing" />
              {ideas.length} awaiting triage
            </span>
          </div>
        )}
      </div>

      {ideas.length > 0 && (
        <div className="adm-kpi-grid" style={{ marginBottom: 20 }}>
          <div className="adm-kpi-card">
            <div className="adm-kpi-label">
              <span>Total in Queue</span>
              <span className="adm-dot adm-dot-amber" />
            </div>
            <div className="adm-kpi-value">{ideas.length}</div>
            <div className="adm-kpi-meta">candidates awaiting triage</div>
          </div>

          <div className="adm-kpi-card">
            <div className="adm-kpi-label">
              <span>Cross-Platform (2+)</span>
              <span className="adm-dot adm-dot-violet" />
            </div>
            <div className="adm-kpi-value" style={{ color: "var(--adm-violet-text)" }}>
              {multiPlatformCount}
            </div>
            <div className="adm-kpi-meta">multi-source corroborated</div>
          </div>

          <div className="adm-kpi-card">
            <div className="adm-kpi-label">
              <span>Single-Source</span>
              <span className="adm-dot" />
            </div>
            <div className="adm-kpi-value">{singlePlatformCount}</div>
            <div className="adm-kpi-meta">1 platform signal</div>
          </div>

          <div className="adm-kpi-card">
            <div className="adm-kpi-label">
              <span>Close Competitors</span>
              <span
                className={
                  competitorFlaggedCount > 0 ? "adm-dot adm-dot-rose" : "adm-dot adm-dot-emerald"
                }
              />
            </div>
            <div
              className="adm-kpi-value"
              style={{
                color: competitorFlaggedCount > 0 ? "var(--adm-rose-text)" : "var(--adm-emerald-text)",
              }}
            >
              {competitorFlaggedCount}
            </div>
            <div className="adm-kpi-meta">flagged by web check</div>
          </div>
        </div>
      )}

      {ideas.length === 0 ? (
        <div
          className="adm-card"
          style={{
            padding: "48px 24px",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div className={styles.emptyCircle}>
            <MorphIcon icon={Check} size={20} strokeWidth={2.2} />
          </div>
          <div>
            <h2
              className="adm-display"
              style={{ fontSize: 17, margin: "0 0 6px", fontWeight: 600, color: "var(--adm-text)" }}
            >
              Review queue is clear
            </h2>
            <p className="adm-muted" style={{ margin: 0, fontSize: 13.5 }}>
              No idea drafts are waiting in the approval queue. Next poller run will queue candidates here.
            </p>
          </div>
          <Link href="/admin" className="adm-btn adm-btn-ghost adm-btn-sm" style={{ marginTop: 6 }}>
            View all drops →
          </Link>
        </div>
      ) : (
        <PendingList ideas={ideas} />
      )}
    </AdminShell>
  );
}
