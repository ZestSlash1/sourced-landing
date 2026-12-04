"use client";

import Link from "next/link";
import { useState, useMemo } from "react";
import { AnimatePresence, motion, type Variants } from "framer-motion";
import { MorphIcon } from "morphicons/react";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Pencil,
  Search,
  X,
  Zap,
} from "lucide";
import type { IdeaDrop } from "@/types/idea-drop";
import CompetitiveLandscapePanel from "./competitive-landscape-panel";
import ReviewActions from "./review-actions";
import styles from "./pending.module.css";

const listVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.04 } },
};

const cardVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 260, damping: 28 } },
  exit: { opacity: 0, scale: 0.98, transition: { duration: 0.16 } },
};

type FilterCategory = "all" | "crossPlatform" | "singleSource" | "competitor";
type SortOption = "demandDesc" | "demandAsc" | "evidenceDesc" | "titleAsc";

const TIER_BADGE: Record<IdeaDrop["tier"], string> = {
  free: "adm-badge adm-badge-neutral",
  builder: "adm-badge adm-badge-violet",
  studio: "adm-badge adm-badge-emerald",
};

function formatQueueDate(raw?: string | null): string {
  if (!raw) return "—";
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return "—";
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export default function PendingList({ ideas: initialIdeas }: { ideas: IdeaDrop[] }) {
  const [ideas, setIdeas] = useState<IdeaDrop[]>(initialIdeas);
  const [filter, setFilter] = useState<FilterCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("demandDesc");

  const [expandedBriefs, setExpandedBriefs] = useState<Record<string, boolean>>({});

  const [quickEditingId, setQuickEditingId] = useState<string | null>(null);
  const [quickEditData, setQuickEditData] = useState<{
    title: string;
    category: string;
    tier: IdeaDrop["tier"];
    demandScore: number;
    problemSummary: string;
  } | null>(null);
  const [quickEditSaving, setQuickEditSaving] = useState(false);
  const [quickEditError, setQuickEditError] = useState<string | null>(null);

  const toggleBriefExpand = (id: string) => {
    setExpandedBriefs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const startQuickEdit = (idea: IdeaDrop) => {
    setQuickEditingId(idea.id);
    setQuickEditData({
      title: idea.title,
      category: idea.category,
      tier: idea.tier,
      demandScore: idea.demandScore,
      problemSummary: idea.problem?.summary || "",
    });
    setQuickEditError(null);
  };

  const cancelQuickEdit = () => {
    setQuickEditingId(null);
    setQuickEditData(null);
    setQuickEditError(null);
  };

  async function saveQuickEdit(ideaId: string) {
    if (!quickEditData) return;
    setQuickEditSaving(true);
    setQuickEditError(null);

    const idea = ideas.find((i) => i.id === ideaId);
    if (!idea) {
      setQuickEditSaving(false);
      return;
    }

    try {
      const patch = {
        title: quickEditData.title,
        category: quickEditData.category,
        tier: quickEditData.tier,
        demandScore: Number(quickEditData.demandScore),
        problem: {
          ...idea.problem,
          summary: quickEditData.problemSummary,
        },
      };

      const res = await fetch(`/api/admin/ideas/${ideaId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Save failed (${res.status})`);
      }

      setIdeas((prev) =>
        prev.map((i) =>
          i.id === ideaId
            ? {
                ...i,
                title: quickEditData.title,
                category: quickEditData.category,
                tier: quickEditData.tier,
                demandScore: quickEditData.demandScore,
                problem: {
                  ...i.problem,
                  summary: quickEditData.problemSummary,
                },
              }
            : i
        )
      );

      setQuickEditingId(null);
      setQuickEditData(null);
    } catch (err: unknown) {
      setQuickEditError(err instanceof Error ? err.message : "Failed to save quick edit");
    } finally {
      setQuickEditSaving(false);
    }
  }

  const handleStatusChange = (ideaId: string) => {
    setTimeout(() => {
      setIdeas((prev) => prev.filter((i) => i.id !== ideaId));
    }, 1200);
  };

  const counts = useMemo(() => {
    let crossPlatform = 0;
    let singleSource = 0;
    let competitor = 0;

    for (const idea of ideas) {
      const pCount = idea.platformCount ?? new Set(idea.evidence.map((e) => e.platform)).size;
      if (pCount >= 2) crossPlatform++;
      else singleSource++;
      if (idea.competitiveLandscape?.verdict === "close_competitor_exists") competitor++;
    }

    return { all: ideas.length, crossPlatform, singleSource, competitor };
  }, [ideas]);

  const filteredIdeas = useMemo(() => {
    return ideas
      .filter((idea) => {
        const platformCount = idea.platformCount ?? new Set(idea.evidence.map((e) => e.platform)).size;
        const isCross = platformCount >= 2;
        const isCompetitor = idea.competitiveLandscape?.verdict === "close_competitor_exists";

        if (filter === "crossPlatform" && !isCross) return false;
        if (filter === "singleSource" && isCross) return false;
        if (filter === "competitor" && !isCompetitor) return false;

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchTitle = idea.title.toLowerCase().includes(q);
          const matchCategory = idea.category.toLowerCase().includes(q);
          const matchSummary = idea.problem?.summary?.toLowerCase().includes(q);
          const matchTags = idea.tags?.some((t) => t.toLowerCase().includes(q));
          const matchEvidence = idea.evidence?.some(
            (e) => e.quote.toLowerCase().includes(q) || e.platform.toLowerCase().includes(q)
          );
          if (!matchTitle && !matchCategory && !matchSummary && !matchTags && !matchEvidence) {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        if (sortBy === "demandDesc") return (b.demandScore || 0) - (a.demandScore || 0);
        if (sortBy === "demandAsc") return (a.demandScore || 0) - (b.demandScore || 0);
        if (sortBy === "evidenceDesc") return (b.evidence?.length || 0) - (a.evidence?.length || 0);
        if (sortBy === "titleAsc") return a.title.localeCompare(b.title);
        return 0;
      });
  }, [ideas, filter, searchQuery, sortBy]);

  return (
    <div>
      {/* Search & Filter Toolbar */}
      <div className={`adm-card-tight ${styles.toolbarCard}`}>
        <div className={`adm-toolbar ${styles.toolbarRow}`} style={{ marginBottom: 0 }}>
          <div className="adm-segmented" role="tablist" aria-label="Filter pending candidates">
            {(
              [
                { id: "all", label: `All (${counts.all})` },
                { id: "crossPlatform", label: `Cross-Platform (${counts.crossPlatform})` },
                { id: "singleSource", label: `Single-Source (${counts.singleSource})` },
                { id: "competitor", label: `Competitor Flagged (${counts.competitor})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`adm-segmented-btn ${filter === tab.id ? "is-active" : ""}`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className={styles.sortGroup}>
            <span className={styles.sortLabel}>Sort</span>
            <select
              className="adm-select"
              aria-label="Sort pending candidates"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
            >
              <option value="demandDesc">Demand (High → Low)</option>
              <option value="demandAsc">Demand (Low → High)</option>
              <option value="evidenceDesc">Most Evidence Signals</option>
              <option value="titleAsc">Title (A → Z)</option>
            </select>
          </div>
        </div>

        <div className={styles.searchWrap}>
          <span className={styles.searchIcon} aria-hidden="true">
            <MorphIcon icon={Search} size={14} />
          </span>
          <input
            className={`adm-input ${styles.searchInput}`}
            placeholder="Search pending candidates by title, category, problem thesis, tags, or complaint quotes..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className={styles.searchClear}
              aria-label="Clear search"
            >
              <MorphIcon icon={X} size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Empty Filter State */}
      {filteredIdeas.length === 0 && (
        <div className="adm-card" style={{ padding: "40px 20px", textAlign: "center" }}>
          <p className="adm-muted" style={{ margin: "0 0 12px", fontSize: 13.5 }}>
            No pending idea drops match your current filter criteria.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter("all");
              setSearchQuery("");
            }}
            className="adm-btn adm-btn-ghost adm-btn-sm"
          >
            Clear Filters
          </button>
        </div>
      )}

      {/* Pending Idea Cards */}
      <motion.div variants={listVariants} initial="hidden" animate="show" className={styles.queueStack}>
        <AnimatePresence>
          {filteredIdeas.map((idea) => {
            const platformCount = idea.platformCount ?? new Set(idea.evidence.map((e) => e.platform)).size;
            const crossPlatform = idea.crossPlatform ?? platformCount >= 2;
            const isExpanded = Boolean(expandedBriefs[idea.id]);
            const isQuickEditing = quickEditingId === idea.id;
            const hasCompetitor = idea.competitiveLandscape?.verdict === "close_competitor_exists";
            const demandClamped = Math.min(100, Math.max(0, idea.demandScore || 0));
            const dateLabel = formatQueueDate(idea.updatedAt || idea.publishedAt);

            return (
              <motion.article
                key={idea.id}
                variants={cardVariants}
                exit="exit"
                layout
                className={`adm-card ${styles.triageCard} ${crossPlatform ? styles.triageCardCross : ""}`}
              >
                {/* Header */}
                <div className={styles.triageHeader}>
                  <div className={styles.triageTitleBlock}>
                    <div className={styles.triageTitleRow}>
                      <h2 className={styles.triageTitle}>{idea.title}</h2>
                      <span className={TIER_BADGE[idea.tier] ?? "adm-badge adm-badge-neutral"}>
                        {idea.tier}
                      </span>
                    </div>

                    <div className={styles.triageMeta}>
                      <span>{idea.category}</span>
                      <span className={styles.metaSep}>·</span>
                      <span className={styles.demandInline}>
                        <span>Demand</span>
                        <span className={styles.demandValue}>{idea.demandScore}/100</span>
                        <span className={styles.demandTrack} aria-hidden="true">
                          <span
                            className={`${styles.demandFill} ${
                              demandClamped >= 80 ? styles.demandFillHigh : ""
                            }`}
                            style={{ width: `${demandClamped}%` }}
                          />
                        </span>
                      </span>
                      <span className={styles.metaSep}>·</span>
                      <span className={crossPlatform ? styles.metaCross : undefined}>
                        {crossPlatform && <MorphIcon icon={Zap} size={11} />}
                        {crossPlatform ? `${platformCount}+ platforms` : "1 platform"}
                      </span>
                      <span className={styles.metaSep}>·</span>
                      <span>{idea.evidence?.length || 0} signals</span>
                      <span className={styles.metaSep}>·</span>
                      <span>{dateLabel}</span>
                      {hasCompetitor && (
                        <>
                          <span className={styles.metaSep}>·</span>
                          <span className={styles.metaCompetitor}>
                            <MorphIcon icon={AlertTriangle} size={11} />
                            Close competitor
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Top Action Buttons */}
                  <div className={styles.triageTopActions}>
                    <button
                      type="button"
                      onClick={() => (isQuickEditing ? cancelQuickEdit() : startQuickEdit(idea))}
                      className="adm-btn adm-btn-ghost adm-btn-sm"
                    >
                      <MorphIcon icon={Pencil} size={12} />
                      {isQuickEditing ? "Cancel Edit" : "Quick Edit"}
                    </button>
                    <Link href={`/admin/ideas/${idea.id}`} className="adm-btn adm-btn-sm">
                      Drop Studio
                      <MorphIcon icon={ArrowUpRight} size={12} />
                    </Link>
                  </div>
                </div>

                {/* Inline Quick-Edit Form */}
                <AnimatePresence>
                  {isQuickEditing && quickEditData && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className={styles.quickEditBox}
                    >
                      <div className={styles.quickEditTitle}>
                        <MorphIcon icon={Pencil} size={12} />
                        Inline Quick Edit
                      </div>

                      <div className={styles.quickEditGrid}>
                        <div>
                          <label className={styles.fieldLabel}>Title</label>
                          <input
                            className="adm-input"
                            style={{ width: "100%" }}
                            value={quickEditData.title}
                            onChange={(e) =>
                              setQuickEditData((prev) => (prev ? { ...prev, title: e.target.value } : null))
                            }
                          />
                        </div>
                        <div>
                          <label className={styles.fieldLabel}>Category</label>
                          <input
                            className="adm-input"
                            style={{ width: "100%" }}
                            value={quickEditData.category}
                            onChange={(e) =>
                              setQuickEditData((prev) => (prev ? { ...prev, category: e.target.value } : null))
                            }
                          />
                        </div>
                      </div>

                      <div className={styles.quickEditGrid}>
                        <div>
                          <label className={styles.fieldLabel}>Tier</label>
                          <select
                            className="adm-select"
                            style={{ width: "100%" }}
                            value={quickEditData.tier}
                            onChange={(e) =>
                              setQuickEditData((prev) =>
                                prev ? { ...prev, tier: e.target.value as IdeaDrop["tier"] } : null
                              )
                            }
                          >
                            <option value="free">free</option>
                            <option value="builder">builder</option>
                            <option value="studio">studio</option>
                          </select>
                        </div>
                        <div>
                          <label className={styles.fieldLabel}>Demand Score (0–100)</label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            className="adm-input adm-mono"
                            style={{ width: "100%" }}
                            value={quickEditData.demandScore}
                            onChange={(e) =>
                              setQuickEditData((prev) =>
                                prev ? { ...prev, demandScore: Number(e.target.value) } : null
                              )
                            }
                          />
                        </div>
                      </div>

                      <div>
                        <label className={styles.fieldLabel}>Problem Summary</label>
                        <textarea
                          className="adm-textarea"
                          style={{ minHeight: 68 }}
                          value={quickEditData.problemSummary}
                          onChange={(e) =>
                            setQuickEditData((prev) =>
                              prev ? { ...prev, problemSummary: e.target.value } : null
                            )
                          }
                        />
                      </div>

                      {quickEditError && (
                        <p style={{ color: "var(--adm-rose-text)", fontSize: 12, margin: 0 }}>
                          {quickEditError}
                        </p>
                      )}

                      <div style={{ display: "flex", gap: 8 }}>
                        <button
                          type="button"
                          disabled={quickEditSaving}
                          onClick={() => saveQuickEdit(idea.id)}
                          className="adm-btn adm-btn-primary adm-btn-sm"
                        >
                          {quickEditSaving ? "Saving..." : "Save Quick Edit"}
                        </button>
                        <button
                          type="button"
                          disabled={quickEditSaving}
                          onClick={cancelQuickEdit}
                          className="adm-btn adm-btn-ghost adm-btn-sm"
                        >
                          Cancel
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Problem Summary Thesis */}
                {!isQuickEditing && (
                  <p className={styles.problemThesis}>
                    {idea.problem?.summary || "No problem summary recorded."}
                  </p>
                )}

                {/* Evidence Quotes Preview & Dossier Toggle */}
                <div className={styles.signalsSection}>
                  <div className={styles.signalsHeader}>
                    <span className={styles.signalsLabel}>
                      Originating Complaints · {idea.evidence?.length || 0} signals across {platformCount} platforms
                    </span>

                    <button
                      type="button"
                      onClick={() => toggleBriefExpand(idea.id)}
                      className={styles.expandBtn}
                    >
                      {isExpanded ? "Collapse brief preview" : "Expand full quotes & brief preview"}
                      <MorphIcon icon={isExpanded ? ChevronUp : ChevronDown} size={13} />
                    </button>
                  </div>

                  <ul className={styles.evidenceList}>
                    {(idea.evidence || []).map((e, idx) => (
                      <li key={`${e.url}-${idx}`} className={styles.evidenceItem}>
                        <a
                          href={e.url}
                          target="_blank"
                          rel="noreferrer"
                          className={styles.evidenceSource}
                        >
                          {e.platform}
                          {e.subforum ? `/${e.subforum}` : ""}
                        </a>
                        <span>
                          {isExpanded ? e.quote : `${e.quote.slice(0, 140)}${e.quote.length > 140 ? "..." : ""}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Expanded Build Brief Inspection Dossier */}
                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className={styles.dossier}
                    >
                      <div className={styles.dossierTitle}>
                        Deep-Dive Specification &amp; Build Brief Preview
                      </div>

                      <div className={styles.dossierGrid2}>
                        <div>
                          <div className={styles.dossierSubhead}>Target User</div>
                          <p className={styles.dossierText}>
                            {idea.problem?.whoFeelsIt || "Not specified"}
                          </p>
                        </div>
                        <div>
                          <div className={styles.dossierSubhead}>Why Now Catalyst</div>
                          <p className={styles.dossierText}>{idea.whyNow || "Not specified"}</p>
                        </div>
                      </div>

                      {idea.buildBrief?.coreLoop && idea.buildBrief.coreLoop.length > 0 && (
                        <div className={styles.dossierSection}>
                          <div className={styles.dossierSubhead}>Core Loop Steps</div>
                          <div className={styles.coreLoopList}>
                            {idea.buildBrief.coreLoop.map((step, sIdx) => (
                              <div key={sIdx} className={styles.coreLoopStep}>
                                <span className={styles.coreLoopNum}>{sIdx + 1}</span>
                                <span>{step}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className={`${styles.dossierSection} ${styles.dossierGrid2}`}>
                        <div>
                          <span className="adm-badge adm-badge-emerald">MVP Scope</span>
                          <ul className={styles.scopeList}>
                            {(idea.buildBrief?.mvpScope || []).map((item, mIdx) => (
                              <li key={mIdx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <span className="adm-badge adm-badge-rose">Explicitly Cut</span>
                          <ul className={styles.scopeList}>
                            {(idea.buildBrief?.explicitlyCut || []).map((item, cIdx) => (
                              <li key={cIdx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {idea.matchedApis && idea.matchedApis.length > 0 && (
                        <div className={styles.dossierSection}>
                          <div className={styles.dossierSubhead}>Matched APIs</div>
                          <div className={styles.apiChips}>
                            {idea.matchedApis.map((api, aIdx) => (
                              <span key={aIdx} className="adm-badge adm-badge-violet">
                                {api.name} ({api.freeTierLimit})
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Competitive Landscape + Review Actions */}
                <div className={styles.triageFooter}>
                  <CompetitiveLandscapePanel ideaId={idea.id} landscape={idea.competitiveLandscape} />
                  <ReviewActions
                    ideaId={idea.id}
                    hasCloseCompetitor={hasCompetitor}
                    onStatusChange={() => handleStatusChange(idea.id)}
                  />
                </div>
              </motion.article>
            );
          })}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
