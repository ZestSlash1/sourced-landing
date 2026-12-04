"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useInView, useMotionValue, useSpring, type Variants } from "framer-motion";
import type { Breakdown } from "@/lib/analytics/queries";
import type { PipelineRunRow } from "@/lib/ingest/pipeline-runs-repository";
import type { ACCENTS } from "./accents";
import { statCardVariants } from "./stat-card";

const gridVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.04 } },
};

const BREAKDOWN_ACCENTS: Record<
  keyof typeof ACCENTS,
  { bar: string; badgeClass: string }
> = {
  violet: { bar: "#7C3AED", badgeClass: "adm-badge adm-badge-violet" },
  sky: { bar: "#38BDF8", badgeClass: "adm-badge adm-badge-sky" },
  sun: { bar: "#F59E0B", badgeClass: "adm-badge adm-badge-amber" },
  coral: { bar: "#F43F5E", badgeClass: "adm-badge adm-badge-rose" },
};

export function StatGrid({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      className="adm-kpi-grid"
      style={{ marginBottom: 20 }}
      variants={gridVariants}
      initial="hidden"
      animate="show"
    >
      {children}
    </motion.div>
  );
}

function BreakdownBar({ fraction, color }: { fraction: number; color: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const isInView = useInView(ref, { once: true, margin: "-40px" });
  const progress = useMotionValue(0);
  const spring = useSpring(progress, { stiffness: 220, damping: 28 });

  useEffect(() => {
    if (isInView) progress.set(fraction);
  }, [isInView, fraction, progress]);

  return (
    <motion.div
      ref={ref}
      style={{
        height: "100%",
        width: "100%",
        transformOrigin: "left",
        background: color,
        scaleX: spring,
        borderRadius: 999,
      }}
    />
  );
}

export function BreakdownCard({
  title,
  rows,
  accent,
}: {
  title: string;
  rows: Breakdown[];
  accent: keyof typeof ACCENTS;
}) {
  const palette = BREAKDOWN_ACCENTS[accent];
  const top = rows.slice(0, 8);
  const max = top.length > 0 ? top[0].count : 0;
  const totalCount = useMemo(() => rows.reduce((sum, r) => sum + r.count, 0), [rows]);

  return (
    <motion.div variants={statCardVariants} className="adm-card is-interactive">
      <div className="adm-panel-header">
        <h2 className="adm-panel-title">{title}</h2>
        {totalCount > 0 && (
          <span className="adm-badge adm-badge-neutral">
            {totalCount.toLocaleString()} total
          </span>
        )}
      </div>

      {top.length === 0 ? (
        <p className="adm-muted" style={{ fontSize: 13, margin: 0 }}>
          No data yet.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
          {top.map((row) => {
            const fraction = max > 0 ? Math.max(0.05, row.count / max) : 0;
            const pct = totalCount > 0 ? (row.count / totalCount) * 100 : 0;
            return (
              <div key={row.label}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    fontSize: 13,
                    marginBottom: 5,
                    gap: 12,
                  }}
                >
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      color: "var(--adm-text)",
                      fontWeight: 500,
                    }}
                    title={row.label}
                  >
                    {row.label || "Direct / Unknown"}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    <span className={palette.badgeClass}>{pct.toFixed(1)}%</span>
                    <span
                      className="adm-mono adm-muted"
                      style={{
                        fontSize: 12,
                        minWidth: 40,
                        textAlign: "right",
                      }}
                    >
                      {row.count.toLocaleString()}
                    </span>
                  </div>
                </div>
                <div
                  style={{
                    height: 4,
                    borderRadius: 999,
                    background: "rgba(255, 255, 255, 0.06)",
                    overflow: "hidden",
                  }}
                >
                  <BreakdownBar fraction={fraction} color={palette.bar} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}

export function BreakdownGrid({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
        gap: 14,
        marginBottom: 20,
      }}
      variants={gridVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, margin: "-60px" }}
    >
      {children}
    </motion.div>
  );
}

export function ProviderMixCard({ pipelineRuns }: { pipelineRuns: PipelineRunRow[] }) {
  const ollamaCalls = pipelineRuns.reduce((sum, r) => sum + r.ollamaCalls, 0);
  const openrouterCalls = pipelineRuns.reduce((sum, r) => sum + r.openrouterCalls, 0);
  const fallbacks = pipelineRuns.reduce((sum, r) => sum + r.classifierFallbacks, 0);
  const totalClassifierCalls = ollamaCalls + openrouterCalls;
  const ollamaPct = totalClassifierCalls > 0 ? (ollamaCalls / totalClassifierCalls) * 100 : 0;
  const openrouterPct = totalClassifierCalls > 0 ? 100 - ollamaPct : 0;

  const omnirouteCalls = pipelineRuns.reduce((sum, r) => sum + (r.omnirouteCalls || 0), 0);
  const draftOpenrouterCalls = pipelineRuns.reduce(
    (sum, r) => sum + (r.draftOpenrouterCalls || 0),
    0,
  );
  const totalDraftCalls = omnirouteCalls + draftOpenrouterCalls;
  const omniroutePct = totalDraftCalls > 0 ? (omnirouteCalls / totalDraftCalls) * 100 : 0;
  const draftOpenrouterPct = totalDraftCalls > 0 ? 100 - omniroutePct : 0;

  return (
    <motion.section
      variants={statCardVariants}
      className="adm-card"
      style={{ marginBottom: 20 }}
    >
      <div className="adm-panel-header" style={{ flexWrap: "wrap" }}>
        <div>
          <h2 className="adm-panel-title">Classification &amp; Drafting Provider Mix</h2>
          <p className="adm-mono adm-subtle" style={{ fontSize: 11, margin: "3px 0 0" }}>
            Last {pipelineRuns.length} runs · Local Ollama / OmniRoute vs OpenRouter fallback
          </p>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <span className="adm-badge adm-badge-sky">Local: {ollamaPct.toFixed(1)}%</span>
          <span className="adm-badge adm-badge-rose">Cloud: {openrouterPct.toFixed(1)}%</span>
        </div>
      </div>

      {totalClassifierCalls === 0 && totalDraftCalls === 0 ? (
        <p className="adm-muted" style={{ fontSize: 13, margin: 0 }}>
          No classification or drafting calls recorded yet.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Section 1: Classification Calls */}
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <span
                className="adm-mono adm-muted"
                style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.05em" }}
              >
                1. Signal Classification ({totalClassifierCalls.toLocaleString()} calls)
              </span>
              <span className="adm-mono adm-muted" style={{ fontSize: 11 }}>
                Fallbacks:{" "}
                <strong
                  style={{
                    color: fallbacks > 0 ? "var(--adm-rose)" : "var(--adm-emerald)",
                  }}
                >
                  {fallbacks}
                </strong>
              </span>
            </div>

            <div
              style={{
                display: "flex",
                height: 8,
                borderRadius: 999,
                overflow: "hidden",
                background: "rgba(255, 255, 255, 0.06)",
                marginBottom: 10,
                border: "1px solid var(--adm-border)",
              }}
            >
              {ollamaPct > 0 && (
                <div
                  style={{
                    width: `${ollamaPct}%`,
                    background: "var(--adm-sky)",
                    transition: "width 0.4s ease",
                  }}
                  title={`Ollama: ${ollamaCalls} (${ollamaPct.toFixed(1)}%)`}
                />
              )}
              {openrouterPct > 0 && (
                <div
                  style={{
                    width: `${openrouterPct}%`,
                    background: "var(--adm-rose)",
                    transition: "width 0.4s ease",
                  }}
                  title={`OpenRouter: ${openrouterCalls} (${openrouterPct.toFixed(1)}%)`}
                />
              )}
            </div>

            <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: 12.5 }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 2,
                    background: "var(--adm-sky)",
                  }}
                />
                <span className="adm-muted">Ollama (Local):</span>
                <span className="adm-mono" style={{ fontWeight: 600 }}>
                  {ollamaCalls.toLocaleString()}
                </span>
                <span className="adm-badge adm-badge-sky">{ollamaPct.toFixed(1)}%</span>
              </span>

              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 2,
                    background: "var(--adm-rose)",
                  }}
                />
                <span className="adm-muted">OpenRouter (Cloud):</span>
                <span className="adm-mono" style={{ fontWeight: 600 }}>
                  {openrouterCalls.toLocaleString()}
                </span>
                <span className="adm-badge adm-badge-rose">{openrouterPct.toFixed(1)}%</span>
              </span>
            </div>
          </div>

          {/* Section 2: Draft Generation Calls */}
          {totalDraftCalls > 0 && (
            <div style={{ paddingTop: 14, borderTop: "1px solid var(--adm-border)" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 8,
                }}
              >
                <span
                  className="adm-mono adm-muted"
                  style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.05em" }}
                >
                  2. Idea Drop Synthesis ({totalDraftCalls.toLocaleString()} calls)
                </span>
              </div>

              <div
                style={{
                  display: "flex",
                  height: 8,
                  borderRadius: 999,
                  overflow: "hidden",
                  background: "rgba(255, 255, 255, 0.06)",
                  marginBottom: 10,
                  border: "1px solid var(--adm-border)",
                }}
              >
                {omniroutePct > 0 && (
                  <div
                    style={{
                      width: `${omniroutePct}%`,
                      background: "var(--adm-violet)",
                      transition: "width 0.4s ease",
                    }}
                    title={`OmniRoute: ${omnirouteCalls} (${omniroutePct.toFixed(1)}%)`}
                  />
                )}
                {draftOpenrouterPct > 0 && (
                  <div
                    style={{
                      width: `${draftOpenrouterPct}%`,
                      background: "var(--adm-amber)",
                      transition: "width 0.4s ease",
                    }}
                    title={`OpenRouter Drafts: ${draftOpenrouterCalls} (${draftOpenrouterPct.toFixed(1)}%)`}
                  />
                )}
              </div>

              <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: 12.5 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 2,
                      background: "var(--adm-violet-soft)",
                    }}
                  />
                  <span className="adm-muted">OmniRoute (Self-hosted):</span>
                  <span className="adm-mono" style={{ fontWeight: 600 }}>
                    {omnirouteCalls.toLocaleString()}
                  </span>
                  <span className="adm-badge adm-badge-violet">{omniroutePct.toFixed(1)}%</span>
                </span>

                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 2,
                      background: "var(--adm-amber)",
                    }}
                  />
                  <span className="adm-muted">OpenRouter Drafts:</span>
                  <span className="adm-mono" style={{ fontWeight: 600 }}>
                    {draftOpenrouterCalls.toLocaleString()}
                  </span>
                  <span className="adm-badge adm-badge-amber">
                    {draftOpenrouterPct.toFixed(1)}%
                  </span>
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </motion.section>
  );
}

function countRunErrors(run: PipelineRunRow): number {
  return (
    run.errors.length +
    run.embeddingErrors.length +
    run.classificationErrors.length +
    run.competitiveCheckErrors.length +
    (run.funnel?.arbiterErrors?.length || 0)
  );
}

/**
 * Interactive 7-column Pipeline Run Inspector with slide-over Run Telemetry Drawer.
 */
export function PipelineTableCard({ pipelineRuns }: { pipelineRuns: PipelineRunRow[] }) {
  const [filterStatus, setFilterStatus] = useState<"all" | "success" | "errors">("all");
  const [filterEngine, setFilterEngine] = useState<"all" | "tiered" | "standard">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const filteredRuns = useMemo(() => {
    return pipelineRuns.filter((run) => {
      const totalErrors = countRunErrors(run);
      if (filterStatus === "success" && totalErrors > 0) return false;
      if (filterStatus === "errors" && totalErrors === 0) return false;

      if (filterEngine === "tiered" && !run.funnel) return false;
      if (filterEngine === "standard" && !!run.funnel) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesId = run.id.toLowerCase().includes(q);
        const matchesDate = new Date(run.ranAt).toLocaleString().toLowerCase().includes(q);
        const matchesErrors = run.errors.some((e) => e.toLowerCase().includes(q));
        if (!matchesId && !matchesDate && !matchesErrors) return false;
      }

      return true;
    });
  }, [pipelineRuns, filterStatus, filterEngine, searchQuery]);

  const counts = useMemo(() => {
    const total = pipelineRuns.length;
    const withErrors = pipelineRuns.filter((r) => countRunErrors(r) > 0).length;
    return { total, clean: total - withErrors, withErrors };
  }, [pipelineRuns]);

  const selectedIndex = useMemo(
    () => (selectedRunId ? filteredRuns.findIndex((r) => r.id === selectedRunId) : -1),
    [filteredRuns, selectedRunId],
  );
  const selectedRun = selectedIndex >= 0 ? filteredRuns[selectedIndex] : null;

  useEffect(() => {
    if (!selectedRun) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedRunId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedRun]);

  return (
    <>
      <section className="adm-card">
        <div className="adm-panel-header" style={{ flexWrap: "wrap" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 className="adm-panel-title">Pipeline Run Inspector</h2>
              <span className="adm-badge adm-badge-emerald">
                <span className="adm-dot adm-dot-emerald is-pulsing" aria-hidden="true" />
                Telemetry Active
              </span>
            </div>
            <p className="adm-mono adm-subtle" style={{ fontSize: 11, margin: "4px 0 0" }}>
              Execution traces across complaint filtration, cosine clustering, and AI draft synthesis. Click a row to open Run Telemetry Drawer.
            </p>
          </div>
        </div>

        <div className="adm-toolbar" style={{ justifyContent: "space-between" }}>
          <div className="adm-segmented" role="group" aria-label="Filter runs by status">
            <button
              type="button"
              className={`adm-segmented-btn ${filterStatus === "all" ? "is-active" : ""}`}
              onClick={() => setFilterStatus("all")}
            >
              All Runs ({counts.total})
            </button>
            <button
              type="button"
              className={`adm-segmented-btn ${filterStatus === "success" ? "is-active" : ""}`}
              onClick={() => setFilterStatus("success")}
            >
              Clean ({counts.clean})
            </button>
            <button
              type="button"
              className={`adm-segmented-btn ${filterStatus === "errors" ? "is-active" : ""}`}
              onClick={() => setFilterStatus("errors")}
            >
              Errors ({counts.withErrors})
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <select
              aria-label="Filter by clustering engine"
              className="adm-select adm-mono"
              value={filterEngine}
              onChange={(e) => setFilterEngine(e.target.value as "all" | "tiered" | "standard")}
              style={{ fontSize: 12 }}
            >
              <option value="all">All Engines</option>
              <option value="tiered">Tiered Funnel (0.82 / 0.55)</option>
              <option value="standard">Standard Cosine</option>
            </select>

            <input
              type="text"
              className="adm-input adm-mono"
              placeholder="Search run ID or date..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ fontSize: 12, minWidth: 190 }}
            />
          </div>
        </div>

        {pipelineRuns.length === 0 ? (
          <p className="adm-muted" style={{ fontSize: 13, margin: 0, padding: "14px 0" }}>
            No runs recorded yet. The draft-ideas cron writes here after each pass.
          </p>
        ) : filteredRuns.length === 0 ? (
          <div style={{ padding: "28px 16px", textAlign: "center" }}>
            <p className="adm-muted" style={{ margin: "0 0 10px", fontSize: 13 }}>
              No pipeline runs match the selected filters.
            </p>
            <button
              type="button"
              className="adm-btn adm-btn-sm adm-btn-ghost"
              onClick={() => {
                setFilterStatus("all");
                setFilterEngine("all");
                setSearchQuery("");
              }}
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Source / Engine</th>
                  <th>Status</th>
                  <th>Signals (New / Pool)</th>
                  <th>Clusters (Passed / All)</th>
                  <th>Drafted</th>
                  <th style={{ textAlign: "right" }}>Telemetry &amp; Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredRuns.map((r) => {
                  const isSelected = selectedRunId === r.id;
                  const totalErrors = countRunErrors(r);
                  const ranDate = new Date(r.ranAt);
                  const timeString = ranDate.toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  });
                  const dateString = ranDate.toLocaleDateString([], {
                    month: "short",
                    day: "numeric",
                  });

                  const isTiered = !!r.funnel;
                  const engineTag = isTiered
                    ? "Tiered Arbiter"
                    : r.omnirouteCalls > 0
                      ? "OmniRoute"
                      : r.ollamaCalls > 0
                        ? "Ollama Local"
                        : "Standard Cosine";

                  const avgLatencySec = Math.round(
                    (r.ollamaAvgLatencyMs * r.ollamaCalls +
                      r.openrouterAvgLatencyMs * r.openrouterCalls +
                      r.omnirouteAvgLatencyMs * r.omnirouteCalls +
                      r.draftOpenrouterAvgLatencyMs * r.draftOpenrouterCalls) /
                      1000,
                  );

                  return (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedRunId(isSelected ? null : r.id)}
                      style={{
                        cursor: "pointer",
                        background: isSelected ? "var(--adm-violet-bg)" : undefined,
                      }}
                    >
                      <td style={{ whiteSpace: "nowrap" }}>
                        <div className="adm-mono" style={{ fontWeight: 600, fontSize: 12.5 }}>
                          {dateString} · {timeString}
                        </div>
                        <div className="adm-mono adm-subtle" style={{ fontSize: 11 }}>
                          {r.id.slice(0, 8)}
                        </div>
                      </td>

                      <td style={{ whiteSpace: "nowrap" }}>
                        <span
                          className={`adm-badge ${isTiered ? "adm-badge-violet" : "adm-badge-sky"}`}
                        >
                          {engineTag}
                        </span>
                      </td>

                      <td style={{ whiteSpace: "nowrap" }}>
                        {totalErrors === 0 ? (
                          <span className="adm-badge adm-badge-emerald">
                            <span className="adm-dot adm-dot-emerald" aria-hidden="true" />
                            Success
                          </span>
                        ) : (
                          <span className="adm-badge adm-badge-rose">
                            <span className="adm-dot adm-dot-rose" aria-hidden="true" />
                            {totalErrors} {totalErrors === 1 ? "Error" : "Errors"}
                          </span>
                        )}
                      </td>

                      <td className="adm-mono" style={{ whiteSpace: "nowrap" }}>
                        <span style={{ fontWeight: 600 }}>{r.classifiedComplaint}</span>
                        <span className="adm-subtle"> / {r.signalsConsidered} pool</span>
                      </td>

                      <td className="adm-mono" style={{ whiteSpace: "nowrap" }}>
                        <span style={{ fontWeight: 600 }}>{r.clustersPassingBar}</span>
                        <span className="adm-subtle"> / {r.clustersFormed} formed</span>
                        {r.clustersPassingBarMultiPlatform > 0 && (
                          <span className="adm-badge adm-badge-violet" style={{ marginLeft: 6 }}>
                            {r.clustersPassingBarMultiPlatform} 2p+
                          </span>
                        )}
                      </td>

                      <td style={{ whiteSpace: "nowrap" }}>
                        {r.drafted > 0 ? (
                          <span className="adm-badge adm-badge-emerald">
                            {r.drafted} {r.drafted === 1 ? "draft" : "drafts"}
                          </span>
                        ) : (
                          <span className="adm-mono adm-subtle">0 drafted</span>
                        )}
                      </td>

                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          {avgLatencySec > 0 && (
                            <span className="adm-mono adm-subtle" style={{ fontSize: 11.5 }}>
                              ~{avgLatencySec}s
                            </span>
                          )}
                          <button
                            type="button"
                            className={`adm-btn adm-btn-sm ${isSelected ? "adm-btn-primary" : "adm-btn-ghost"}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRunId(isSelected ? null : r.id);
                            }}
                          >
                            {isSelected ? "Inspecting" : "Inspect"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedRun && (
        <RunTelemetryDrawer
          run={selectedRun}
          hasPrev={selectedIndex > 0}
          hasNext={selectedIndex < filteredRuns.length - 1}
          onPrev={() => setSelectedRunId(filteredRuns[selectedIndex - 1].id)}
          onNext={() => setSelectedRunId(filteredRuns[selectedIndex + 1].id)}
          onClose={() => setSelectedRunId(null)}
        />
      )}
    </>
  );
}

function RunTelemetryDrawer({
  run,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
}: {
  run: PipelineRunRow;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}) {
  const allErrorsList = useMemo(() => {
    const list: { type: string; msg: string }[] = [];
    run.errors.forEach((e) => list.push({ type: "Pipeline", msg: e }));
    run.classificationErrors.forEach((e) => list.push({ type: "Classifier", msg: e }));
    run.embeddingErrors.forEach((e) => list.push({ type: "Embedding", msg: e }));
    run.competitiveCheckErrors.forEach((e) => list.push({ type: "Competitive", msg: e }));
    run.funnel?.arbiterErrors?.forEach((e) => list.push({ type: "Arbiter", msg: e }));
    return list;
  }, [run]);

  const ranDate = new Date(run.ranAt);
  const totalCost =
    (run.classificationCostUsd || 0) +
    (run.embeddingCostUsd || 0) +
    (run.competitiveCheckCostUsd || 0) +
    (run.funnel?.llmCostUsd || 0);

  return (
    <div
      className="adm-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Run Telemetry ${run.id}`}
      onClick={onClose}
    >
      <div
        className="adm-drawer"
        style={{ width: 600 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="adm-drawer-head">
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="adm-panel-title">Run Telemetry</span>
              <span className="adm-badge adm-badge-neutral">{run.id.slice(0, 8)}</span>
              {allErrorsList.length === 0 ? (
                <span className="adm-badge adm-badge-emerald">Clean</span>
              ) : (
                <span className="adm-badge adm-badge-rose">
                  {allErrorsList.length} {allErrorsList.length === 1 ? "Error" : "Errors"}
                </span>
              )}
            </div>
            <div className="adm-mono adm-subtle" style={{ fontSize: 11, marginTop: 3 }}>
              {ranDate.toLocaleString()}
            </div>
          </div>

          <button
            type="button"
            className="adm-btn adm-btn-sm adm-btn-ghost"
            onClick={onClose}
            aria-label="Close telemetry drawer"
          >
            Esc
          </button>
        </div>

        <div className="adm-drawer-body">
          {/* Card 1: Classification Funnel */}
          <div className="adm-card-tight">
            <div className="adm-panel-header" style={{ marginBottom: 10, paddingBottom: 8 }}>
              <span className="adm-mono" style={{ fontSize: 11, fontWeight: 600, color: "var(--adm-sky)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                1. Classification Funnel
              </span>
              <span className="adm-badge adm-badge-neutral">
                ${(run.classificationCostUsd || 0).toFixed(4)}
              </span>
            </div>

            <div className="adm-mono" style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">Signals Considered</span>
                <span style={{ fontWeight: 600 }}>{run.signalsConsidered}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">Complaints (Passed)</span>
                <span style={{ fontWeight: 600, color: "var(--adm-emerald)" }}>
                  {run.classifiedComplaint}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">Non-Complaints (Filtered)</span>
                <span className="adm-subtle">{run.classifiedNonComplaint}</span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  paddingTop: 6,
                  borderTop: "1px solid var(--adm-border)",
                }}
              >
                <span className="adm-muted">Embeddings Generated</span>
                <span>
                  {run.embeddingsGenerated} ok / {run.embeddingErrors.length} fail
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">Classifier Calls</span>
                <span className="adm-muted">
                  {run.ollamaCalls} local · {run.openrouterCalls} cloud
                </span>
              </div>
            </div>
          </div>

          {/* Card 2: Clustering & Similarity */}
          <div className="adm-card-tight">
            <div className="adm-panel-header" style={{ marginBottom: 10, paddingBottom: 8 }}>
              <span className="adm-mono" style={{ fontSize: 11, fontWeight: 600, color: "var(--adm-violet-soft)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                2. Clustering &amp; Similarity
              </span>
              <span className="adm-badge adm-badge-violet">θ = {run.similarityThreshold}</span>
            </div>

            <div className="adm-mono" style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">Pairs Compared</span>
                <span style={{ fontWeight: 600 }}>{run.pairsCompared}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">Clusters Formed</span>
                <span style={{ fontWeight: 600 }}>{run.clustersFormed}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">Passing Min Bar</span>
                <span style={{ fontWeight: 600, color: "var(--adm-emerald)" }}>
                  {run.clustersPassingBar} ({run.clustersPassingBarSinglePlatform} 1p /{" "}
                  {run.clustersPassingBarMultiPlatform} 2p+)
                </span>
              </div>
              {run.funnel && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    paddingTop: 6,
                    borderTop: "1px solid var(--adm-border)",
                  }}
                >
                  <span className="adm-muted">Tiered Arbitration</span>
                  <span style={{ color: "var(--adm-violet-soft)", fontWeight: 600 }}>
                    {run.funnel.candidatesFound} cand → {run.funnel.groupsPassingGate} pass
                  </span>
                </div>
              )}
              <div style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <span className="adm-subtle" style={{ fontSize: 11 }}>
                  Sizes:
                </span>
                {Object.entries(run.clusterSizeDistribution).length === 0 ? (
                  <span className="adm-subtle" style={{ fontSize: 11 }}>
                    —
                  </span>
                ) : (
                  Object.entries(run.clusterSizeDistribution)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([size, count]) => (
                      <span key={size} className="adm-badge adm-badge-neutral">
                        {size}: {count}
                      </span>
                    ))
                )}
              </div>
            </div>
          </div>

          {/* Card 3: LLM & Drafting */}
          <div className="adm-card-tight">
            <div className="adm-panel-header" style={{ marginBottom: 10, paddingBottom: 8 }}>
              <span className="adm-mono" style={{ fontSize: 11, fontWeight: 600, color: "var(--adm-amber)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                3. LLM &amp; Drafting
              </span>
              <span className={`adm-badge ${run.drafted > 0 ? "adm-badge-emerald" : "adm-badge-neutral"}`}>
                {run.drafted} Created
              </span>
            </div>

            <div className="adm-mono" style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">OmniRoute Draft Calls</span>
                <span style={{ fontWeight: 600 }}>
                  {run.omnirouteCalls} ({run.omnirouteAvgLatencyMs}ms avg)
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">OpenRouter Draft Calls</span>
                <span style={{ fontWeight: 600 }}>
                  {run.draftOpenrouterCalls} ({run.draftOpenrouterAvgLatencyMs}ms avg)
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span className="adm-muted">Competitive Checks</span>
                <span className="adm-muted">
                  {run.competitiveChecksRun} run (${(run.competitiveCheckCostUsd || 0).toFixed(4)})
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  paddingTop: 6,
                  borderTop: "1px solid var(--adm-border)",
                }}
              >
                <span className="adm-muted">Estimated Total Cost</span>
                <span style={{ fontWeight: 600, color: "var(--adm-amber)" }}>
                  ${totalCost.toFixed(4)} USD
                </span>
              </div>
            </div>
          </div>

          {/* Card 4: Diagnostics & Logs */}
          <div className="adm-card-tight">
            <div className="adm-panel-header" style={{ marginBottom: 10, paddingBottom: 8 }}>
              <span
                className="adm-mono"
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: allErrorsList.length === 0 ? "var(--adm-emerald)" : "var(--adm-rose)",
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                }}
              >
                4. Diagnostics &amp; Logs
              </span>
              <span
                className={`adm-badge ${allErrorsList.length === 0 ? "adm-badge-emerald" : "adm-badge-rose"}`}
              >
                {allErrorsList.length} items
              </span>
            </div>

            {allErrorsList.length === 0 ? (
              <div style={{ padding: "14px 8px", textAlign: "center" }}>
                <div className="adm-mono" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--adm-emerald)" }}>
                  Clean run — 0 errors
                </div>
                <div className="adm-subtle" style={{ fontSize: 11.5, marginTop: 3 }}>
                  All pipeline stages completed nominally
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 200, overflowY: "auto" }}>
                {allErrorsList.map((err, idx) => (
                  <div
                    key={idx}
                    className="adm-mono"
                    style={{
                      fontSize: 11.5,
                      padding: "7px 9px",
                      borderRadius: "var(--adm-r-sm)",
                      background: "var(--adm-rose-bg)",
                      border: "1px solid rgba(244, 63, 94, 0.25)",
                      color: "var(--adm-text)",
                      wordBreak: "break-word",
                    }}
                  >
                    <span style={{ fontWeight: 700, color: "var(--adm-rose)", marginRight: 6 }}>
                      [{err.type}]
                    </span>
                    {err.msg}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="adm-drawer-foot" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="adm-btn adm-btn-sm adm-btn-ghost"
              disabled={!hasPrev}
              onClick={onPrev}
            >
              Prev Run
            </button>
            <button
              type="button"
              className="adm-btn adm-btn-sm adm-btn-ghost"
              disabled={!hasNext}
              onClick={onNext}
            >
              Next Run
            </button>
          </div>
          <button type="button" className="adm-btn adm-btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
