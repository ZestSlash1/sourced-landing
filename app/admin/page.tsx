import nextDynamic from "next/dynamic";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/require-admin";
import { listAllIdeasSummary } from "@/lib/idea-drops/repository";
import AdminShell from "./admin-shell";
import IdeasList from "./ideas-list";
import styles from "./overview.module.css";

const LiveGlobeMini = nextDynamic(() => import("./live-globe-mini"), {
  ssr: false,
  loading: () => (
    <section
      className={styles.globeCard}
      aria-label="Live Global Pulse"
      style={{ justifyContent: "center", alignItems: "center" }}
    >
      <span className="adm-mono adm-subtle" style={{ fontSize: 11.5 }}>
        Initializing live pulse…
      </span>
    </section>
  ),
});

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function ExternalLinkIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

export default async function AdminDashboard() {
  const check = await requireAdmin();

  if (check.ok === false && check.status === 401) {
    redirect("/admin/login");
  }

  if (check.ok === false) {
    return (
      <AdminShell active="/admin">
        <div className="adm-card">
          <p className="adm-muted" style={{ margin: 0 }}>
            Signed in, but this account isn&apos;t an admin.
          </p>
        </div>
      </AdminShell>
    );
  }

  const ideas = await listAllIdeasSummary();
  const totalCount = ideas.length;
  const publishedCount = ideas.filter((i) => i.status === "published").length;
  const pendingCount = ideas.filter((i) => i.status === "pending_review").length;
  const draftCount = ideas.filter(
    (i) => i.status === "draft" || i.status === "needs_evidence",
  ).length;
  const featuredCount = ideas.filter((i) => i.featured).length;

  const publishedPct = totalCount > 0 ? Math.round((publishedCount / totalCount) * 100) : 0;
  const pendingPct = totalCount > 0 ? Math.round((pendingCount / totalCount) * 100) : 0;
  const avgDemand =
    totalCount > 0
      ? Math.round(ideas.reduce((sum, i) => sum + (i.demandScore ?? 0), 0) / totalCount)
      : 0;

  return (
    <AdminShell active="/admin" pendingCount={pendingCount}>
      <header className="adm-page-header">
        <div>
          <h1 className="adm-page-title">Drops &amp; Overview</h1>
          <p className="adm-page-sub">
            Directory of ingested, synthesized, and published micro-SaaS drops
          </p>
        </div>

        <div className="adm-page-actions">
          <Link
            href="/feed"
            target="_blank"
            rel="noreferrer"
            className="adm-btn adm-btn-ghost adm-btn-sm"
          >
            <span>Live Feed</span>
            <ExternalLinkIcon />
          </Link>
          <Link
            href="/admin/pending"
            className={`adm-btn adm-btn-sm ${
              pendingCount > 0 ? "adm-btn-primary" : "adm-btn-ghost"
            }`}
          >
            Review Pending ({pendingCount})
          </Link>
        </div>
      </header>

      {/* Bento Overview Strip: 2×2 Linear KPI Grid + Live Global Pulse */}
      <div className={styles.bentoStrip}>
        <div className={`adm-kpi-grid ${styles.kpiBentoGrid}`}>
          <div className="adm-kpi-card">
            <div className="adm-kpi-label">
              <span>Total Drops</span>
              <span className="adm-dot" aria-hidden="true" />
            </div>
            <div className="adm-kpi-value">{totalCount.toLocaleString()}</div>
            <div className="adm-kpi-meta">
              {draftCount.toLocaleString()} drafts · {featuredCount.toLocaleString()} featured
            </div>
          </div>

          <div className="adm-kpi-card">
            <div className="adm-kpi-label">
              <span>Published</span>
              <span className="adm-dot adm-dot-emerald" aria-hidden="true" />
            </div>
            <div className="adm-kpi-value">{publishedCount.toLocaleString()}</div>
            <div className="adm-kpi-meta">{publishedPct}% of total · Live in feed</div>
          </div>

          <div className="adm-kpi-card">
            <div className={styles.kpiCardTop}>
              <div className="adm-kpi-label">
                <span>Pending Review</span>
              </div>
              <Link href="/admin/pending" className={styles.kpiQuickLink}>
                <span>Review</span>
                <ArrowRightIcon />
              </Link>
            </div>
            <div className="adm-kpi-value">{pendingCount.toLocaleString()}</div>
            <div className="adm-kpi-meta">{pendingPct}% of total · Awaiting approval</div>
          </div>

          <div className="adm-kpi-card">
            <div className="adm-kpi-label">
              <span>Avg Demand</span>
              <span className="adm-dot adm-dot-violet" aria-hidden="true" />
            </div>
            <div className="adm-kpi-value">{avgDemand}</div>
            <div className="adm-kpi-meta">
              Out of 100 · Mean across {totalCount.toLocaleString()} drops
            </div>
          </div>
        </div>

        <LiveGlobeMini />
      </div>

      <IdeasList ideas={ideas} />
    </AdminShell>
  );
}
