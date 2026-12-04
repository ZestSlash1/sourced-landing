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

const CARD_STYLE: React.CSSProperties = {
  background: "linear-gradient(180deg, rgba(22, 24, 36, 0.78) 0%, rgba(12, 14, 22, 0.94) 100%)",
  border: "1px solid rgba(255, 255, 255, 0.08)",
  borderRadius: "var(--r-lg, 16px)",
  padding: 18,
  boxShadow: "0 12px 32px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.05)",
};

const PILL_BADGE = (ok: boolean, label: string): React.ReactNode => (
  <span
    className="mono"
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
      fontSize: 10.5,
      fontWeight: 600,
      letterSpacing: "0.06em",
      textTransform: "uppercase",
      padding: "3px 9px",
      borderRadius: 999,
      background: ok ? "rgba(16, 185, 129, 0.12)" : "rgba(239, 68, 68, 0.12)",
      border: ok ? "1px solid rgba(16, 185, 129, 0.32)" : "1px solid rgba(239, 68, 68, 0.32)",
      color: ok ? "#34D399" : "#F87171",
      whiteSpace: "nowrap",
    }}
  >
    <span
      style={{
        width: 6,
        height: 6,
        borderRadius: "50%",
        background: ok ? "#10B981" : "#EF4444",
        boxShadow: ok ? "0 0 8px #10B981" : "0 0 8px #EF4444",
      }}
    />
    {label}
  </span>
);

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
      { label: `RAM Used (${usedGb}G)`, value: Math.max(1, Math.round(telemetry.memPct)), color: "#A78BFA" },
      { label: `RAM Free (${availGb}G)`, value: Math.max(1, Math.round(100 - telemetry.memPct)), color: "#38BDF8" },
      { label: `Disk Used (${telemetry.diskPct}%)`, value: Math.max(1, telemetry.diskPct), color: "#A3E635" },
      { label: `Docker (${runningDockerCount}/${telemetry.docker.length || 1})`, value: Math.max(1, runningDockerCount * 4), color: "#10B981" },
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
      {/* Top Hero Header & Studio Pulse Controls */}
      <div
        style={{
          ...CARD_STYLE,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
          background:
            "radial-gradient(circle at top left, rgba(124, 58, 237, 0.14), transparent 55%), linear-gradient(180deg, rgba(22, 24, 36, 0.85) 0%, rgba(10, 12, 19, 0.96) 100%)",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ color: "#A78BFA", display: "inline-flex" }}><MorphIcon icon={Server} size={18} /></span>
            <h1 className="display" style={{ fontSize: 21, fontWeight: 700, margin: 0, letterSpacing: "-0.02em" }}>
              Oracle Command Center
            </h1>
            {PILL_BADGE(online, online ? `${telemetry.host} ONLINE` : `${telemetry.host} OFFLINE`)}
            <span className="mono" style={{ fontSize: 11, color: "var(--ink-soft)" }}>
              {telemetry.arch} · up {formatUptime(telemetry.uptimeSec)} · sync {formatAge(telemetry.collectedAt)}
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-soft)" }}>
            Live telemetry, Studio Pulse toggles, AI engines, systemd units, and Docker containers on{" "}
            <code className="mono" style={{ color: "#C4B5FD" }}>138.2.69.201</code>.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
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
          className="mono"
          style={{
            padding: "10px 14px",
            borderRadius: 12,
            fontSize: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            background: errorMsg
              ? "rgba(239, 68, 68, 0.12)"
              : pendingCommands.length > 0
                ? "rgba(139, 92, 246, 0.12)"
                : "rgba(16, 185, 129, 0.12)",
            border: errorMsg
              ? "1px solid rgba(239, 68, 68, 0.35)"
              : pendingCommands.length > 0
                ? "1px solid rgba(139, 92, 246, 0.35)"
                : "1px solid rgba(16, 185, 129, 0.35)",
            color: errorMsg ? "#FCA5A5" : pendingCommands.length > 0 ? "#DDD6FE" : "#6EE7B7",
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
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14 }}>
        <div style={CARD_STYLE}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <span className="mono" style={{ fontSize: 11, color: "var(--ink-soft)", textTransform: "uppercase" }}>CPU & Load</span>
            <span style={{ color: "#A78BFA", display: "inline-flex" }}><MorphIcon icon={Cpu} size={15} /></span>
          </div>
          <div className="display tabular-nums" style={{ fontSize: 26, fontWeight: 700 }}>{telemetry.cpuPct}%</div>
          <div className="mono tabular-nums" style={{ fontSize: 11.5, color: "var(--ink-soft)", marginTop: 4 }}>
            Load {telemetry.loadAvg.join(" / ")} · {telemetry.cpuCount} vCPUs
          </div>
        </div>

        <div style={CARD_STYLE}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <span className="mono" style={{ fontSize: 11, color: "var(--ink-soft)", textTransform: "uppercase" }}>Memory</span>
            <span style={{ color: "#38BDF8", display: "inline-flex" }}><MorphIcon icon={Activity} size={15} /></span>
          </div>
          <div className="display tabular-nums" style={{ fontSize: 26, fontWeight: 700 }}>{telemetry.memPct}%</div>
          <div className="mono tabular-nums" style={{ fontSize: 11.5, color: "var(--ink-soft)", marginTop: 4 }}>
            {formatBytes(telemetry.memUsedBytes)} / {formatBytes(telemetry.memTotalBytes)}
          </div>
        </div>

        <div style={CARD_STYLE}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <span className="mono" style={{ fontSize: 11, color: "var(--ink-soft)", textTransform: "uppercase" }}>Root Disk</span>
            <span style={{ color: "#A3E635", display: "inline-flex" }}><MorphIcon icon={HardDrive} size={15} /></span>
          </div>
          <div className="display tabular-nums" style={{ fontSize: 26, fontWeight: 700 }}>{telemetry.diskPct}%</div>
          <div className="mono tabular-nums" style={{ fontSize: 11.5, color: "var(--ink-soft)", marginTop: 4 }}>
            {formatBytes(telemetry.diskUsedBytes)} / {formatBytes(telemetry.diskTotalBytes)}
          </div>
        </div>

        <div style={CARD_STYLE}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <span className="mono" style={{ fontSize: 11, color: "var(--ink-soft)", textTransform: "uppercase" }}>Services & Docker</span>
            <span style={{ color: "#34D399", display: "inline-flex" }}><MorphIcon icon={Box} size={15} /></span>
          </div>
          <div className="display tabular-nums" style={{ fontSize: 26, fontWeight: 700 }}>
            {runningDockerCount} <span style={{ fontSize: 14, color: "var(--ink-soft)", fontWeight: 500 }}>containers</span>
          </div>
          <div className="mono tabular-nums" style={{ fontSize: 11.5, color: "var(--ink-soft)", marginTop: 4 }}>
            {activeSystemdCount}/{telemetry.systemd.length} systemd active · {telemetry.pm2.length} PM2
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
        />
      </div>

      {/* AI Engines, PM2 Worker & Quick Crew Triggers */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
        {/* AI Engines */}
        <div style={{ ...CARD_STYLE, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "#A78BFA", display: "inline-flex" }}><MorphIcon icon={Bot} size={16} /></span>
              <h2 className="display" style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>AI Inference Engines</h2>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {PILL_BADGE(telemetry.ollama.up, "Ollama")}
              {PILL_BADGE(telemetry.omniroute.up, `OmniRoute (${telemetry.omniroute.modelCount})`)}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {telemetry.ollama.models.length === 0 ? (
              <div className="mono" style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                No Ollama models reported yet.
              </div>
            ) : (
              telemetry.ollama.models.map((m) => (
                <div
                  key={m.name}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: 10,
                    background: "rgba(255, 255, 255, 0.03)",
                    border: "1px solid rgba(255, 255, 255, 0.06)",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <span className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
                      {m.name} {m.loaded ? "⚡" : ""}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: "var(--ink-soft)" }}>
                      {formatBytes(m.sizeBytes)} · {m.loaded ? "Loaded in RAM" : "Idle on disk"}
                    </span>
                  </div>
                  {m.loaded && (
                    <TactileButton
                      variant="ghost"
                      onClick={() =>
                        dispatch(`unload:${m.name}`, { action: "ollama_action", target: m.name, op: "unload" }, `Unloading ${m.name}`)
                      }
                    >
                      Unload
                    </TactileButton>
                  )}
                </div>
              ))
            )}
          </div>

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
              className="mono"
              style={{
                flex: 1,
                background: "rgba(8, 9, 14, 0.75)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                borderRadius: 10,
                padding: "7px 10px",
                color: "var(--ink)",
                fontSize: 12,
              }}
            />
            <TactileButton type="submit" variant="ghost" disabled={busyKey === "ollama:pull"}>
              Pull
            </TactileButton>
          </form>
        </div>

        {/* PM2 Worker & Crew Quick Dispatch */}
        <div style={{ ...CARD_STYLE, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "#A3E635", display: "inline-flex" }}><MorphIcon icon={Zap} size={16} /></span>
              <h2 className="display" style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>PM2 Worker & Crew</h2>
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

          {telemetry.pm2.map((p) => (
            <div
              key={p.name}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "10px 12px",
                borderRadius: 10,
                background: "rgba(255, 255, 255, 0.03)",
                border: "1px solid rgba(255, 255, 255, 0.06)",
              }}
            >
              <div>
                <div className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>{p.name}</div>
                <div className="mono tabular-nums" style={{ fontSize: 11, color: "var(--ink-soft)" }}>
                  PID {p.pid} · {formatBytes(p.memoryBytes)} · {p.cpu}% CPU · {p.restarts} restarts
                </div>
              </div>
              {PILL_BADGE(p.status === "online", p.status)}
            </div>
          ))}

          <div>
            <div className="mono" style={{ fontSize: 11, color: "var(--ink-soft)", marginBottom: 8, textTransform: "uppercase" }}>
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
                  ▶ {meta.name}
                </TactileButton>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Systemd Services */}
      <div style={{ ...CARD_STYLE, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <h2 className="display" style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>
            Systemd Services ({activeSystemdCount}/{telemetry.systemd.length} active)
          </h2>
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

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
          {filteredSystemd.map((svc) => {
            const isActive = svc.activeState === "active";
            return (
              <div
                key={svc.unit}
                style={{
                  padding: "12px 14px",
                  borderRadius: 12,
                  background: "rgba(255, 255, 255, 0.025)",
                  border: "1px solid rgba(255, 255, 255, 0.07)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>{svc.label}</div>
                    <div className="mono" style={{ fontSize: 11, color: "var(--ink-soft)" }}>{svc.unit}</div>
                  </div>
                  {PILL_BADGE(isActive, svc.activeState)}
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>{svc.description}</div>
                {svc.controllable && (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "auto" }}>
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
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Docker Containers */}
      <div style={{ ...CARD_STYLE, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <h2 className="display" style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>
            Docker Containers ({runningDockerCount}/{telemetry.docker.length} running)
          </h2>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <input
              type="text"
              value={dockerQuery}
              onChange={(e) => setDockerQuery(e.target.value)}
              placeholder="Filter containers..."
              className="mono"
              style={{
                background: "rgba(8, 9, 14, 0.75)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                borderRadius: 10,
                padding: "6px 10px",
                color: "var(--ink)",
                fontSize: 12,
                width: 190,
              }}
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

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(310px, 1fr))", gap: 10 }}>
          {filteredDocker.map((c) => {
            const running = c.state === "running";
            return (
              <div
                key={c.id || c.name}
                style={{
                  padding: "11px 13px",
                  borderRadius: 12,
                  background: "rgba(255, 255, 255, 0.025)",
                  border: "1px solid rgba(255, 255, 255, 0.07)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span className="mono" style={{ fontSize: 12.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>
                    {c.name}
                  </span>
                  {PILL_BADGE(running, c.state)}
                </div>
                <div className="mono" style={{ fontSize: 11, color: "var(--ink-soft)", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {c.image}
                </div>
                <div className="mono" style={{ fontSize: 11, color: "var(--ink-soft)" }}>
                  {c.status}
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: "auto" }}>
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
                  <div style={{ display: "flex", gap: 6 }}>
                    <TactileButton
                      variant="ghost"
                      onClick={() =>
                        dispatch(`docker:logs:${c.name}`, { action: "docker_action", target: c.name, op: "logs" }, `Fetching logs for ${c.name}`)
                      }
                    >
                      Logs
                    </TactileButton>
                    <TactileButton
                      variant="ghost"
                      onClick={() =>
                        dispatch(`docker:restart:${c.name}`, { action: "docker_action", target: c.name, op: "restart" }, `Restarting ${c.name}`)
                      }
                    >
                      Restart
                    </TactileButton>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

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

        <div style={{ ...CARD_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "#38BDF8", display: "inline-flex" }}><MorphIcon icon={Terminal} size={15} /></span>
              <h2 className="display" style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>
                Command Output Log
              </h2>
            </div>
            <span className="mono" style={{ fontSize: 11, color: "var(--ink-soft)" }}>
              {telemetry.commandHistory.length} recent
            </span>
          </div>

          <div
            className="mono"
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
              <div style={{ color: "var(--ink-soft)" }}>No commands executed yet.</div>
            ) : (
              telemetry.commandHistory.slice(0, 10).map((rec) => (
                <div
                  key={rec.id}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 10,
                    background: "rgba(8, 9, 14, 0.72)",
                    border: rec.ok
                      ? "1px solid rgba(16, 185, 129, 0.22)"
                      : "1px solid rgba(239, 68, 68, 0.28)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <span style={{ color: rec.ok ? "#34D399" : "#F87171", fontWeight: 600 }}>
                      {rec.kind}:{rec.action} → {rec.target} (exit {rec.exitCode})
                    </span>
                    <span style={{ color: "var(--ink-soft)" }}>{formatAge(rec.finishedAt)}</span>
                  </div>
                  <pre
                    style={{
                      margin: 0,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      color: "#D1D5DB",
                      fontSize: 11,
                    }}
                  >
                    {rec.output}
                  </pre>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
