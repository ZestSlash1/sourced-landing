"use client";

import React, { useMemo, useState } from "react";
import { TactileButton } from "@/components/uipeak/tactile-controls";

export type DatePreset =
  | "today"
  | "yesterday"
  | "last_7d"
  | "this_month"
  | "last_30d"
  | "all_time";

export interface DateRangeValue {
  start: Date;
  end: Date;
  preset?: DatePreset;
}

export interface DateRangePickerProps {
  value: DateRangeValue;
  onApply: (range: DateRangeValue) => void;
  onCancel?: () => void;
}

const PRESETS: Array<{ key: DatePreset; label: string }> = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last_7d", label: "Last 7 days" },
  { key: "this_month", label: "This month" },
  { key: "last_30d", label: "Last 30 days" },
  { key: "all_time", label: "All time" },
];

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function resolvePreset(preset: DatePreset): DateRangeValue {
  const now = startOfDay(new Date());
  if (preset === "today") return { start: now, end: now, preset };
  if (preset === "yesterday") {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { start: y, end: y, preset };
  }
  if (preset === "last_7d") {
    const s = new Date(now);
    s.setDate(s.getDate() - 6);
    return { start: s, end: now, preset };
  }
  if (preset === "this_month") {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: now, preset };
  }
  if (preset === "last_30d") {
    const s = new Date(now);
    s.setDate(s.getDate() - 29);
    return { start: s, end: now, preset };
  }
  const s = new Date(now);
  s.setFullYear(s.getFullYear() - 1);
  return { start: s, end: now, preset: "all_time" };
}

function buildMonthGrid(year: number, month: number): Array<Date | null> {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<Date | null> = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
  return cells;
}

export function DateRangePicker({ value, onApply, onCancel }: DateRangePickerProps) {
  const [draft, setDraft] = useState<DateRangeValue>(value);
  const [pickingEnd, setPickingEnd] = useState(false);

  const baseMonth = useMemo(() => {
    const end = draft.end;
    const prev = new Date(end.getFullYear(), end.getMonth() - 1, 1);
    return { year: prev.getFullYear(), month: prev.getMonth() };
  }, [draft.end]);

  const [viewOffset, setViewOffset] = useState(0);

  const leftDate = useMemo(
    () => new Date(baseMonth.year, baseMonth.month + viewOffset, 1),
    [baseMonth, viewOffset]
  );
  const rightDate = useMemo(
    () => new Date(leftDate.getFullYear(), leftDate.getMonth() + 1, 1),
    [leftDate]
  );

  function handleDayClick(day: Date) {
    const clean = startOfDay(day);
    if (!pickingEnd) {
      setDraft({ start: clean, end: clean, preset: undefined });
      setPickingEnd(true);
    } else {
      if (clean < draft.start) {
        setDraft({ start: clean, end: draft.start, preset: undefined });
      } else {
        setDraft({ start: draft.start, end: clean, preset: undefined });
      }
      setPickingEnd(false);
    }
  }

  function renderMonth(monthDate: Date, showPrev: boolean, showNext: boolean) {
    const y = monthDate.getFullYear();
    const m = monthDate.getMonth();
    const cells = buildMonthGrid(y, m);

    return (
      <div
        style={{
          flex: 1,
          minWidth: 230,
          background: "var(--adm-hover, rgba(255, 255, 255, 0.04))",
          border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
          borderRadius: 12,
          padding: 14,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 12,
          }}
        >
          {showPrev ? (
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setViewOffset((v) => v - 1)}
              style={{
                background: "transparent",
                border: "none",
                color: "var(--adm-text-2, #9EA4B8)",
                cursor: "pointer",
                fontSize: 14,
                padding: "2px 6px",
              }}
            >
              ‹
            </button>
          ) : (
            <span style={{ width: 20 }} />
          )}
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--adm-text, #F4F5F8)" }}>
            {MONTHS[m]} {y}
          </span>
          {showNext ? (
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setViewOffset((v) => v + 1)}
              style={{
                background: "transparent",
                border: "none",
                color: "var(--adm-text-2, #9EA4B8)",
                cursor: "pointer",
                fontSize: 14,
                padding: "2px 6px",
              }}
            >
              ›
            </button>
          ) : (
            <span style={{ width: 20 }} />
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, textAlign: "center" }}>
          {WEEKDAYS.map((wd) => (
            <div key={wd} style={{ fontSize: 11, color: "var(--adm-text-3, #636A80)", paddingBottom: 4 }}>
              {wd}
            </div>
          ))}
          {cells.map((cell, idx) => {
            if (!cell) return <div key={`empty-${idx}`} />;
            const isStart = sameDay(cell, draft.start);
            const isEnd = sameDay(cell, draft.end);
            const inRange = cell > draft.start && cell < draft.end;

            return (
              <button
                key={cell.toISOString()}
                type="button"
                onClick={() => handleDayClick(cell)}
                className="mono"
                style={{
                  height: 30,
                  borderRadius: isStart || isEnd ? 8 : 6,
                  border: "none",
                  fontSize: 12,
                  fontVariantNumeric: "tabular-nums",
                  cursor: "pointer",
                  background:
                    isStart || isEnd
                      ? "var(--adm-violet, #7C3AED)"
                      : inRange
                        ? "var(--adm-violet-bg, rgba(124, 58, 237, 0.12))"
                        : "transparent",
                  color:
                    isStart || isEnd
                      ? "#FFFFFF"
                      : inRange
                        ? "var(--adm-violet-text, #C4B5FD)"
                        : "var(--adm-text, #F4F5F8)",
                  fontWeight: isStart || isEnd ? 700 : 400,
                }}
              >
                {cell.getDate()}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        background: "var(--adm-surface, #0F1118)",
        border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
        borderRadius: 12,
        padding: 16,
        boxShadow:
          "var(--adm-shadow-lg, 0 20px 50px rgba(0, 0, 0, 0.55)), var(--adm-specular, inset 0 1px 0 rgba(255, 255, 255, 0.04))",
        display: "flex",
        flexDirection: "column",
        gap: 14,
        maxWidth: 660,
      }}
    >
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        {/* Presets Sidebar */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            minWidth: 118,
            paddingRight: 8,
            borderRight: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
          }}
        >
          {PRESETS.map((p) => {
            const active = draft.preset === p.key;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => {
                  setDraft(resolvePreset(p.key));
                  setPickingEnd(false);
                }}
                style={{
                  textAlign: "left",
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: "none",
                  background: active ? "var(--adm-violet-bg, rgba(124, 58, 237, 0.12))" : "transparent",
                  color: active ? "var(--adm-violet-text, #C4B5FD)" : "var(--adm-text-2, #9EA4B8)",
                  fontSize: 12.5,
                  fontWeight: active ? 600 : 400,
                  cursor: "pointer",
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        {/* Dual Month Calendars */}
        <div style={{ display: "flex", gap: 12, flex: 1, flexWrap: "wrap" }}>
          {renderMonth(leftDate, true, false)}
          {renderMonth(rightDate, false, true)}
        </div>
      </div>

      {/* Footer Actions */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <span className="mono" style={{ fontSize: 11.5, color: "var(--adm-text-2, #9EA4B8)" }}>
          {draft.start.toLocaleDateString()} → {draft.end.toLocaleDateString()}
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          {onCancel && (
            <TactileButton variant="ghost" type="button" onClick={onCancel}>
              Cancel
            </TactileButton>
          )}
          <TactileButton variant="primary" type="button" onClick={() => onApply(draft)}>
            Apply
          </TactileButton>
        </div>
      </div>
    </div>
  );
}
