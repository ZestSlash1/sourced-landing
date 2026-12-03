"use client";

import { useEffect, useState } from "react";
import { AGENT_ROSTER, type AgentId, type TeamSnapshot } from "@/lib/agents/types";
import { TactileSwitch } from "@/components/uipeak/tactile-controls";
import { AgentPromptComposer } from "@/components/boardui/agent-prompt-composer";

const INTERVAL_OPTIONS = [
  { value: 120, label: "2m" },
  { value: 300, label: "5m" },
  { value: 900, label: "15m" },
  { value: 1800, label: "30m" },
  { value: 3600, label: "1h" },
  { value: 7200, label: "2h" },
];

function formatAge(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export default function TeamConsole({ initial }: { initial: TeamSnapshot }) {
  const [snap, setSnap] = useState<TeamSnapshot>(initial);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"roi" | "vault">("roi");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/admin/team", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as TeamSnapshot;
        if (!cancelled) setSnap(json);
      } catch {
        // Silent background poll retry
      }
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  async function mutateTeam(key: string, payload: Record<string, unknown>) {
    setBusyKey(key);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as TeamSnapshot & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      setSnap(json);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  const { config, runtime, recentPacks, workerOnline, telegramConfigured } = snap;
  const [pulseFeedback, setPulseFeedback] = useState<string | null>(null);

  async function sendPulse() {
    setBusyKey("pulse");
    setErrorMsg(null);
    setPulseFeedback(null);
    try {
      const res = await fetch("/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send_pulse" }),
      });
      const json = (await res.json().catch(() => ({}))) as TeamSnapshot & { pulseSent?: boolean; error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      setSnap(json);
      setPulseFeedback(json.pulseSent ? "Pulse sent ✓" : "Telegram not configured");
      setTimeout(() => setPulseFeedback(null), 2500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      {/* Header & Telemetry Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
        }}
      >
        <div>
          <h1 className="display" style={{ fontSize: 26, fontWeight: 700, margin: 0, letterSpacing: "-0.015em" }}>
            Autonomous Crew
          </h1>
          <p className="mono" style={{ fontSize: 12, color: "var(--ink-soft)", marginTop: 4 }}>
            6-agent intelligence loop · Falcon local compute + Rust clustering
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="admin-btn admin-btn-ghost"
            disabled={busyKey === "pulse" || !telegramConfigured}
            onClick={sendPulse}
            style={{ fontSize: 12, padding: "8px 14px" }}
          >
            {busyKey === "pulse" ? "Sending…" : pulseFeedback ?? "Send Telegram Pulse"}
          </button>

          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "5px 12px",
              borderRadius: 12,
              background: "rgba(255, 255, 255, 0.03)",
              border: "1px solid rgba(255, 255, 255, 0.08)",
            }}
          >
            <TactileSwitch
              checked={config.autopilotEnabled}
              disabled={busyKey === "autopilot"}
              accent="emerald"
              size="sm"
              label={config.autopilotEnabled ? "Autopilot ON" : "Autopilot Paused"}
              onChange={(enabled) =>
                mutateTeam("autopilot", { action: "set_autopilot", enabled })
              }
            />
          </div>
        </div>
      </div>

      {/* Live Telemetry Chips */}
      <div
        className="mono"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          fontSize: 11,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <span
          style={{
            padding: "4px 10px",
            borderRadius: "var(--r-chip)",
            background: workerOnline ? "rgba(16, 185, 129, 0.12)" : "rgba(255, 51, 102, 0.12)",
            border: `1px solid ${workerOnline ? "rgba(16, 185, 129, 0.3)" : "rgba(255, 51, 102, 0.3)"}`,
            color: workerOnline ? "var(--lime)" : "var(--coral-deep)",
          }}
        >
          Falcon Worker: {workerOnline ? `ONLINE (${formatAge(runtime.workerHeartbeatAt)})` : "OFFLINE"}
        </span>
        <span
          style={{
            padding: "4px 10px",
            borderRadius: "var(--r-chip)",
            background: "rgba(22, 24, 36, 0.8)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            color: runtime.ollamaOk ? "var(--lime)" : runtime.ollamaOk === false ? "var(--coral-deep)" : "var(--ink-soft)",
          }}
        >
          Ollama: {runtime.ollamaOk === null ? "UNKNOWN" : runtime.ollamaOk ? "UP" : "DOWN"}
        </span>
        <span
          style={{
            padding: "4px 10px",
            borderRadius: "var(--r-chip)",
            background: "rgba(22, 24, 36, 0.8)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            color: runtime.omnirouteOk ? "var(--lime)" : "var(--ink-soft)",
          }}
        >
          OmniRoute: {runtime.omnirouteOk === null ? "UNKNOWN" : runtime.omnirouteOk ? "UP" : "FALLBACK"}
        </span>
        <span
          style={{
            padding: "4px 10px",
            borderRadius: "var(--r-chip)",
            background: telegramConfigured ? "rgba(16, 185, 129, 0.12)" : "rgba(22, 24, 36, 0.8)",
            border: `1px solid ${telegramConfigured ? "rgba(16, 185, 129, 0.3)" : "rgba(255, 255, 255, 0.08)"}`,
            color: telegramConfigured ? "var(--lime)" : "var(--ink-soft)",
          }}
        >
          Telegram: {telegramConfigured ? "CONNECTED" : "NOT SET"}
        </span>
        <span
          style={{
            padding: "4px 10px",
            borderRadius: "var(--r-chip)",
            background: "rgba(124, 58, 237, 0.12)",
            border: "1px solid rgba(124, 58, 237, 0.3)",
            color: "var(--violet-deep)",
          }}
        >
          Approved Clusters: {runtime.approvedClusters.length}
        </span>
        <span
          style={{
            padding: "4px 10px",
            borderRadius: "var(--r-chip)",
            background: "rgba(22, 24, 36, 0.8)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            color: "var(--ink)",
          }}
        >
          Launch Packs: {recentPacks.length}
        </span>
      </div>

      {errorMsg && (
        <div
          className="mono"
          style={{
            padding: "10px 14px",
            borderRadius: "var(--r-md)",
            background: "rgba(255, 51, 102, 0.12)",
            border: "1px solid rgba(255, 51, 102, 0.35)",
            color: "var(--coral-deep)",
            fontSize: 12,
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* BoardUI Crew Command & Thinking Console */}
      {(() => {
        const activeAgent = AGENT_ROSTER.find((a) => runtime.agents[a.id]?.status === "working");
        const activeRt = activeAgent ? runtime.agents[activeAgent.id] : null;
        const enabledCount = AGENT_ROSTER.filter((a) => config.agents[a.id]?.enabled).length;
        const activePct = Math.round((enabledCount / AGENT_ROSTER.length) * 100);

        const handleCrewCommand = (cmd: string) => {
          const lower = cmd.toLowerCase();
          if (lower.includes("pulse")) {
            void sendPulse();
            return;
          }
          if (lower.includes("pause")) {
            void mutateTeam("autopilot", { action: "set_autopilot", enabled: false });
            return;
          }
          if (lower.includes("resume") || lower.includes("start autopilot")) {
            void mutateTeam("autopilot", { action: "set_autopilot", enabled: true });
            return;
          }
          const matchedAgent = AGENT_ROSTER.find((a) => lower.includes(a.id));
          const targetId: AgentId = matchedAgent?.id ?? "scout";
          void mutateTeam(`run-${targetId}`, { action: "run_now", agentId: targetId });
        };

        return (
          <AgentPromptComposer
            initialPrompt={
              activeAgent
                ? `${activeAgent.name} is currently processing: ${activeRt?.lastSummary ?? "running autonomous loop"}`
                : "Monitor signal ingestion, run clustering arbiter, and queue top drops."
            }
            placeholder="Dispatch crew command (e.g. 'run scout', 'run architect', 'send pulse')..."
            modelLabel={runtime.omnirouteOk ? "Gemini 3.1 Pro" : "Ollama Local"}
            branchLabel="main"
            workspaceLabel="falcon-crew"
            modeLabel={config.autopilotEnabled ? "Autopilot" : "Manual"}
            contextPercent={activePct}
            thinkingDurationLabel={
              activeRt?.lastDurationMs ? formatDuration(activeRt.lastDurationMs) : "live"
            }
            isThinking={Boolean(activeAgent) || busyKey !== null}
            quickPrompts={["Run scout", "Run triage", "Run architect", "Send pulse"]}
            onSubmit={handleCrewCommand}
          />
        );
      })()}

      {/* 6-Agent Roster Grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 14,
        }}
      >
        {AGENT_ROSTER.map((meta) => {
          const cfg = config.agents[meta.id];
          const rt = runtime.agents[meta.id];
          const isQueued = Boolean(config.runNowRequests[meta.id]);
          const badgeLabel = rt.status === "working" ? "WORKING" : isQueued ? "QUEUED" : rt.status.toUpperCase();
          const badgeColor =
            rt.status === "working"
              ? "var(--violet-deep)"
              : isQueued
                ? "var(--sky)"
                : rt.status === "error"
                  ? "var(--coral-deep)"
                  : "var(--lime)";

          return (
            <div
              key={meta.id}
              style={{
                background: "linear-gradient(180deg, rgba(22, 24, 36, 0.92) 0%, rgba(16, 18, 26, 0.96) 100%)",
                border: `1px solid ${rt.status === "working" ? "rgba(124, 58, 237, 0.55)" : "rgba(255, 255, 255, 0.08)"}`,
                borderRadius: "var(--r-xl)",
                padding: "16px 18px",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="display" style={{ fontSize: 16, fontWeight: 700 }}>
                      {meta.name}
                    </span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10,
                        padding: "2px 7px",
                        borderRadius: "var(--r-chip)",
                        border: "1px solid rgba(255, 255, 255, 0.12)",
                        color: badgeColor,
                      }}
                    >
                      {badgeLabel}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: "var(--violet-deep)", marginTop: 2 }}>
                    {meta.role}
                  </div>
                </div>

                <button
                  type="button"
                  className="admin-btn admin-btn-ghost"
                  disabled={busyKey === `toggle:${meta.id}`}
                  onClick={() =>
                    mutateTeam(`toggle:${meta.id}`, {
                      action: "update_agent",
                      agentId: meta.id,
                      enabled: !cfg.enabled,
                    })
                  }
                  style={{
                    fontSize: 11,
                    padding: "4px 10px",
                    color: cfg.enabled ? "var(--lime)" : "var(--ink-soft)",
                    borderColor: cfg.enabled ? "rgba(16, 185, 129, 0.35)" : "rgba(255, 255, 255, 0.1)",
                  }}
                >
                  {cfg.enabled ? "Enabled" : "Disabled"}
                </button>
              </div>

              <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45, color: "var(--ink-soft)" }}>
                {meta.description}
              </p>

              <div
                className="mono"
                style={{
                  fontSize: 11,
                  color: "var(--ink-soft)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span>
                  Last: {formatAge(rt.lastRunAt)} · {formatDuration(rt.lastDurationMs)}
                </span>
                <span>Runs: {rt.runsCount}</span>
              </div>

              {(rt.lastError || rt.lastSummary) && (
                <div
                  className="mono"
                  style={{
                    fontSize: 11,
                    padding: "8px 10px",
                    borderRadius: "var(--r-md)",
                    background: rt.lastError ? "rgba(255, 51, 102, 0.08)" : "rgba(8, 9, 14, 0.7)",
                    border: `1px solid ${rt.lastError ? "rgba(255, 51, 102, 0.25)" : "rgba(255, 255, 255, 0.06)"}`,
                    color: rt.lastError ? "var(--coral-deep)" : "var(--ink)",
                    lineHeight: 1.4,
                  }}
                >
                  {rt.lastError ?? rt.lastSummary}
                </div>
              )}

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: "auto" }}>
                <label className="mono" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--ink-soft)" }}>
                  Cadence
                  <select
                    aria-label={`${meta.name} cadence`}
                    value={cfg.intervalSec}
                    disabled={busyKey === `interval:${meta.id}`}
                    onChange={(e) =>
                      mutateTeam(`interval:${meta.id}`, {
                        action: "update_agent",
                        agentId: meta.id,
                        intervalSec: Number(e.target.value),
                      })
                    }
                    style={{
                      background: "#08090E",
                      color: "var(--ink)",
                      border: "1px solid rgba(255, 255, 255, 0.14)",
                      borderRadius: "var(--r-sm)",
                      padding: "3px 6px",
                      fontSize: 11,
                    }}
                  >
                    {INTERVAL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  className="admin-btn admin-btn-ghost"
                  disabled={busyKey === `run:${meta.id}` || rt.status === "working" || isQueued}
                  onClick={() => mutateTeam(`run:${meta.id}`, { action: "run_now", agentId: meta.id })}
                  style={{ fontSize: 11.5, padding: "5px 12px" }}
                >
                  {rt.status === "working" ? "Working…" : isQueued ? "Queued…" : "Run Now"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Two-Column Intelligence Panel */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
          gap: 16,
          alignItems: "start",
        }}
      >
        {/* Left: Activity Feed */}
        <div
          style={{
            background: "rgba(16, 18, 26, 0.92)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: "var(--r-xl)",
            padding: 18,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
            <h2 className="display" style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
              Activity Feed
            </h2>
            <span className="mono" style={{ fontSize: 11, color: "var(--ink-soft)" }}>
              Latest {runtime.activityLog.length} events
            </span>
          </div>

          {runtime.activityLog.length === 0 ? (
            <p className="mono" style={{ fontSize: 12, color: "var(--ink-soft)", margin: 0 }}>
              No crew activity recorded yet. Start `npm run worker` on falcon or click Run Now.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 420, overflowY: "auto" }}>
              {runtime.activityLog.map((entry) => (
                <div
                  key={entry.id}
                  className="mono"
                  style={{
                    padding: "8px 10px",
                    borderRadius: "var(--r-md)",
                    background: "rgba(8, 9, 14, 0.7)",
                    border: "1px solid rgba(255, 255, 255, 0.06)",
                    fontSize: 11,
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span
                      style={{
                        color:
                          entry.level === "error"
                            ? "var(--coral-deep)"
                            : entry.level === "warn"
                              ? "#F59E0B"
                              : "var(--violet-deep)",
                        fontWeight: 700,
                      }}
                    >
                      [{entry.agentId}]
                    </span>
                    <span style={{ color: "var(--ink-soft)", fontVariantNumeric: "tabular-nums" }}>
                      {formatAge(entry.ts)}
                      {entry.durationMs !== undefined ? ` · ${formatDuration(entry.durationMs)}` : ""}
                    </span>
                  </div>
                  <div style={{ color: "var(--ink)", lineHeight: 1.4 }}>{entry.summary}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Source ROI / Launch Vault */}
        <div
          style={{
            background: "rgba(16, 18, 26, 0.92)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: "var(--r-xl)",
            padding: 18,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="admin-btn admin-btn-ghost"
                onClick={() => setRightTab("roi")}
                style={{
                  fontSize: 12,
                  padding: "5px 12px",
                  borderColor: rightTab === "roi" ? "rgba(124, 58, 237, 0.5)" : undefined,
                  color: rightTab === "roi" ? "var(--violet-deep)" : undefined,
                }}
              >
                Source ROI ({runtime.sourceRoi.length})
              </button>
              <button
                type="button"
                className="admin-btn admin-btn-ghost"
                onClick={() => setRightTab("vault")}
                style={{
                  fontSize: 12,
                  padding: "5px 12px",
                  borderColor: rightTab === "vault" ? "rgba(124, 58, 237, 0.5)" : undefined,
                  color: rightTab === "vault" ? "var(--violet-deep)" : undefined,
                }}
              >
                Launch Vault ({recentPacks.length})
              </button>
            </div>
          </div>

          {rightTab === "roi" ? (
            runtime.sourceRoi.length === 0 ? (
              <p className="mono" style={{ fontSize: 12, color: "var(--ink-soft)", margin: 0 }}>
                Guardian hasn&apos;t computed Source ROI yet. Click Run Now on Guardian.
              </p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="mono" style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5, fontVariantNumeric: "tabular-nums" }}>
                  <thead>
                    <tr style={{ color: "var(--ink-soft)", textAlign: "left", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                      <th style={{ padding: "6px 8px" }}>Source</th>
                      <th style={{ padding: "6px 8px" }}>Signals</th>
                      <th style={{ padding: "6px 8px" }}>Complaints</th>
                      <th style={{ padding: "6px 8px" }}>Yield</th>
                      <th style={{ padding: "6px 8px" }}>Published</th>
                      <th style={{ padding: "6px 8px" }}>Weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runtime.sourceRoi.map((row) => (
                      <tr key={row.source} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                        <td style={{ padding: "7px 8px", color: "var(--ink)" }}>{row.source}</td>
                        <td style={{ padding: "7px 8px" }}>{row.rawSignals}</td>
                        <td style={{ padding: "7px 8px" }}>{row.complaints}</td>
                        <td style={{ padding: "7px 8px", color: row.complaintYieldPct >= 25 ? "var(--lime)" : "var(--ink-soft)" }}>
                          {row.complaintYieldPct}%
                        </td>
                        <td style={{ padding: "7px 8px", color: row.publishedDrops > 0 ? "var(--violet-deep)" : "var(--ink-soft)" }}>
                          {row.publishedDrops}
                        </td>
                        <td style={{ padding: "7px 8px" }}>{row.priorityWeight.toFixed(1)}x</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : recentPacks.length === 0 ? (
            <p className="mono" style={{ fontSize: 12, color: "var(--ink-soft)", margin: 0 }}>
              No launch packs stockpiled yet. Run Distributor to generate packs for published drops.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, maxHeight: 420, overflowY: "auto" }}>
              {recentPacks.map((pack) => (
                <div
                  key={pack.ideaId}
                  style={{
                    padding: 12,
                    borderRadius: "var(--r-md)",
                    background: "rgba(8, 9, 14, 0.7)",
                    border: "1px solid rgba(255, 255, 255, 0.06)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{pack.title}</div>
                  <div className="mono" style={{ fontSize: 11, color: "var(--ink-soft)", lineHeight: 1.4 }}>
                    {pack.shortHook}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="admin-btn admin-btn-ghost"
                      style={{ fontSize: 11, padding: "4px 10px" }}
                      onClick={() => copyText(`x:${pack.ideaId}`, pack.xThread.join("\n\n---\n\n"))}
                    >
                      {copiedId === `x:${pack.ideaId}` ? "Copied ✓" : "Copy X Thread"}
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn-ghost"
                      style={{ fontSize: 11, padding: "4px 10px" }}
                      onClick={() => copyText(`bsky:${pack.ideaId}`, pack.blueskyPost)}
                    >
                      {copiedId === `bsky:${pack.ideaId}` ? "Copied ✓" : "Copy Bluesky"}
                    </button>
                    <button
                      type="button"
                      className="admin-btn admin-btn-ghost"
                      style={{ fontSize: 11, padding: "4px 10px" }}
                      onClick={() => copyText(`nl:${pack.ideaId}`, pack.newsletterBlurb)}
                    >
                      {copiedId === `nl:${pack.ideaId}` ? "Copied ✓" : "Copy Newsletter"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
