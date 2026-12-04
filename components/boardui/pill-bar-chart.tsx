"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { TactileSegmented } from "@/components/uipeak/tactile-controls";

export interface PillBarDatum {
  label: string;
  value: number;
  detail?: string;
}

export interface PillBarSeries<T extends string = string> {
  key: T;
  label: string;
  headlineValue: string;
  deltaLabel?: string;
  data: PillBarDatum[];
}

export interface PillBarChartProps<T extends string = string> {
  title: string;
  series: ReadonlyArray<PillBarSeries<T>>;
  accent?: "lime" | "violet" | "emerald";
  height?: number;
}

const BAR_GRADIENTS = {
  lime: "linear-gradient(180deg, #34D399 0%, #10B981 100%)",
  violet: "linear-gradient(180deg, #A78BFA 0%, #7C3AED 100%)",
  emerald: "linear-gradient(180deg, #34D399 0%, #059669 100%)",
};

const BAR_GLOWS = {
  lime: "0 0 14px rgba(16, 185, 129, 0.35)",
  violet: "0 0 14px rgba(124, 58, 237, 0.38)",
  emerald: "0 0 14px rgba(16, 185, 129, 0.35)",
};

export function PillBarChart<T extends string = string>({
  title,
  series,
  accent = "violet",
  height = 176,
}: PillBarChartProps<T>) {
  const [activeKey, setActiveKey] = useState<T>(series[0]?.key);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const current = useMemo(
    () => series.find((s) => s.key === activeKey) ?? series[0],
    [series, activeKey]
  );

  const maxVal = useMemo(() => {
    if (!current || current.data.length === 0) return 1;
    return Math.max(1, ...current.data.map((d) => d.value));
  }, [current]);

  if (!current) return null;

  return (
    <div
      style={{
        background: "var(--adm-surface, #0F1118)",
        border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.07))",
        borderRadius: 12,
        padding: "18px 20px",
        boxShadow: "0 8px 28px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.04)",
        display: "flex",
        flexDirection: "column",
        gap: 18,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--ink-soft, #9496A6)", marginBottom: 4 }}>
            {title}
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 9 }}>
            <span
              className="mono"
              style={{
                fontSize: 26,
                fontWeight: 700,
                color: "var(--ink, #F4F4F6)",
                letterSpacing: "-0.02em",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {current.headlineValue}
            </span>
            {current.deltaLabel && (
              <span
                className="mono"
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: accent === "violet" ? "#A78BFA" : "#10B981",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {current.deltaLabel}
              </span>
            )}
          </div>
        </div>

        {series.length > 1 && (
          <TactileSegmented
            options={series.map((s) => ({ value: s.key, label: s.label }))}
            value={current.key}
            onChange={(val) => {
              setActiveKey(val);
              setHoveredIndex(null);
            }}
            ariaLabel={`${title} timeframe`}
          />
        )}
      </div>

      {/* Pill-Track Bars */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${Math.max(1, current.data.length)}, minmax(0, 1fr))`,
          gap: "clamp(6px, 1.4vw, 14px)",
          alignItems: "end",
          paddingTop: 6,
        }}
      >
        {current.data.map((item, idx) => {
          const pct = Math.max(8, Math.round((item.value / maxVal) * 100));
          const isHovered = hoveredIndex === idx;

          return (
            <div
              key={`${current.key}-${item.label}-${idx}`}
              onMouseEnter={() => setHoveredIndex(idx)}
              onMouseLeave={() => setHoveredIndex(null)}
              style={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 8,
                cursor: "pointer",
              }}
            >
              {isHovered && (
                <div
                  className="mono"
                  style={{
                    position: "absolute",
                    top: -28,
                    left: "50%",
                    transform: "translateX(-50%)",
                    padding: "3px 8px",
                    borderRadius: 7,
                    background: "#1A1D29",
                    border: "1px solid rgba(255, 255, 255, 0.14)",
                    color: "#F4F4F6",
                    fontSize: 11,
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                    zIndex: 10,
                    boxShadow: "0 6px 16px rgba(0, 0, 0, 0.5)",
                    pointerEvents: "none",
                  }}
                >
                  {item.detail ?? item.value.toLocaleString()}
                </div>
              )}

              <div
                style={{
                  width: "100%",
                  maxWidth: 28,
                  height,
                  borderRadius: 999,
                  background: "rgba(255, 255, 255, 0.04)",
                  border: "1px solid rgba(255, 255, 255, 0.05)",
                  display: "flex",
                  alignItems: "flex-end",
                  overflow: "hidden",
                  padding: 2,
                }}
              >
                <motion.div
                  initial={{ height: "0%" }}
                  animate={{ height: `${pct}%` }}
                  transition={{ duration: 0.55, delay: idx * 0.03, ease: [0.16, 1, 0.3, 1] }}
                  style={{
                    width: "100%",
                    borderRadius: 999,
                    background: BAR_GRADIENTS[accent],
                    filter: isHovered ? "brightness(1.12)" : "none",
                    boxShadow: isHovered ? BAR_GLOWS[accent] : "none",
                    transition: "filter 0.15s ease, box-shadow 0.15s ease",
                  }}
                />
              </div>

              <span
                className="mono"
                style={{
                  fontSize: 11,
                  color: isHovered ? "var(--ink, #F4F4F6)" : "var(--ink-soft, #9496A6)",
                  transition: "color 0.15s ease",
                  whiteSpace: "nowrap",
                }}
              >
                {item.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
