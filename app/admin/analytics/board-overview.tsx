"use client";

import React, { useMemo, useState } from "react";
import type { AnalyticsSummary } from "@/lib/analytics/queries";
import type { PipelineRunRow } from "@/lib/ingest/pipeline-runs-repository";
import { RadialRingsChart } from "@/components/boardui/radial-rings-chart";
import { PillBarChart, type PillBarSeries } from "@/components/boardui/pill-bar-chart";
import { DateRangePicker, type DateRangeValue } from "@/components/boardui/date-range-picker";

const RING_PALETTE = ["#7C3AED", "#10B981", "#38BDF8", "#A78BFA", "#F59E0B"];

export function BoardAnalyticsOverview({
  summary,
  pipelineRuns,
}: {
  summary: AnalyticsSummary;
  pipelineRuns: PipelineRunRow[];
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dateRange, setDateRange] = useState<DateRangeValue>(() => {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 29);
    return { start, end, preset: "last_30d" };
  });

  const filteredRuns = useMemo(() => {
    const startMs = new Date(
      dateRange.start.getFullYear(),
      dateRange.start.getMonth(),
      dateRange.start.getDate()
    ).getTime();
    const endMs =
      new Date(
        dateRange.end.getFullYear(),
        dateRange.end.getMonth(),
        dateRange.end.getDate()
      ).getTime() +
      86_400_000 -
      1;
    const inRange = pipelineRuns.filter((run) => {
      const t = Date.parse(run.ranAt);
      return Number.isFinite(t) && t >= startMs && t <= endMs;
    });
    return inRange.length > 0 ? inRange : pipelineRuns;
  }, [pipelineRuns, dateRange]);

  const radialItems = useMemo(() => {
    const source =
      summary.eventsByType.length > 0
        ? summary.eventsByType
        : summary.trafficByUtmSource;
    return source.slice(0, 5).map((row, idx) => ({
      label: row.label,
      value: row.count,
      color: RING_PALETTE[idx % RING_PALETTE.length],
    }));
  }, [summary.eventsByType, summary.trafficByUtmSource]);

  const pillSeries: PillBarSeries<"signals" | "clusters" | "drafted">[] = useMemo(() => {
    const ordered = [...filteredRuns].reverse().slice(-12);
    const totalSignals = ordered.reduce((sum, r) => sum + r.signalsConsidered, 0);
    const totalClusters = ordered.reduce((sum, r) => sum + r.clustersFormed, 0);
    const totalDrafted = ordered.reduce((sum, r) => sum + r.drafted, 0);

    const formatShortDate = (iso: string) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime())
        ? "Run"
        : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    };

    return [
      {
        key: "signals",
        label: "Signals",
        headlineValue: totalSignals.toLocaleString(),
        deltaLabel: `${ordered.length} runs`,
        data: ordered.map((r) => ({
          label: formatShortDate(r.ranAt),
          value: r.signalsConsidered,
          detail: `${r.signalsConsidered} signals`,
        })),
      },
      {
        key: "clusters",
        label: "Clusters",
        headlineValue: totalClusters.toLocaleString(),
        deltaLabel: `${ordered.reduce((s, r) => s + r.clustersPassingBar, 0)} passed`,
        data: ordered.map((r) => ({
          label: formatShortDate(r.ranAt),
          value: r.clustersFormed,
          detail: `${r.clustersFormed} clusters (${r.clustersPassingBar} passed)`,
        })),
      },
      {
        key: "drafted",
        label: "Drafted",
        headlineValue: totalDrafted.toLocaleString(),
        deltaLabel: "briefs",
        data: ordered.map((r) => ({
          label: formatShortDate(r.ranAt),
          value: r.drafted,
          detail: `${r.drafted} drafted`,
        })),
      },
    ];
  }, [filteredRuns]);

  const rangeLabel = `${dateRange.start.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })} – ${dateRange.end.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })}`;

  return (
    <section className="adm-card" style={{ marginBottom: 20 }}>
      <div className="adm-panel-header" style={{ position: "relative" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h2 className="adm-panel-title">Telemetry Overview</h2>
          <span className="adm-badge adm-badge-violet">
            <span className="adm-dot adm-dot-violet" aria-hidden="true" />
            {filteredRuns.length} runs
          </span>
        </div>

        <div style={{ position: "relative" }}>
          <button
            type="button"
            className="adm-btn adm-btn-sm adm-btn-ghost adm-mono"
            onClick={() => setPickerOpen((o) => !o)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            <span>{rangeLabel}</span>
          </button>

          {pickerOpen && (
            <div
              style={{
                position: "absolute",
                right: 0,
                top: "calc(100% + 8px)",
                zIndex: 40,
              }}
            >
              <DateRangePicker
                value={dateRange}
                onApply={(next) => {
                  setDateRange(next);
                  setPickerOpen(false);
                }}
                onCancel={() => setPickerOpen(false)}
              />
            </div>
          )}
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))",
          gap: 14,
          alignItems: "stretch",
        }}
      >
        <div className="adm-card-tight" style={{ padding: 0, border: "none", background: "transparent", boxShadow: "none" }}>
          <RadialRingsChart
            title="Events & Traffic Mix"
            total={summary.uniqueSessions}
            deltaLabel={
              summary.conversionRate !== null
                ? `${summary.conversionRate.toFixed(1)}% conv`
                : `${summary.signups} signups`
            }
            timeframeLabel={`Last ${summary.windowDays}d`}
            items={radialItems}
            onTimeframeClick={() => setPickerOpen((o) => !o)}
          />
        </div>

        <div className="adm-card-tight" style={{ padding: 0, border: "none", background: "transparent", boxShadow: "none" }}>
          <PillBarChart
            title="Pipeline Yield"
            series={pillSeries}
            accent="violet"
          />
        </div>
      </div>
    </section>
  );
}
