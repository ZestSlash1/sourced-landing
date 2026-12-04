"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { IdeaDrop } from "@/types/idea-drop";
import type { AdminIdeaSummary } from "@/lib/idea-drops/repository";
import styles from "./overview.module.css";

const STATUS_BADGE: Record<
  string,
  { badgeClass: string; dotClass: string; label: string }
> = {
  draft: {
    badgeClass: "adm-badge adm-badge-neutral",
    dotClass: "adm-dot",
    label: "Draft",
  },
  needs_evidence: {
    badgeClass: "adm-badge adm-badge-rose",
    dotClass: "adm-dot adm-dot-rose",
    label: "Needs Evidence",
  },
  pending_review: {
    badgeClass: "adm-badge adm-badge-amber",
    dotClass: "adm-dot adm-dot-amber",
    label: "Pending Review",
  },
  published: {
    badgeClass: "adm-badge adm-badge-emerald",
    dotClass: "adm-dot adm-dot-emerald",
    label: "Published",
  },
};

const TIER_BADGE: Record<string, string> = {
  free: "adm-badge adm-badge-neutral",
  builder: "adm-badge adm-badge-violet",
  studio: "adm-badge adm-badge-emerald",
};

type FilterStatus = "all" | "published" | "pending_review" | "draft";
type TierFilter = "all" | "free" | "builder" | "studio";
type SortOption = "demand-desc" | "signals-desc" | "updated-desc" | "title-asc";

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

function XIcon() {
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
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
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

function toSummary(saved: IdeaDrop): AdminIdeaSummary {
  return {
    id: saved.id,
    slug: saved.slug,
    title: saved.title,
    category: saved.category,
    tags: Array.isArray(saved.tags) ? saved.tags : [],
    status: saved.status,
    tier: saved.tier,
    featured: saved.featured,
    demandScore: saved.demandScore,
    evidenceCount: Array.isArray(saved.evidence) ? saved.evidence.length : 0,
    updatedAt: saved.updatedAt,
    publishedAt: saved.publishedAt ?? null,
  };
}

export default function IdeasList({ ideas }: { ideas: AdminIdeaSummary[] }) {
  const [localIdeas, setLocalIdeas] = useState<AdminIdeaSummary[]>(ideas);
  useEffect(() => {
    setLocalIdeas(ideas);
  }, [ideas]);

  const [filter, setFilter] = useState<FilterStatus>("all");
  const [tierFilter, setTierFilter] = useState<TierFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>("demand-desc");
  const [search, setSearch] = useState("");

  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of localIdeas) {
      if (item.category && item.category.trim()) {
        set.add(item.category.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [localIdeas]);

  const counts = useMemo(() => {
    return {
      all: localIdeas.length,
      published: localIdeas.filter((i) => i.status === "published").length,
      pending_review: localIdeas.filter((i) => i.status === "pending_review").length,
      draft: localIdeas.filter(
        (i) => i.status === "draft" || i.status === "needs_evidence",
      ).length,
    };
  }, [localIdeas]);

  const filteredIdeas = useMemo(() => {
    let list = localIdeas.filter((idea) => {
      if (filter === "published" && idea.status !== "published") return false;
      if (filter === "pending_review" && idea.status !== "pending_review") return false;
      if (
        filter === "draft" &&
        idea.status !== "draft" &&
        idea.status !== "needs_evidence"
      ) {
        return false;
      }

      if (tierFilter !== "all" && idea.tier !== tierFilter) return false;
      if (categoryFilter !== "all" && idea.category !== categoryFilter) return false;
      if (featuredOnly && !idea.featured) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const matchTitle = idea.title?.toLowerCase().includes(q);
        const matchCat = idea.category?.toLowerCase().includes(q);
        const matchSlug = idea.slug?.toLowerCase().includes(q);
        const matchId = idea.id?.toLowerCase().includes(q);
        const matchTag = idea.tags?.some((t) => t.toLowerCase().includes(q));
        if (!matchTitle && !matchCat && !matchSlug && !matchId && !matchTag) return false;
      }

      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortBy === "demand-desc") {
        return (b.demandScore ?? 0) - (a.demandScore ?? 0);
      }
      if (sortBy === "signals-desc") {
        return (b.evidenceCount ?? 0) - (a.evidenceCount ?? 0);
      }
      if (sortBy === "updated-desc") {
        const dateA = Date.parse(a.updatedAt || a.publishedAt || "1970-01-01");
        const dateB = Date.parse(b.updatedAt || b.publishedAt || "1970-01-01");
        return dateB - dateA;
      }
      if (sortBy === "title-asc") {
        return (a.title || "").localeCompare(b.title || "");
      }
      return 0;
    });

    return list;
  }, [localIdeas, filter, tierFilter, categoryFilter, featuredOnly, sortBy, search]);

  const hasActiveFilters =
    filter !== "all" ||
    tierFilter !== "all" ||
    categoryFilter !== "all" ||
    featuredOnly ||
    Boolean(search.trim());

  function resetAllFilters() {
    setFilter("all");
    setTierFilter("all");
    setCategoryFilter("all");
    setFeaturedOnly(false);
    setSortBy("demand-desc");
    setSearch("");
  }

  async function handleToggleFeatured(idea: AdminIdeaSummary, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();

    const nextFeatured = !idea.featured;
    setMutatingId(idea.id);
    setActionError(null);

    setLocalIdeas((prev) =>
      prev.map((i) => (i.id === idea.id ? { ...i, featured: nextFeatured } : i)),
    );

    try {
      const res = await fetch(`/api/admin/ideas/${encodeURIComponent(idea.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ featured: nextFeatured }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        throw new Error(typeof data.error === "string" ? data.error : `HTTP ${res.status}`);
      }
      const saved = (await res.json()) as IdeaDrop;
      setLocalIdeas((prev) => prev.map((i) => (i.id === idea.id ? toSummary(saved) : i)));
    } catch (err) {
      setLocalIdeas((prev) =>
        prev.map((i) => (i.id === idea.id ? { ...i, featured: idea.featured } : i)),
      );
      setActionError(
        err instanceof Error ? err.message : "Failed to toggle featured status",
      );
    } finally {
      setMutatingId(null);
    }
  }

  async function handleToggleStatus(idea: AdminIdeaSummary, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();

    const nextStatus: IdeaDrop["status"] =
      idea.status === "published" ? "draft" : "published";
    setMutatingId(idea.id);
    setActionError(null);

    setLocalIdeas((prev) =>
      prev.map((i) => (i.id === idea.id ? { ...i, status: nextStatus } : i)),
    );

    try {
      const res = await fetch(`/api/admin/ideas/${encodeURIComponent(idea.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        throw new Error(typeof data.error === "string" ? data.error : `HTTP ${res.status}`);
      }
      const saved = (await res.json()) as IdeaDrop;
      setLocalIdeas((prev) => prev.map((i) => (i.id === idea.id ? toSummary(saved) : i)));
    } catch (err) {
      setLocalIdeas((prev) =>
        prev.map((i) => (i.id === idea.id ? { ...i, status: idea.status } : i)),
      );
      setActionError(
        err instanceof Error ? err.message : "Failed to update idea status",
      );
    } finally {
      setMutatingId(null);
    }
  }

  return (
    <section aria-label="Drops directory">
      {actionError && (
        <div className={styles.errorBanner} role="alert">
          <span>{actionError}</span>
          <button
            type="button"
            className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
          >
            <XIcon />
          </button>
        </div>
      )}

      {/* Multi-Facet Filter Toolbar */}
      <div className={styles.toolbarStack}>
        <div className={styles.toolbarRow}>
          <div className="adm-segmented" role="tablist" aria-label="Filter drops by status">
            <button
              type="button"
              role="tab"
              aria-selected={filter === "all"}
              className={`adm-segmented-btn ${filter === "all" ? "is-active" : ""}`}
              onClick={() => setFilter("all")}
            >
              All <span className="adm-mono adm-subtle">({counts.all})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "published"}
              className={`adm-segmented-btn ${filter === "published" ? "is-active" : ""}`}
              onClick={() => setFilter("published")}
            >
              Published <span className="adm-mono adm-subtle">({counts.published})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "pending_review"}
              className={`adm-segmented-btn ${
                filter === "pending_review" ? "is-active" : ""
              }`}
              onClick={() => setFilter("pending_review")}
            >
              Pending <span className="adm-mono adm-subtle">({counts.pending_review})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "draft"}
              className={`adm-segmented-btn ${filter === "draft" ? "is-active" : ""}`}
              onClick={() => setFilter("draft")}
            >
              Drafts <span className="adm-mono adm-subtle">({counts.draft})</span>
            </button>
          </div>

          <div className={styles.searchWrap}>
            <span className={styles.searchIcon} aria-hidden="true">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </span>
            <input
              type="text"
              className={`adm-input ${styles.searchInput}`}
              placeholder="Search title, category, tag, slug, ID…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search drops"
            />
            {search && (
              <button
                type="button"
                className={styles.searchClear}
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                <XIcon />
              </button>
            )}
          </div>
        </div>

        <div className="adm-toolbar" style={{ marginBottom: 0, justifyContent: "space-between" }}>
          <div className={styles.toolbarGroup}>
            <select
              aria-label="Filter by Tier"
              className="adm-select"
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value as TierFilter)}
            >
              <option value="all">All Tiers</option>
              <option value="free">Free Tier</option>
              <option value="builder">Builder Tier</option>
              <option value="studio">Studio Tier</option>
            </select>

            <select
              aria-label="Filter by Category"
              className="adm-select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              style={{ maxWidth: 200 }}
            >
              <option value="all">All Categories ({categories.length})</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <button
              type="button"
              aria-pressed={featuredOnly}
              onClick={() => setFeaturedOnly((v) => !v)}
              className={`adm-btn adm-btn-sm adm-btn-ghost ${styles.featuredFilterBtn} ${
                featuredOnly ? styles.isOn : ""
              }`}
            >
              <StarIcon filled={featuredOnly} />
              <span>Featured</span>
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="adm-btn adm-btn-sm adm-btn-ghost"
              >
                <span>Reset</span>
                <XIcon />
              </button>
            )}
          </div>

          <div className={styles.toolbarGroup} style={{ marginLeft: "auto" }}>
            <span className="adm-mono adm-subtle" style={{ fontSize: 11.5 }}>
              {filteredIdeas.length} / {localIdeas.length} drops
            </span>

            <select
              aria-label="Sort ideas"
              className="adm-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
            >
              <option value="demand-desc">Sort: Demand ↓</option>
              <option value="signals-desc">Sort: Signals ↓</option>
              <option value="updated-desc">Sort: Updated ↓</option>
              <option value="title-asc">Sort: Title A–Z</option>
            </select>
          </div>
        </div>
      </div>

      {/* Linear-Style Drops Table */}
      <div className="adm-table-wrap">
        {filteredIdeas.length === 0 ? (
          <div className={styles.emptyState}>
            <p style={{ margin: "0 0 6px", fontSize: 14, fontWeight: 500, color: "var(--adm-text)" }}>
              No idea drops match the selected criteria.
            </p>
            <p className="adm-mono adm-subtle" style={{ fontSize: 12, margin: "0 0 14px" }}>
              Adjust your search terms, tier, category, or status filters.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                className="adm-btn adm-btn-ghost adm-btn-sm"
                onClick={resetAllFilters}
              >
                Reset all filters
              </button>
            )}
          </div>
        ) : (
          <table className="adm-table">
            <thead>
              <tr>
                <th style={{ width: 42 }} aria-label="Featured" />
                <th>Drop</th>
                <th>Tier</th>
                <th>Status</th>
                <th>Demand</th>
                <th>Signals</th>
                <th>Updated</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredIdeas.map((idea) => {
                const statusMeta = STATUS_BADGE[idea.status] ?? STATUS_BADGE.draft;
                const tierClass = TIER_BADGE[idea.tier] ?? TIER_BADGE.free;
                const signalsCount = idea.evidenceCount ?? 0;
                const demandScore = Math.round(idea.demandScore ?? 0);
                const demandPercent = Math.min(100, Math.max(0, demandScore));
                const isMutating = mutatingId === idea.id;
                const isHighDemand = demandPercent >= 80;

                return (
                  <tr key={idea.id} className={styles.tableRow}>
                    <td>
                      <button
                        type="button"
                        onClick={(e) => handleToggleFeatured(idea, e)}
                        disabled={isMutating}
                        title={
                          idea.featured
                            ? "Featured drop (click to unfeature)"
                            : "Click to mark as featured"
                        }
                        aria-label={
                          idea.featured ? `Unfeature ${idea.title}` : `Feature ${idea.title}`
                        }
                        className={`${styles.starBtn} ${
                          idea.featured ? styles.isFeatured : ""
                        }`}
                      >
                        <StarIcon filled={Boolean(idea.featured)} />
                      </button>
                    </td>

                    <td>
                      <div className={styles.dropCell}>
                        <div className={styles.dropTitleRow}>
                          <Link
                            href={`/admin/ideas/${idea.id}`}
                            className={styles.dropTitleLink}
                          >
                            {idea.title}
                          </Link>
                          {idea.featured && (
                            <span className="adm-badge adm-badge-amber">Featured</span>
                          )}
                        </div>
                        <div className={styles.dropSub}>
                          <span>{idea.category}</span>
                          <span>·</span>
                          <span className="adm-mono">{idea.slug}</span>
                        </div>
                      </div>
                    </td>

                    <td>
                      <span className={tierClass} style={{ textTransform: "uppercase" }}>
                        {idea.tier}
                      </span>
                    </td>

                    <td>
                      <span className={statusMeta.badgeClass}>
                        <span className={statusMeta.dotClass} aria-hidden="true" />
                        {statusMeta.label}
                      </span>
                    </td>

                    <td>
                      <div className={styles.demandCell}>
                        <span className={styles.demandValue}>{demandScore}</span>
                        <span className={styles.demandTrack} aria-hidden="true">
                          <span
                            className={`${styles.demandFill} ${
                              isHighDemand ? styles.demandFillHigh : ""
                            }`}
                            style={{ width: `${demandPercent}%` }}
                          />
                        </span>
                      </div>
                    </td>

                    <td className="adm-mono adm-muted">{signalsCount}</td>

                    <td className="adm-mono adm-subtle" style={{ fontSize: 11.5 }}>
                      {idea.updatedAt
                        ? new Date(idea.updatedAt).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                          })
                        : "—"}
                    </td>

                    <td style={{ textAlign: "right" }}>
                      <div className={styles.rowActions}>
                        {idea.status === "published" && (
                          <a
                            href={`/feed/${idea.slug}`}
                            target="_blank"
                            rel="noreferrer"
                            title="View live drop on feed"
                            className="adm-btn adm-btn-ghost adm-btn-sm"
                          >
                            <span>Feed</span>
                            <ExternalLinkIcon />
                          </a>
                        )}

                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={(e) => handleToggleStatus(idea, e)}
                          title={
                            idea.status === "published"
                              ? "Unpublish to draft"
                              : idea.status === "pending_review"
                              ? "Approve and publish live"
                              : "Publish drop live"
                          }
                          className={`adm-btn adm-btn-sm ${
                            idea.status === "published"
                              ? "adm-btn-ghost"
                              : "adm-btn-primary"
                          }`}
                        >
                          {isMutating
                            ? "…"
                            : idea.status === "published"
                            ? "Unpublish"
                            : idea.status === "pending_review"
                            ? "Approve"
                            : "Publish"}
                        </button>

                        <Link
                          href={`/admin/ideas/${idea.id}`}
                          className="adm-btn adm-btn-sm"
                        >
                          <span>Edit</span>
                          <ArrowRightIcon />
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
