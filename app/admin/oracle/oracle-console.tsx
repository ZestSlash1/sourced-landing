"use client";

import React, { useEffect, useMemo, useState } from "react";
import { MorphIcon } from "morphicons/react";
import {
  Activity,
  Bot,
  Box,
  Cpu,
  HardDrive,
  RefreshCw,
  Server,
  Sparkles,
  Terminal,
  Zap,
} from "lucide";
import { AGENT_ROSTER, type TeamSnapshot } from "@/lib/agents/types";
import {
  isOracleOnline,
  type OraclePendingCommand,
  type OracleTelemetry,
} from "@/lib/oracle/types";
import {
  TactileButton,
  TactileSegmented,
  TactileSwitch,
} from "@/components/uipeak/tactile-controls";
import { RadialRingsChart } from "@/components/boardui/radial-rings-chart";
import { PillBarChart, type PillBarSeries } from "@/components/boardui/pill-bar-chart";
import { AgentPromptComposer } from "@/components/boardui/agent-prompt-composer";

export interface OracleDashboardPayload {
  telemetry: OracleTelemetry;
  pendingCommands: OraclePendingCommand[];
  teamSnapshot: TeamSnapshot;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatUptime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "—";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatAge(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

function StatusBadge({ ok, label, pulsing = false }: { ok: boolean; label: string; pulsing?: boolean }) {
  return (
    <span className={`adm-badge ${ok ? "adm-badge-emerald" : "adm-badge-rose"}`}>
      <span
        className={`adm-dot ${ok ? "adm-dot-emerald" : "adm-dot-rose"}${pulsing && ok ? " is-pulsing" : ""}`}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}

export default function OracleConsole({ initial }: { initial: OracleDashboardPayload }) {
  const [data, setData] = useState<OracleDashboardPayload>(initial);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dockerFilter, setDockerFilter] = useState<"all" | "running" | "exited">("all");
  const [dockerQuery, setDockerQuery] = useState("");
  const [serviceFilter, setServiceFilter] = useState<"all" | "ai" | "studio" | "tunnel" | "infra">("all");
  const [pullModelInput, setPullModelInput] = useState("");

  useEffect(() => {
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/admin/oracle", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as OracleDashboardPayload;
        if (!cancelled) setData(json);
      } catch {
        // Silent background poll retry
      }
    }, 4500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  async function dispatch(key: string, payload: Record<string, unknown>, feedback?: string) {
    setBusyKey(key);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/oracle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as OracleDashboardPayload & {
        error?: string;
        pulseSent?: boolean;
      };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      setData({
        telemetry: json.telemetry,
        pendingCommands: json.pendingCommands,
        teamSnapshot: json.teamSnapshot,
      });
      if (feedback) {
        setStatusMsg(feedback);
        setTimeout(() => setStatusMsg(null), 3200);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCommandSubmit(raw: string) {
    const cmd = raw.trim();
    const lower = cmd.toLowerCase();
    if (!cmd) return;

    if (lower === "pulse" || lower === "send pulse") {
      await dispatch("pulse", { action: "send_pulse" }, "Studio Pulse dispatched to Telegram");
      return;
    }
    if (lower === "refresh") {
      await dispatch("refresh", { action: "refresh_now" }, "Telemetry refresh queued");
      return;
    }
    if (lower === "df" || lower === "disk") {
      await dispatch("df", { action: "host_action", op: "df" }, "Queued df -h on zebi-sg-01");
      return;
    }
    if (lower === "free" || lower === "ram" || lower === "mem") {
      await dispatch("free", { action: "host_action", op: "free" }, "Queued free -h on zebi-sg-01");
      return;
    }
    if (lower === "restart worker" || lower === "pm2 restart") {
      await dispatch(
        "pm2:restart",
        { action: "pm2_action", target: "sourced-falcon-worker", op: "restart" },
        "Worker restart queued",
      );
      return;
    }
    if (lower === "logs worker" || lower === "worker logs") {
      await dispatch(
        "pm2:logs",
        { action: "pm2_action", target: "sourced-falcon-worker", op: "logs" },
        "Fetching worker logs...",
      );
      return;
    }
    if (lower === "restart ollama") {
      await dispatch(
        "systemd:restart:ollama",
        { action: "systemd_action", target: "ollama.service", op: "restart" },
        "Ollama restart queued",
      );
      return;
    }
    const dockerMatch = cmd.match(/^docker\s+(start|stop|restart|logs)\s+([a-zA-Z0-9_.-]+)$/i);
    if (dockerMatch) {
      await dispatch(
        `docker:${dockerMatch[1]}:${dockerMatch[2]}`,
        { action: "docker_action", target: dockerMatch[2], op: dockerMatch[1].toLowerCase() },
        `Queued docker ${dockerMatch[1].toLowerCase()} ${dockerMatch[2]}`,
      );
      return;
    }
    const runMatch = lower.match(/^run\s+(scout|triage|arbiter|architect|distributor|guardian)$/);
    if (runMatch) {
      await dispatch(
        `agent:${runMatch[1]}`,
        { action: "run_agent", agentId: runMatch[1] },
        `Triggered ${runMatch[1]}`,
      );
      return;
    }

    setErrorMsg(
      `Unknown command "${cmd}". Try: "restart worker", "logs worker", "restart ollama", "docker logs n8n", "run triage", "pulse", "df", "free".`,
    );
  }

  const { telemetry, pendingCommands, teamSnapshot } = data;
  const online = isOracleOnline(telemetry.collectedAt);

  const runningDockerCount = telemetry.docker.filter((c) => c.state === "running").length;
  const activeSystemdCount = telemetry.systemd.filter((s) => s.activeState === "active").length;

  const radialItems = useMemo(() => {
    const usedGb = Number((telemetry.memUsedBytes / 1024 ** 3).toFixed(1));
    const availGb = Number((telemetry.memAvailableBytes / 1024 ** 3).toFixed(1));
    return [
      { label: `RAM Used (${usedGb}G)`, value: Math.max(1, Math.round(telemetry.memPct)), color: "var(--adm-violet)" },
      { label: `RAM Free (${availGb}G)`, value: Math.max(1, Math.round(100 - telemetry.memPct)), color: "var(--adm-sky)" },
      { label: `Disk Used (${telemetry.diskPct}%)`, value: Math.max(1, telemetry.diskPct), color: "var(--adm-amber)" },
      { label: `Docker (${runningDockerCount}/${telemetry.docker.length || 1})`, value: Math.max(1, runningDockerCount * 4), color: "var(--adm-emerald)" },
    ];
  }, [telemetry, runningDockerCount]);

  const pillSeries: PillBarSeries<"cpu" | "ram" | "load">[] = useMemo(() => {
    const samples = telemetry.samples.slice(-12);
    const fmt = (iso: string) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime())
        ? "Now"
        : d.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit" });
    };
    const safeSamples =
      samples.length > 0
        ? samples
        : [{ ts: new Date().toISOString(), cpuPct: telemetry.cpuPct, memPct: telemetry.memPct, load1m: telemetry.loadAvg[0] }];

    return [
      {
        key: "cpu",
        label: "CPU %",
        headlineValue: `${telemetry.cpuPct}%`,
        deltaLabel: `${telemetry.cpuCount} vCPU`,
        data: safeSamples.map((s) => ({
          label: fmt(s.ts),
          value: Math.max(1, s.cpuPct),
          detail: `${s.cpuPct}% CPU`,
        })),
      },
      {
        key: "ram",
        label: "RAM %",
        headlineValue: `${telemetry.memPct}%`,
        deltaLabel: `${formatBytes(telemetry.memUsedBytes)} / ${formatBytes(telemetry.memTotalBytes)}`,
        data: safeSamples.map((s) => ({
          label: fmt(s.ts),
          value: Math.max(1, s.memPct),
          detail: `${s.memPct}% RAM`,
        })),
      },
      {
        key: "load",
        label: "Load 1m",
        headlineValue: `${telemetry.loadAvg[0].toFixed(2)}`,
        deltaLabel: `5m ${telemetry.loadAvg[1].toFixed(2)}`,
        data: safeSamples.map((s) => ({
          label: fmt(s.ts),
          value: Math.max(1, Math.round(s.load1m * 10)),
          detail: `Load ${s.load1m.toFixed(2)}`,
        })),
      },
    ];
  }, [telemetry]);

  const filteredDocker = useMemo(() => {
    return telemetry.docker.filter((c) => {
      if (dockerFilter === "running" && c.state !== "running") return false;
      if (dockerFilter === "exited" && c.state === "running") return false;
      if (dockerQuery.trim()) {
        const q = dockerQuery.trim().toLowerCase();
        return c.name.toLowerCase().includes(q) || c.image.toLowerCase().includes(q);
      }
      return true;
    });
  }, [telemetry.docker, dockerFilter, dockerQuery]);

  const filteredSystemd = useMemo(() => {
    if (serviceFilter === "all") return telemetry.systemd;
    return telemetry.systemd.filter((s) => s.category === serviceFilter);
  }, [telemetry.systemd, serviceFilter]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Page Header & Studio Pulse Controls */}
      <div className="adm-page-header" style={{ marginBottom: 0 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ color: "var(--adm-violet-soft)", display: "inline-flex" }}>
              <MorphIcon icon={Server} size={18} />
            </span>
            <h1 className="adm-page-title">Oracle Command Center</h1>
            <StatusBadge
              ok={online}
              label={online ? `${telemetry.host} ONLINE` : `${telemetry.host} OFFLINE`}
              pulsing
            />
            <span className="adm-badge adm-badge-neutral">
              {telemetry.arch} · up {formatUptime(telemetry.uptimeSec)} · sync {formatAge(telemetry.collectedAt)}
            </span>
          </div>
          <p className="adm-page-sub adm-mono" style={{ fontSize: 12 }}>
            Live host telemetry, AI engines, systemd units, and Docker containers on{" "}
            <code style={{ color: "var(--adm-violet-soft)" }}>{telemetry.host}</code>
          </p>
        </div>

        <div className="adm-page-actions" style={{ gap: 12 }}>
          <TactileSwitch
            checked={teamSnapshot.config.autopilotEnabled}
            onChange={(next) =>
              dispatch("autopilot", { action: "toggle_autopilot", enabled: next }, `Autopilot ${next ? "ON" : "PAUSED"}`)
            }
            label="Autopilot"
            accent="violet"
            size="sm"
            disabled={busyKey === "autopilot"}
          />
          <TactileSwitch
            checked={teamSnapshot.config.quietAlerts}
            onChange={(next) =>
              dispatch("quiet", { action: "toggle_quiet_alerts", enabled: next }, `Quiet Alerts ${next ? "ON" : "OFF"}`)
            }
            label="Quiet Alerts"
            accent="emerald"
            size="sm"
            disabled={busyKey === "quiet"}
          />
          <TactileButton
            variant="ghost"
            onClick={() => dispatch("refresh", { action: "refresh_now" }, "Refresh queued (≤5s)")}
            disabled={busyKey === "refresh"}
          >
            <MorphIcon icon={RefreshCw} size={13} />
            Refresh
          </TactileButton>
          <TactileButton
            variant="primary"
            onClick={() => dispatch("pulse", { action: "send_pulse" }, "Studio Pulse sent to Telegram")}
            disabled={busyKey === "pulse"}
          >
            <MorphIcon icon={Sparkles} size={13} />
            Send Pulse
          </TactileButton>
        </div>
      </div>

      {/* Feedback Banner */}
      {(errorMsg || statusMsg || pendingCommands.length > 0) && (
        <div
          className="adm-mono"
          style={{
            padding: "10px 14px",
            borderRadius: "var(--adm-r-md)",
            fontSize: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            background: errorMsg
              ? "var(--adm-rose-bg)"
              : pendingCommands.length > 0
                ? "var(--adm-violet-bg)"
                : "var(--adm-emerald-bg)",
            border: errorMsg
              ? "1px solid rgba(244, 63, 94, 0.32)"
              : pendingCommands.length > 0
                ? "1px solid rgba(167, 139, 250, 0.32)"
                : "1px solid rgba(16, 185, 129, 0.32)",
            color: errorMsg
              ? "var(--adm-rose-text)"
              : pendingCommands.length > 0
                ? "var(--adm-violet-text)"
                : "var(--adm-emerald-text)",
          }}
        >
          <span>
            {errorMsg
              ? `Error: ${errorMsg}`
              : pendingCommands.length > 0
                ? `Executing ${pendingCommands.length} queued command(s) on zebi-sg-01: ${pendingCommands.map((c) => `${c.kind}:${c.action}`).join(", ")}`
                : statusMsg}
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="adm-kpi-grid">
        <div className="adm-kpi-card">
          <div className="adm-kpi-label">
            <span>CPU &amp; Load</span>
            <span style={{ color: "var(--adm-violet-soft)", display: "inline-flex" }}>
              <MorphIcon icon={Cpu} size={14} />
            </span>
          </div>
          <div className="adm-kpi-value">{telemetry.cpuPct}%</div>
          <div className="adm-kpi-meta">
            Load {telemetry.loadAvg.join(" / ")} · {telemetry.cpuCount} vCPUs
          </div>
        </div>

        <div className="adm-kpi-card">
          <div className="adm-kpi-label">
            <span>Memory</span>
            <span style={{ color: "var(--adm-sky)", display: "inline-flex" }}>
              <MorphIcon icon={Activity} size={14} />
            </span>
          </div>
          <div className="adm-kpi-value">{telemetry.memPct}%</div>
          <div className="adm-kpi-meta">
            {formatBytes(telemetry.memUsedBytes)} / {formatBytes(telemetry.memTotalBytes)}
          </div>
        </div>

        <div className="adm-kpi-card">
          <div className="adm-kpi-label">
            <span>Root Disk</span>
            <span style={{ color: "var(--adm-amber)", display: "inline-flex" }}>
              <MorphIcon icon={HardDrive} size={14} />
            </span>
          </div>
          <div className="adm-kpi-value">{telemetry.diskPct}%</div>
          <div className="adm-kpi-meta">
            {formatBytes(telemetry.diskUsedBytes)} / {formatBytes(telemetry.diskTotalBytes)}
          </div>
        </div>

        <div className="adm-kpi-card">
          <div className="adm-kpi-label">
            <span>Services &amp; Docker</span>
            <span style={{ color: "var(--adm-emerald)", display: "inline-flex" }}>
              <MorphIcon icon={Box} size={14} />
            </span>
          </div>
          <div className="adm-kpi-value">
            {runningDockerCount}{" "}
            <span className="adm-muted" style={{ fontSize: 13, fontWeight: 500 }}>
              containers
            </span>
          </div>
          <div className="adm-kpi-meta">
            {activeSystemdCount}/{telemetry.systemd.length} systemd · {telemetry.pm2.length} PM2
          </div>
        </div>
      </div>

      {/* BoardUI Visualizations */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
        <RadialRingsChart
          title="Host & Container Capacity"
          items={radialItems}
          total={radialItems.reduce((s, i) => s + i.value, 0)}
        />
        <PillBarChart
          title="Host Telemetry Pulse"
          series={pillSeries}
          accent="violet"
        />
      </div>

      {/* AI Engines & PM2 Worker */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
        {/* AI Inference Engines */}
        <section className="adm-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="adm-panel-header" style={{ marginBottom: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "var(--adm-violet-soft)", display: "inline-flex" }}>
                <MorphIcon icon={Bot} size={15} />
              </span>
              <h2 className="adm-panel-title">AI Inference Engines</h2>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <StatusBadge ok={telemetry.ollama.up} label="Ollama" />
              <StatusBadge ok={telemetry.omniroute.up} label={`OmniRoute (${telemetry.omniroute.modelCount})`} />
            </div>
          </div>

          {telemetry.ollama.models.length === 0 ? (
            <div className="adm-mono adm-muted" style={{ fontSize: 12 }}>
              No Ollama models reported yet.
            </div>
          ) : (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Size</th>
                    <th>State</th>
                    <th style={{ textAlign: "right" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {telemetry.ollama.models.map((m) => (
                    <tr key={m.name}>
                      <td className="adm-mono" style={{ fontWeight: 600 }}>
                        {m.name}
                      </td>
                      <td className="adm-mono adm-muted">{formatBytes(m.sizeBytes)}</td>
                      <td>
                        <span className={`adm-badge ${m.loaded ? "adm-badge-emerald" : "adm-badge-neutral"}`}>
                          <span
                            className={`adm-dot ${m.loaded ? "adm-dot-emerald is-pulsing" : ""}`}
                            aria-hidden="true"
                          />
                          {m.loaded ? "RAM" : "Disk"}
                        </span>
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {m.loaded ? (
                          <TactileButton
                            variant="ghost"
                            onClick={() =>
                              dispatch(
                                `unload:${m.name}`,
                                { action: "ollama_action", target: m.name, op: "unload" },
                                `Unloading ${m.name}`,
                              )
                            }
                          >
                            Unload
                          </TactileButton>
                        ) : (
                          <span className="adm-mono adm-subtle" style={{ fontSize: 11 }}>
                            idle
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!pullModelInput.trim()) return;
              void dispatch(
                "ollama:pull",
                { action: "ollama_action", target: pullModelInput.trim(), op: "pull" },
                `Pulling ${pullModelInput.trim()}...`,
              );
              setPullModelInput("");
            }}
            style={{ display: "flex", gap: 8, marginTop: "auto" }}
          >
            <input
              type="text"
              value={pullModelInput}
              onChange={(e) => setPullModelInput(e.target.value)}
              placeholder="Pull Ollama model (e.g. qwen2.5:3b)"
              className="adm-input adm-mono"
              style={{ flex: 1, fontSize: 12 }}
            />
            <TactileButton type="submit" variant="ghost" disabled={busyKey === "ollama:pull"}>
              Pull
            </TactileButton>
          </form>
        </section>

        {/* PM2 Worker & Crew Quick Dispatch */}
        <section className="adm-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="adm-panel-header" style={{ marginBottom: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "var(--adm-emerald)", display: "inline-flex" }}>
                <MorphIcon icon={Zap} size={15} />
              </span>
              <h2 className="adm-panel-title">PM2 Worker &amp; Crew</h2>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <TactileButton
                variant="ghost"
                onClick={() =>
                  dispatch("pm2:logs", { action: "pm2_action", target: "sourced-falcon-worker", op: "logs" }, "Fetching worker logs...")
                }
              >
                Logs
              </TactileButton>
              <TactileButton
                variant="primary"
                onClick={() =>
                  dispatch("pm2:restart", { action: "pm2_action", target: "sourced-falcon-worker", op: "restart" }, "Restarting worker...")
                }
              >
                Restart Worker
              </TactileButton>
            </div>
          </div>

          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Process</th>
                  <th>PID</th>
                  <th>Memory</th>
                  <th>CPU</th>
                  <th>Restarts</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {telemetry.pm2.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="adm-mono adm-muted">
                      No PM2 processes reported.
                    </td>
                  </tr>
                ) : (
                  telemetry.pm2.map((p) => (
                    <tr key={p.name}>
                      <td className="adm-mono" style={{ fontWeight: 600 }}>
                        {p.name}
                      </td>
                      <td className="adm-mono adm-muted">{p.pid}</td>
                      <td className="adm-mono adm-muted">{formatBytes(p.memoryBytes)}</td>
                      <td className="adm-mono adm-muted">{p.cpu}%</td>
                      <td className="adm-mono adm-muted">{p.restarts}</td>
                      <td>
                        <StatusBadge ok={p.status === "online"} label={p.status} pulsing />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div>
            <div
              className="adm-mono adm-subtle"
              style={{ fontSize: 10.5, marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.06em" }}
            >
              Trigger Crew Agent Now
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {AGENT_ROSTER.map((meta) => (
                <TactileButton
                  key={meta.id}
                  variant="ghost"
                  onClick={() => dispatch(`run:${meta.id}`, { action: "run_agent", agentId: meta.id }, `Queued ${meta.name}`)}
                  disabled={busyKey === `run:${meta.id}`}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polygon points="6 3 20 12 6 21 6 3" />
                  </svg>
                  {meta.name}
                </TactileButton>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Systemd Services */}
      <section className="adm-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="adm-panel-header" style={{ marginBottom: 0, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h2 className="adm-panel-title">Systemd Services</h2>
            <span className="adm-badge adm-badge-emerald">
              {activeSystemdCount}/{telemetry.systemd.length} active
            </span>
          </div>
          <TactileSegmented
            options={[
              { value: "all", label: "All" },
              { value: "ai", label: "AI" },
              { value: "studio", label: "Studio" },
              { value: "tunnel", label: "Tunnels" },
              { value: "infra", label: "Infra" },
            ]}
            value={serviceFilter}
            onChange={(v) => setServiceFilter(v)}
            size="sm"
          />
        </div>

        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Service</th>
                <th>Unit</th>
                <th>Description</th>
                <th>State</th>
                <th style={{ textAlign: "right" }}>Controls</th>
              </tr>
            </thead>
            <tbody>
              {filteredSystemd.map((svc) => {
                const isActive = svc.activeState === "active";
                return (
                  <tr key={svc.unit}>
                    <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{svc.label}</td>
                    <td className="adm-mono adm-muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                      {svc.unit}
                    </td>
                    <td className="adm-muted" style={{ fontSize: 12.5 }}>
                      {svc.description}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <StatusBadge ok={isActive} label={svc.activeState} pulsing />
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {svc.controllable ? (
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                          <TactileSwitch
                            checked={isActive}
                            onChange={(next) =>
                              dispatch(
                                `svc:${svc.unit}`,
                                { action: "systemd_action", target: svc.unit, op: next ? "start" : "stop" },
                                `${next ? "Starting" : "Stopping"} ${svc.unit}`,
                              )
                            }
                            label={isActive ? "Running" : "Stopped"}
                            accent="emerald"
                            size="sm"
                          />
                          <TactileButton
                            variant="ghost"
                            onClick={() =>
                              dispatch(
                                `svc:restart:${svc.unit}`,
                                { action: "systemd_action", target: svc.unit, op: "restart" },
                                `Restarting ${svc.unit}`,
                              )
                            }
                          >
                            Restart
                          </TactileButton>
                        </div>
                      ) : (
                        <span className="adm-mono adm-subtle" style={{ fontSize: 11 }}>
                          read-only
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Docker Containers */}
      <section className="adm-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="adm-panel-header" style={{ marginBottom: 0, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h2 className="adm-panel-title">Docker Containers</h2>
            <span className="adm-badge adm-badge-emerald">
              {runningDockerCount}/{telemetry.docker.length} running
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <input
              type="text"
              value={dockerQuery}
              onChange={(e) => setDockerQuery(e.target.value)}
              placeholder="Filter containers..."
              className="adm-input adm-mono"
              style={{ fontSize: 12, width: 190 }}
            />
            <TactileSegmented
              options={[
                { value: "all", label: "All" },
                { value: "running", label: "Running" },
                { value: "exited", label: "Stopped" },
              ]}
              value={dockerFilter}
              onChange={(v) => setDockerFilter(v)}
              size="sm"
            />
          </div>
        </div>

        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Container</th>
                <th>Image</th>
                <th>Uptime / Status</th>
                <th>State</th>
                <th style={{ textAlign: "right" }}>Controls</th>
              </tr>
            </thead>
            <tbody>
              {filteredDocker.length === 0 ? (
                <tr>
                  <td colSpan={5} className="adm-mono adm-muted">
                    No containers match current filter.
                  </td>
                </tr>
              ) : (
                filteredDocker.map((c) => {
                  const running = c.state === "running";
                  return (
                    <tr key={c.id || c.name}>
                      <td className="adm-mono" style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                        {c.name}
                      </td>
                      <td
                        className="adm-mono adm-muted"
                        style={{
                          fontSize: 12,
                          maxWidth: 260,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={c.image}
                      >
                        {c.image}
                      </td>
                      <td className="adm-mono adm-muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                        {c.status}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <StatusBadge ok={running} label={c.state} pulsing />
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <TactileSwitch
                            checked={running}
                            onChange={(next) =>
                              dispatch(
                                `docker:${c.name}`,
                                { action: "docker_action", target: c.name, op: next ? "start" : "stop" },
                                `${next ? "Starting" : "Stopping"} ${c.name}`,
                              )
                            }
                            accent="violet"
                            size="sm"
                          />
                          <TactileButton
                            variant="ghost"
                            onClick={() =>
                              dispatch(
                                `docker:logs:${c.name}`,
                                { action: "docker_action", target: c.name, op: "logs" },
                                `Fetching logs for ${c.name}`,
                              )
                            }
                          >
                            Logs
                          </TactileButton>
                          <TactileButton
                            variant="ghost"
                            onClick={() =>
                              dispatch(
                                `docker:restart:${c.name}`,
                                { action: "docker_action", target: c.name, op: "restart" },
                                `Restarting ${c.name}`,
                              )
                            }
                          >
                            Restart
                          </TactileButton>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Command Composer & Live Execution Terminal */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
        <AgentPromptComposer
          placeholder='Dispatch command to zebi-sg-01 (e.g. "restart worker", "logs worker", "docker logs n8n", "pulse", "df", "free")'
          modelLabel="zebi-sg-01"
          branchLabel="pm2 + docker"
          workspaceLabel="aarch64"
          modeLabel={pendingCommands.length > 0 ? "Executing" : "Ready"}
          contextPercent={telemetry.memPct}
          isThinking={pendingCommands.length > 0 || busyKey !== null}
          onSubmit={handleCommandSubmit}
          quickPrompts={["restart worker", "logs worker", "restart ollama", "pulse", "df", "free"]}
        />

        <section className="adm-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="adm-panel-header" style={{ marginBottom: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "var(--adm-sky)", display: "inline-flex" }}>
                <MorphIcon icon={Terminal} size={15} />
              </span>
              <h2 className="adm-panel-title">Command Output Log</h2>
            </div>
            <span className="adm-badge adm-badge-neutral">
              {telemetry.commandHistory.length} recent
            </span>
          </div>

          <div
            className="adm-mono"
            style={{
              maxHeight: 290,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 8,
              fontSize: 11.5,
            }}
          >
            {telemetry.commandHistory.length === 0 ? (
              <div className="adm-muted">No commands executed yet.</div>
            ) : (
              telemetry.commandHistory.slice(0, 10).map((rec) => (
                <div
                  key={rec.id}
                  className="adm-card-tight"
                  style={{
                    background: "var(--adm-rail)",
                    borderColor: rec.ok
                      ? "rgba(16, 185, 129, 0.24)"
                      : "rgba(244, 63, 94, 0.3)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      marginBottom: 6,
                    }}
                  >
                    <span className={`adm-badge ${rec.ok ? "adm-badge-emerald" : "adm-badge-rose"}`}>
                      {rec.kind}:{rec.action} → {rec.target} (exit {rec.exitCode})
                    </span>
                    <span className="adm-subtle" style={{ fontSize: 11 }}>
                      {formatAge(rec.finishedAt)}
                    </span>
                  </div>
                  <pre
                    style={{
                      margin: 0,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      color: "var(--adm-text-2)",
                      fontSize: 11,
                      lineHeight: 1.45,
                    }}
                  >
                    {rec.output}
                  </pre>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
