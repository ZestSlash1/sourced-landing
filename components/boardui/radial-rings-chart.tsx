"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";

export interface RadialRingDatum {
  label: string;
  value: number;
  color: string;
}

export interface RadialRingsChartProps {
  title: string;
  total: number | string;
  deltaLabel?: string;
  deltaPositive?: boolean;
  timeframeLabel?: string;
  items: RadialRingDatum[];
  onTimeframeClick?: () => void;
}

const DEFAULT_RING_COLORS = ["#7C3AED", "#10B981", "#38BDF8", "#A78BFA", "#F59E0B"];

export function RadialRingsChart({
  title,
  total,
  deltaLabel,
  deltaPositive = true,
  timeframeLabel,
  items,
  onTimeframeClick,
}: RadialRingsChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const topItems = useMemo(() => items.slice(0, 5), [items]);
  const maxValue = useMemo(
    () => Math.max(1, ...topItems.map((item) => item.value)),
    [topItems]
  );

  const size = 188;
  const cx = size / 2;
  const cy = size / 2;
  const outerRadius = 78;
  const ringGap = 13;
  const strokeWidth = 8.5;

  return (
    <div
      style={{
        background: "var(--adm-surface, #0F1118)",
        border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
        borderRadius: 12,
        padding: "18px 20px",
        boxShadow:
          "var(--adm-specular, inset 0 1px 0 rgba(255, 255, 255, 0.04)), var(--adm-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.25))",
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--adm-text-2, #9EA4B8)", marginBottom: 4 }}>
            {title}
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span
              className="mono"
              style={{
                fontSize: 26,
                fontWeight: 700,
                color: "var(--adm-text, #F4F5F8)",
                letterSpacing: "-0.02em",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {typeof total === "number" ? total.toLocaleString() : total}
            </span>
            {deltaLabel && (
              <span
                className="mono"
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: deltaPositive
                    ? "var(--adm-emerald-text, #34D399)"
                    : "var(--adm-rose-text, #FDA4AF)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {deltaLabel}
              </span>
            )}
          </div>
        </div>

        {timeframeLabel && (
          <button
            type="button"
            onClick={onTimeframeClick}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "5px 10px",
              borderRadius: 9,
              background: "var(--adm-elevated, #151822)",
              border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
              color: "var(--adm-text-2, #9EA4B8)",
              fontSize: 11.5,
              fontWeight: 500,
              cursor: onTimeframeClick ? "pointer" : "default",
            }}
          >
            <span>{timeframeLabel}</span>
          </button>
        )}
      </div>

      {/* Concentric Radial Rings */}
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", padding: "4px 0" }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={`${title} radial breakdown`}
          style={{ overflow: "visible" }}
        >
          {topItems.map((item, idx) => {
            const r = outerRadius - idx * ringGap;
            if (r <= 12) return null;
            const circumference = 2 * Math.PI * r;
            const ratio = Math.min(0.92, Math.max(0.12, (item.value / maxValue) * 0.84));
            const dashOffset = circumference * (1 - ratio);
            const color = item.color || DEFAULT_RING_COLORS[idx % DEFAULT_RING_COLORS.length];
            const isDimmed = hoveredIdx !== null && hoveredIdx !== idx;

            return (
              <g
                key={item.label}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                style={{ cursor: "pointer", transition: "opacity 0.2s ease", opacity: isDimmed ? 0.3 : 1 }}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill="none"
                  stroke="var(--adm-track, rgba(255, 255, 255, 0.06))"
                  strokeWidth={strokeWidth}
                />
                <motion.circle
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill="none"
                  stroke={color}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  initial={{ strokeDashoffset: circumference }}
                  animate={{ strokeDashoffset: dashOffset }}
                  transition={{ duration: 0.9, delay: idx * 0.08, ease: [0.16, 1, 0.3, 1] }}
                  transform={`rotate(-90 ${cx} ${cy})`}
                />
              </g>
            );
          })}

          {hoveredIdx !== null && topItems[hoveredIdx] && (
            <g>
              <text
                x={cx}
                y={cy - 4}
                textAnchor="middle"
                fill="var(--adm-text, #F4F5F8)"
                fontSize={14}
                fontWeight={700}
                fontFamily="JetBrains Mono, monospace"
              >
                {topItems[hoveredIdx].value.toLocaleString()}
              </text>
              <text
                x={cx}
                y={cy + 12}
                textAnchor="middle"
                fill="var(--adm-text-2, #9EA4B8)"
                fontSize={10}
              >
                {topItems[hoveredIdx].label.slice(0, 12)}
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* 2-3 Column Legend */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(92px, 1fr))",
          gap: "10px 14px",
          paddingTop: 4,
        }}
      >
        {topItems.map((item, idx) => {
          const color = item.color || DEFAULT_RING_COLORS[idx % DEFAULT_RING_COLORS.length];
          return (
            <div
              key={item.label}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 2,
                cursor: "pointer",
                opacity: hoveredIdx !== null && hoveredIdx !== idx ? 0.45 : 1,
                transition: "opacity 0.15s ease",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 2,
                    background: color,
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: 11.5,
                    color: "var(--adm-text-2, #9EA4B8)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {item.label}
                </span>
              </div>
              <span
                className="mono"
                style={{
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: "var(--adm-text, #F4F5F8)",
                  paddingLeft: 13,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {item.value.toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
