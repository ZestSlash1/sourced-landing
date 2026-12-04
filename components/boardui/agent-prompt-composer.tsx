"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { TactileSegmented } from "@/components/uipeak/tactile-controls";

export type ThinkingPattern = "dot-wave" | "dot-spin" | "stars" | "infinity";

export interface AgentPromptComposerProps {
  initialPrompt?: string;
  placeholder?: string;
  modelLabel?: string;
  branchLabel?: string;
  workspaceLabel?: string;
  modeLabel?: string;
  contextPercent?: number;
  thinkingDurationLabel?: string;
  isThinking?: boolean;
  onSubmit?: (prompt: string) => void;
  quickPrompts?: string[];
}

const PATTERN_OPTIONS: Array<{ value: ThinkingPattern; label: string }> = [
  { value: "dot-wave", label: "Dot wave" },
  { value: "dot-spin", label: "Dot spin" },
  { value: "stars", label: "Stars" },
  { value: "infinity", label: "Infinity" },
];

function ThinkingMatrix({ pattern, active }: { pattern: ThinkingPattern; active: boolean }) {
  const dots = Array.from({ length: 9 }, (_, i) => i);

  return (
    <div
      aria-hidden="true"
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(3, 4px)",
        gap: 2,
        width: 16,
        height: 16,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {dots.map((idx) => {
        const row = Math.floor(idx / 3);
        const col = idx % 3;
        const delay =
          pattern === "dot-wave"
            ? (row + col) * 0.12
            : pattern === "dot-spin"
              ? [0, 1, 2, 7, 8, 3, 6, 5, 4][idx] * 0.08
              : pattern === "stars"
                ? ((idx * 3) % 7) * 0.15
                : Math.abs(col - 1) * 0.18 + row * 0.1;

        return (
          <motion.span
            key={idx}
            animate={
              active
                ? {
                    opacity: [0.25, 1, 0.25],
                    scale: pattern === "stars" ? [0.7, 1.25, 0.7] : [0.85, 1.1, 0.85],
                  }
                : { opacity: 0.45, scale: 1 }
            }
            transition={
              active
                ? {
                    duration: pattern === "dot-spin" ? 0.9 : 1.3,
                    repeat: Infinity,
                    delay,
                    ease: "easeInOut",
                  }
                : undefined
            }
            style={{
              width: 3.5,
              height: 3.5,
              borderRadius: pattern === "stars" ? 1 : "50%",
              background: active ? "var(--adm-violet-soft, #A78BFA)" : "var(--adm-text-3, #636A80)",
              display: "block",
            }}
          />
        );
      })}
    </div>
  );
}

export function AgentPromptComposer({
  initialPrompt = "Redesign the pricing page hero and tighten the CTA copy.",
  placeholder = "Ask me anything",
  modelLabel = "Gemini 3.1 Pro",
  branchLabel = "main",
  workspaceLabel = "sourced-nextjs",
  modeLabel = "Agent",
  contextPercent = 57,
  thinkingDurationLabel = "2.9s",
  isThinking = true,
  onSubmit,
  quickPrompts,
}: AgentPromptComposerProps) {
  const [pattern, setPattern] = useState<ThinkingPattern>("dot-wave");
  const [input, setInput] = useState("");
  const [activePrompt, setActivePrompt] = useState(initialPrompt);
  const [thinking, setThinking] = useState(isThinking);

  useEffect(() => {
    setThinking(isThinking);
  }, [isThinking]);

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    setActivePrompt(trimmed);
    setThinking(true);
    setInput("");
    onSubmit?.(trimmed);
  }

  const ringRadius = 6;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const clampedPct = Math.max(0, Math.min(100, contextPercent));
  const ringOffset = ringCircumference * (1 - clampedPct / 100);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Top Pattern Mode Switcher (BoardUI style) */}
      <div style={{ display: "flex", justifyContent: "center" }}>
        <TactileSegmented<ThinkingPattern>
          options={PATTERN_OPTIONS}
          value={pattern}
          onChange={setPattern}
          ariaLabel="Thinking animation mode"
        />
      </div>

      {/* Composer Card */}
      <div
        style={{
          background: "var(--adm-surface, #0F1118)",
          border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
          borderRadius: 12,
          padding: 16,
          boxShadow:
            "var(--adm-specular, inset 0 1px 0 rgba(255, 255, 255, 0.04)), var(--adm-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.25))",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        {/* User Prompt Bubble */}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <div
            style={{
              maxWidth: "82%",
              padding: "10px 14px",
              borderRadius: 12,
              background: "var(--adm-elevated, #151822)",
              border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
              fontSize: 13,
              lineHeight: 1.45,
              color: "var(--adm-text, #F4F5F8)",
            }}
          >
            {activePrompt}
          </div>
        </div>

        {/* Thinking Status Row */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, paddingLeft: 2 }}>
          <ThinkingMatrix pattern={pattern} active={thinking} />
          <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--adm-text-2, #9EA4B8)" }}>
            {thinking ? "Thinking" : "Ready"}
          </span>
          <span
            className="mono"
            style={{ fontSize: 11.5, color: "var(--adm-text-3, #636A80)", fontVariantNumeric: "tabular-nums" }}
          >
            {thinkingDurationLabel}
          </span>
        </div>

        {/* Optional Quick Prompt Chips */}
        {quickPrompts && quickPrompts.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => {
                  setActivePrompt(qp);
                  setThinking(true);
                  onSubmit?.(qp);
                }}
                style={{
                  fontSize: 11.5,
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "var(--adm-violet-bg, rgba(124, 58, 237, 0.12))",
                  border: "1px solid var(--adm-border-focus, rgba(167, 139, 250, 0.45))",
                  color: "var(--adm-violet-text, #C4B5FD)",
                  cursor: "pointer",
                }}
              >
                {qp}
              </button>
            ))}
          </div>
        )}

        {/* Input Pill */}
        <form
          onSubmit={handleSend}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "6px 6px 6px 10px",
            borderRadius: 999,
            background: "var(--adm-input, #0B0D14)",
            border: "1px solid var(--adm-border-strong, rgba(255, 255, 255, 0.13))",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 26,
              height: 26,
              borderRadius: "50%",
              background: "var(--adm-track, rgba(255, 255, 255, 0.06))",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--adm-text-2, #9EA4B8)",
              fontSize: 15,
              flexShrink: 0,
            }}
          >
            +
          </span>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            style={{
              flex: 1,
              minWidth: 0,
              background: "transparent",
              border: "none",
              outline: "none",
              color: "var(--adm-text, #F4F5F8)",
              fontSize: 13,
            }}
          />

          <span
            className="mono"
            style={{
              fontSize: 11.5,
              color: "var(--adm-text-2, #9EA4B8)",
              padding: "0 6px",
              whiteSpace: "nowrap",
            }}
          >
            {modelLabel} ⌄
          </span>

          <motion.button
            type="submit"
            aria-label="Send prompt"
            whileTap={{ scale: 0.92 }}
            style={{
              width: 30,
              height: 30,
              borderRadius: "50%",
              border: "none",
              background: "var(--adm-violet, #7C3AED)",
              color: "#FFFFFF",
              fontSize: 14,
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "var(--adm-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.25))",
              flexShrink: 0,
            }}
          >
            ↑
          </motion.button>
        </form>

        {/* Bottom Telemetry Strip */}
        <div
          className="mono"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            fontSize: 11,
            color: "var(--adm-text-2, #9EA4B8)",
            padding: "0 4px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span>⎇ {branchLabel}</span>
            <span>▣ {workspaceLabel}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span>∞ {modeLabel}</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
                <circle
                  cx={8}
                  cy={8}
                  r={ringRadius}
                  fill="none"
                  stroke="var(--adm-track, rgba(255, 255, 255, 0.06))"
                  strokeWidth={2}
                />
                <circle
                  cx={8}
                  cy={8}
                  r={ringRadius}
                  fill="none"
                  stroke="var(--adm-violet-soft, #A78BFA)"
                  strokeWidth={2}
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  strokeLinecap="round"
                  transform="rotate(-90 8 8)"
                />
              </svg>
              <span style={{ fontVariantNumeric: "tabular-nums" }}>{clampedPct}%</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
