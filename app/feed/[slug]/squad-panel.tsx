"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  CompiledSquadBundle,
  MatchedSpecialist,
  SquadExportFormat,
} from "@/lib/agency-agents/types";

interface SquadPanelProps {
  slug: string;
  squad: MatchedSpecialist[];
  unlocked: boolean;
  unlockHref?: string;
  claudeBundle?: CompiledSquadBundle;
  antigravityBundle?: CompiledSquadBundle;
}

const TRACK_COLORS: Record<string, string> = {
  Build: "rgba(139, 92, 246, 0.16)",
  "Quality & Security": "rgba(239, 68, 68, 0.14)",
  "AI & Data": "rgba(59, 130, 246, 0.15)",
  Launch: "rgba(16, 185, 129, 0.14)",
};

export default function SquadPanel({
  slug,
  squad,
  unlocked,
  unlockHref = "/#pricing",
  claudeBundle,
  antigravityBundle,
}: SquadPanelProps) {
  const [format, setFormat] = useState<SquadExportFormat>("claude");
  const [activeFileIdx, setActiveFileIdx] = useState(0);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const activeBundle = format === "claude" ? claudeBundle : antigravityBundle;
  const activeFile = activeBundle?.files[activeFileIdx] ?? activeBundle?.files[0];

  function download(content: string, filename: string) {
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyFile(path: string, content: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedPath(path);
      setTimeout(() => setCopiedPath((prev) => (prev === path ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  }

  return (
    <section
      id="agent-squad"
      className="dossier-card-box"
      aria-labelledby="agent-squad-heading"
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div>
          <div className="eyebrow" style={{ color: "var(--violet)" }}>
            Drop-Matched Specialist Squad
          </div>
          <h3 id="agent-squad-heading" style={{ margin: "4px 0 0", fontSize: 18, fontWeight: 700 }}>
            {squad.length} AI Specialists Pre-Wired for This Build
          </h3>
        </div>

        {unlocked && activeBundle && (
          <div style={{ display: "flex", gap: 6 }} role="tablist" aria-label="Squad export format">
            <button
              type="button"
              role="tab"
              aria-selected={format === "claude"}
              className="prompt-copy-btn"
              style={{
                borderColor: format === "claude" ? "var(--violet)" : undefined,
                background: format === "claude" ? "rgba(139, 92, 246, 0.16)" : undefined,
              }}
              onClick={() => {
                setFormat("claude");
                setActiveFileIdx(0);
              }}
            >
              Claude Code / Cursor
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={format === "antigravity"}
              className="prompt-copy-btn"
              style={{
                borderColor: format === "antigravity" ? "var(--violet)" : undefined,
                background: format === "antigravity" ? "rgba(139, 92, 246, 0.16)" : undefined,
              }}
              onClick={() => {
                setFormat("antigravity");
                setActiveFileIdx(0);
              }}
            >
              Antigravity Skills
            </button>
          </div>
        )}
      </div>

      <p style={{ margin: "0 0 16px", fontSize: 13.5, color: "var(--ink-soft)", lineHeight: 1.55 }}>
        Adapted from <code>agency-agents</code> (MIT) and compiled with this drop&apos;s MVP scope, data model, and
        explicitly cut guardrails so your coding agent stays focused.
      </p>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 12,
          marginBottom: 18,
        }}
      >
        {squad.map((member) => (
          <div
            key={member.persona.id}
            style={{
              background: "rgba(255, 255, 255, 0.02)",
              border: "1px solid var(--line)",
              borderRadius: "var(--r-md, 10px)",
              padding: "12px 14px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: 13.5 }}>{member.persona.name}</strong>
              <span
                style={{
                  fontSize: 10.5,
                  fontFamily: "var(--font-mono, monospace)",
                  padding: "2px 7px",
                  borderRadius: 999,
                  background: TRACK_COLORS[member.persona.track] ?? "rgba(255,255,255,0.08)",
                  border: "1px solid var(--line)",
                  whiteSpace: "nowrap",
                }}
              >
                {member.persona.track}
              </span>
            </div>
            <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--ink-soft)", lineHeight: 1.45 }}>
              {member.matchReason}
            </p>
          </div>
        ))}
      </div>

      {!unlocked || !activeBundle ? (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "12px 16px",
            borderRadius: "var(--r-md, 10px)",
            border: "1px solid var(--line)",
            background: "rgba(139, 92, 246, 0.06)",
          }}
        >
          <span style={{ fontSize: 13, color: "var(--ink-soft)" }}>
            🔒 Unlock this drop to download the tailored <code>.claude/agents/</code> &amp;{" "}
            <code>.agents/skills/</code> squad bundle.
          </span>
          <Link href={unlockHref} className="btn btn-primary" style={{ padding: "7px 16px", fontSize: 13 }}>
            Unlock squad bundle
          </Link>
        </div>
      ) : (
        <div>
          <div className="watch-actions" style={{ marginBottom: 14 }}>
            <button
              type="button"
              className="prompt-copy-btn"
              onClick={() => download(activeBundle.installSh, `${slug}-install-squad.sh`)}
            >
              Download install-squad.sh
            </button>
            <button
              type="button"
              className="prompt-copy-btn"
              onClick={() => download(activeBundle.installPs1, `${slug}-install-squad.ps1`)}
            >
              Download install-squad.ps1
            </button>
            {activeFile && (
              <button
                type="button"
                className="prompt-copy-btn"
                onClick={() => copyFile(activeFile.path, activeFile.content)}
              >
                {copiedPath === activeFile.path ? "Copied!" : `Copy ${activeFile.filename}`}
              </button>
            )}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            {activeBundle.files.map((file, idx) => (
              <button
                key={file.path}
                type="button"
                className="prompt-copy-btn"
                style={{
                  fontSize: 12,
                  padding: "4px 10px",
                  borderColor: idx === activeFileIdx ? "var(--violet)" : undefined,
                  background: idx === activeFileIdx ? "rgba(139, 92, 246, 0.14)" : undefined,
                }}
                onClick={() => setActiveFileIdx(idx)}
              >
                {file.path}
              </button>
            ))}
          </div>

          {activeFile && (
            <pre
              style={{
                margin: 0,
                maxHeight: 240,
                overflow: "auto",
                padding: "12px 14px",
                borderRadius: "var(--r-sm, 8px)",
                background: "#0B0D14",
                border: "1px solid var(--line)",
                fontSize: 12,
                lineHeight: 1.5,
                fontFamily: "var(--font-mono, monospace)",
                color: "var(--ink-soft)",
              }}
            >
              {activeFile.content}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
