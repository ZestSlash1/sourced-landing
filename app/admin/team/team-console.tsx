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
  { value: 21600, label: "6h" },
  { value: 43200, label: "12h" },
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
  const [pulseFeedback, setPulseFeedback] = useState<string | null>(null);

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
      const json = (await res.json().catch(() => ({}))) as TeamSnapshot & {
        pulseSent?: boolean;
        error?: string;
      };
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

  const { config, runtime, recentPacks, workerOnline, telegramConfigured } = snap;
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
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Page Header */}
      <div className="adm-page-header" style={{ marginBottom: 0 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h1 className="adm-page-title">Autonomous Crew</h1>
            <span className={`adm-badge ${workerOnline ? "adm-badge-emerald" : "adm-badge-rose"}`}>
              <span
                className={`adm-dot ${workerOnline ? "adm-dot-emerald is-pulsing" : "adm-dot-rose"}`}
                aria-hidden="true"
              />
              {workerOnline ? `Falcon Online (${formatAge(runtime.workerHeartbeatAt)})` : "Falcon Offline"}
            </span>
          </div>
          <p className="adm-page-sub adm-mono" style={{ fontSize: 12 }}>
            7-agent intelligence loop · Falcon local compute + Rust clustering
          </p>
        </div>

        <div className="adm-page-actions">
          <button
            type="button"
            className="adm-btn adm-btn-sm adm-btn-ghost"
            disabled={busyKey === "pulse" || !telegramConfigured}
            onClick={sendPulse}
          >
            {busyKey === "pulse" ? "Sending…" : pulseFeedback ?? "Send Telegram Pulse"}
          </button>

          <div
            className="adm-card-tight"
            style={{
              padding: "4px 10px",
              borderRadius: "var(--adm-r-md)",
              display: "inline-flex",
              alignItems: "center",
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

      {/* Crew Status Bar */}
      <div
        className="adm-mono"
        role="status"
        aria-label="Crew telemetry status"
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px 0",
          padding: "8px 14px",
          borderRadius: "var(--adm-r-md)",
          background: "var(--adm-surface)",
          border: "1px solid var(--adm-border)",
          boxShadow: "var(--adm-specular)",
          fontSize: 11.5,
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            paddingRight: 14,
            borderRight: "1px solid var(--adm-border)",
          }}
        >
          <span
            className={`adm-dot ${
              runtime.ollamaOk ? "adm-dot-emerald" : runtime.ollamaOk === false ? "adm-dot-rose" : ""
            }`}
            aria-hidden="true"
          />
          <span className="adm-subtle">Ollama</span>
          <span
            style={{
              fontWeight: 600,
              color:
                runtime.ollamaOk === null
                  ? "var(--adm-text-2)"
                  : runtime.ollamaOk
                    ? "var(--adm-emerald-text)"
                    : "var(--adm-rose-text)",
            }}
          >
            {runtime.ollamaOk === null ? "UNKNOWN" : runtime.ollamaOk ? "UP" : "DOWN"}
          </span>
        </span>

        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "0 14px",
            borderRight: "1px solid var(--adm-border)",
          }}
        >
          <span
            className={`adm-dot ${runtime.omnirouteOk ? "adm-dot-emerald" : "adm-dot-amber"}`}
            aria-hidden="true"
          />
          <span className="adm-subtle">OmniRoute</span>
          <span
            style={{
              fontWeight: 600,
              color:
                runtime.omnirouteOk === null
                  ? "var(--adm-text-2)"
                  : runtime.omnirouteOk
                    ? "var(--adm-emerald-text)"
                    : "var(--adm-amber-text)",
            }}
          >
            {runtime.omnirouteOk === null ? "UNKNOWN" : runtime.omnirouteOk ? "UP" : "FALLBACK"}
          </span>
        </span>

        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "0 14px",
            borderRight: "1px solid var(--adm-border)",
          }}
        >
          <span className="adm-subtle">Telegram</span>
          <span
            style={{
              fontWeight: 600,
              color: telegramConfigured ? "var(--adm-emerald-text)" : "var(--adm-text-2)",
            }}
          >
            {telegramConfigured ? "CONNECTED" : "NOT SET"}
          </span>
        </span>

        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "0 14px",
            borderRight: "1px solid var(--adm-border)",
          }}
        >
          <span className="adm-subtle">Approved Clusters</span>
          <span style={{ fontWeight: 600, color: "var(--adm-violet-text)" }}>
            {runtime.approvedClusters.length}
          </span>
        </span>

        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            paddingLeft: 14,
          }}
        >
          <span className="adm-subtle">Launch Packs</span>
          <span style={{ fontWeight: 600, color: "var(--adm-text)" }}>
            {recentPacks.length}
          </span>
        </span>
      </div>

      {errorMsg && (
        <div
          className="adm-mono"
          style={{
            padding: "10px 14px",
            borderRadius: "var(--adm-r-md)",
            background: "var(--adm-rose-bg)",
            border: "1px solid rgba(244, 63, 94, 0.32)",
            color: "var(--adm-rose-text)",
            fontSize: 12,
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* Crew Command & Thinking Console */}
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
        quickPrompts={["Run scout", "Run triage", "Run architect", "Run seo", "Send pulse"]}
        onSubmit={handleCrewCommand}
      />

      {/* 7-Agent Roster Grid */}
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
          const isWorking = rt.status === "working";
          const isError = rt.status === "error";

          const badgeLabel = isWorking
            ? "WORKING"
            : isQueued
              ? "QUEUED"
              : rt.status.toUpperCase();

          const badgeClass = isWorking
            ? "adm-badge-violet"
            : isQueued
              ? "adm-badge-amber"
              : isError
                ? "adm-badge-rose"
                : cfg.enabled
                  ? "adm-badge-emerald"
                  : "adm-badge-neutral";

          const dotClass = isWorking
            ? "adm-dot-violet is-pulsing"
            : isQueued
              ? "adm-dot-amber is-pulsing"
              : isError
                ? "adm-dot-rose"
                : cfg.enabled
                  ? "adm-dot-emerald is-pulsing"
                  : "";

          return (
            <div
              key={meta.id}
              className="adm-card"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
                borderColor: isWorking ? "rgba(167, 139, 250, 0.4)" : undefined,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="adm-display" style={{ fontSize: 15.5, fontWeight: 600 }}>
                      {meta.name}
                    </span>
                    <span className={`adm-badge ${badgeClass}`}>
                      <span className={`adm-dot ${dotClass}`} aria-hidden="true" />
                      {badgeLabel}
                    </span>
                  </div>
                  <div
                    className="adm-mono"
                    style={{ fontSize: 11, color: "var(--adm-text-2)", marginTop: 3 }}
                  >
                    {meta.role}
                  </div>
                </div>

                <button
                  type="button"
                  className="adm-btn adm-btn-sm adm-btn-ghost"
                  disabled={busyKey === `toggle:${meta.id}`}
                  onClick={() =>
                    mutateTeam(`toggle:${meta.id}`, {
                      action: "update_agent",
                      agentId: meta.id,
                      enabled: !cfg.enabled,
                    })
                  }
                  style={{
                    color: cfg.enabled ? "var(--adm-emerald-text)" : "var(--adm-text-3)",
                    borderColor: cfg.enabled ? "rgba(16, 185, 129, 0.28)" : undefined,
                  }}
                >
                  {cfg.enabled ? "Enabled" : "Disabled"}
                </button>
              </div>

              <p className="adm-muted" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.48 }}>
                {meta.description}
              </p>

              <div
                className="adm-mono adm-subtle"
                style={{
                  fontSize: 11,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  paddingTop: 8,
                  borderTop: "1px solid var(--adm-border)",
                }}
              >
                <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  Last: {formatAge(rt.lastRunAt)} · {formatDuration(rt.lastDurationMs)}
                </span>
                <span style={{ whiteSpace: "nowrap", flexShrink: 0 }}>Runs: {rt.runsCount}</span>
              </div>

              {(rt.lastError || rt.lastSummary) && (
                <div
                  className="adm-mono"
                  title={rt.lastError ?? rt.lastSummary ?? undefined}
                  style={{
                    fontSize: 11,
                    padding: "8px 10px",
                    borderRadius: "var(--adm-r-sm)",
                    background: rt.lastError ? "var(--adm-rose-bg)" : "var(--adm-rail)",
                    border: `1px solid ${
                      rt.lastError ? "rgba(244, 63, 94, 0.28)" : "var(--adm-border)"
                    }`,
                    color: rt.lastError ? "var(--adm-rose-text)" : "var(--adm-text-2)",
                    lineHeight: 1.45,
                    maxHeight: 74,
                    overflowY: "auto",
                    wordBreak: "break-word",
                  }}
                >
                  {rt.lastError ?? rt.lastSummary}
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  marginTop: "auto",
                }}
              >
                <label
                  className="adm-mono adm-muted"
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11 }}
                >
                  Cadence
                  <select
                    aria-label={`${meta.name} cadence`}
                    className="adm-select adm-mono"
                    value={cfg.intervalSec}
                    disabled={busyKey === `interval:${meta.id}`}
                    onChange={(e) =>
                      mutateTeam(`interval:${meta.id}`, {
                        action: "update_agent",
                        agentId: meta.id,
                        intervalSec: Number(e.target.value),
                      })
                    }
                    style={{ height: 26, fontSize: 11, padding: "0 6px" }}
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
                  className="adm-btn adm-btn-sm adm-btn-ghost"
                  disabled={busyKey === `run:${meta.id}` || isWorking || isQueued}
                  onClick={() =>
                    mutateTeam(`run:${meta.id}`, { action: "run_now", agentId: meta.id })
                  }
                >
                  {isWorking ? "Working…" : isQueued ? "Queued…" : "Run Now"}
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
        <section className="adm-card">
          <div className="adm-panel-header">
            <h2 className="adm-panel-title">Activity Feed</h2>
            <span className="adm-badge adm-badge-neutral">
              {runtime.activityLog.length} events
            </span>
          </div>

          {runtime.activityLog.length === 0 ? (
            <p className="adm-mono adm-muted" style={{ fontSize: 12, margin: 0 }}>
              No crew activity recorded yet. Start `npm run worker` on falcon or click Run Now.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", maxHeight: 420, overflowY: "auto" }}>
              {runtime.activityLog.map((entry) => {
                const badgeClass =
                  entry.level === "error"
                    ? "adm-badge-rose"
                    : entry.level === "warn"
                      ? "adm-badge-amber"
                      : "adm-badge-violet";

                return (
                  <div
                    key={entry.id}
                    className="adm-mono"
                    style={{
                      padding: "9px 2px",
                      borderBottom: "1px solid var(--adm-border)",
                      fontSize: 11.5,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <span className={`adm-badge ${badgeClass}`}>{entry.agentId}</span>
                      <span className="adm-subtle" style={{ fontSize: 11 }}>
                        {formatAge(entry.ts)}
                        {entry.durationMs !== undefined ? ` · ${formatDuration(entry.durationMs)}` : ""}
                      </span>
                    </div>
                    <div style={{ color: "var(--adm-text)", lineHeight: 1.45 }}>
                      {entry.summary}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Source ROI / Launch Vault */}
        <section className="adm-card">
          <div className="adm-panel-header">
            <div className="adm-segmented" role="tablist" aria-label="Intelligence panels">
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "roi"}
                className={`adm-segmented-btn ${rightTab === "roi" ? "is-active" : ""}`}
                onClick={() => setRightTab("roi")}
              >
                Source ROI ({runtime.sourceRoi.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "vault"}
                className={`adm-segmented-btn ${rightTab === "vault" ? "is-active" : ""}`}
                onClick={() => setRightTab("vault")}
              >
                Launch Vault ({recentPacks.length})
              </button>
            </div>
          </div>

          {rightTab === "roi" ? (
            runtime.sourceRoi.length === 0 ? (
              <p className="adm-mono adm-muted" style={{ fontSize: 12, margin: 0 }}>
                Guardian hasn&apos;t computed Source ROI yet. Click Run Now on Guardian.
              </p>
            ) : (
              <div className="adm-table-wrap" style={{ overflowX: "auto" }}>
                <table className="adm-table" style={{ fontSize: 12 }}>
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Signals</th>
                      <th>Complaints</th>
                      <th>Yield</th>
                      <th>Published</th>
                      <th>Weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runtime.sourceRoi.map((row) => {
                      const yieldPct = Math.max(0, Math.min(100, row.complaintYieldPct));
                      const barColor = yieldPct >= 25 ? "var(--adm-emerald)" : "var(--adm-violet)";

                      return (
                        <tr key={row.source}>
                          <td className="adm-mono" style={{ fontWeight: 600 }}>
                            {row.source}
                          </td>
                          <td className="adm-mono adm-muted">{row.rawSignals}</td>
                          <td className="adm-mono adm-muted">{row.complaints}</td>
                          <td className="adm-mono" style={{ minWidth: 96 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <span
                                style={{
                                  color: yieldPct >= 25 ? "var(--adm-emerald-text)" : "var(--adm-text-2)",
                                  minWidth: 34,
                                }}
                              >
                                {row.complaintYieldPct}%
                              </span>
                              <div
                                style={{
                                  flex: 1,
                                  height: 4,
                                  borderRadius: 999,
                                  background: "var(--adm-track)",
                                  overflow: "hidden",
                                }}
                              >
                                <div
                                  style={{
                                    width: `${yieldPct}%`,
                                    height: "100%",
                                    borderRadius: 999,
                                    background: barColor,
                                  }}
                                />
                              </div>
                            </div>
                          </td>
                          <td
                            className="adm-mono"
                            style={{
                              color:
                                row.publishedDrops > 0
                                  ? "var(--adm-violet-soft)"
                                  : "var(--adm-text-3)",
                            }}
                          >
                            {row.publishedDrops}
                          </td>
                          <td className="adm-mono">{row.priorityWeight.toFixed(1)}x</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : recentPacks.length === 0 ? (
            <p className="adm-mono adm-muted" style={{ fontSize: 12, margin: 0 }}>
              No launch packs stockpiled yet. Run Distributor to generate packs for published drops.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, maxHeight: 420, overflowY: "auto" }}>
              {recentPacks.map((pack) => (
                <div
                  key={pack.ideaId}
                  className="adm-card-tight"
                  style={{
                    background: "var(--adm-rail)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>{pack.title}</div>
                  <div className="adm-mono adm-muted" style={{ fontSize: 11.5, lineHeight: 1.45 }}>
                    {pack.shortHook}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="adm-btn adm-btn-sm adm-btn-ghost"
                      onClick={() => copyText(`x:${pack.ideaId}`, pack.xThread.join("\n\n---\n\n"))}
                    >
                      {copiedId === `x:${pack.ideaId}` ? "Copied ✓" : "Copy X Thread"}
                    </button>
                    <button
                      type="button"
                      className="adm-btn adm-btn-sm adm-btn-ghost"
                      onClick={() => copyText(`bsky:${pack.ideaId}`, pack.blueskyPost)}
                    >
                      {copiedId === `bsky:${pack.ideaId}` ? "Copied ✓" : "Copy Bluesky"}
                    </button>
                    <button
                      type="button"
                      className="adm-btn adm-btn-sm adm-btn-ghost"
                      onClick={() => copyText(`nl:${pack.ideaId}`, pack.newsletterBlurb)}
                    >
                      {copiedId === `nl:${pack.ideaId}` ? "Copied ✓" : "Copy Newsletter"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
