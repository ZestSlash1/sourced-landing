"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MorphIcon } from "morphicons/react";
import { Activity, Brain, CalendarClock, ListChecks, Megaphone, Pause, Play, RefreshCw, SlidersHorizontal, Users } from "lucide";
import type { OutreachOverview, QueueRowView } from "@/lib/outreach/overview";
import {
  CHANNEL_LABELS,
  HOOK_STYLES,
  HOOK_STYLE_LABELS,
  OUTREACH_CHANNELS,
  type OutreachAgentId,
  type OutreachChannel,
  type OutreachConfig,
} from "@/lib/outreach/types";
import s from "./outreach-console.module.css";

type QueueFilter = "upcoming" | "published" | "problems" | "cancelled" | "all";
type Toast = { kind: "ok" | "warn" | "err"; text: string } | null;

const POLL_MS = 20_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_ROWS = 100;

const AGENT_COPY: Record<OutreachAgentId, { name: string; blurb: string; trigger?: string }> = {
  outreach_strategist: {
    name: "Strategist",
    blurb: "Plans the 7-day drip for new drops and the weekly digest. Every 15 min.",
    trigger: "trigger_strategist",
  },
  outreach_pulse: {
    name: "Pulse",
    blurb: "Turns the last 48h of complaints into daily pain-pulse posts. Daily.",
    trigger: "trigger_pulse",
  },
  outreach_dispatcher: {
    name: "Dispatcher",
    blurb: "The only publisher: quiet hours, daily caps, retries. Every tick.",
  },
  outreach_analyst: {
    name: "Analyst",
    blurb: "Learns hook weights and best hours from UTM traffic. Daily.",
    trigger: "trigger_analyst",
  },
};

function fmtWhen(iso: string | null): string {
  if (!iso) return "-";
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)}Z`;
}

function fmtAgo(iso: string | null, nowMs: number): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "unknown";
  const sec = Math.max(0, Math.floor((nowMs - t) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86_400)}d ago`;
}

function fmtIn(iso: string | null, nowMs: number): string {
  if (!iso) return "every tick";
  const sec = Math.floor((Date.parse(iso) - nowMs) / 1000);
  if (!Number.isFinite(sec)) return "-";
  if (sec <= 0) return "due now";
  if (sec < 3600) return `in ${Math.ceil(sec / 60)}m`;
  return `in ${Math.floor(sec / 3600)}h`;
}

interface Draft {
  quietStart: string;
  quietEnd: string;
  caps: Record<OutreachChannel, string>;
  pulse: string;
  digestDay: string;
  enabled: OutreachChannel[];
}

function toDraft(config: OutreachConfig): Draft {
  const caps = {} as Record<OutreachChannel, string>;
  for (const c of OUTREACH_CHANNELS) caps[c] = String(config.dailyCapsByChannel[c]);
  return {
    quietStart: String(config.quietHoursUtc.start),
    quietEnd: String(config.quietHoursUtc.end),
    caps,
    pulse: String(config.pulsePostsPerDay),
    digestDay: String(config.digestWeekdayUtc),
    enabled: [...config.enabledChannels],
  };
}

function num(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function matchesFilter(row: QueueRowView, filter: QueueFilter): boolean {
  switch (filter) {
    case "upcoming":
      return row.status === "queued" || row.status === "publishing";
    case "published":
      return row.status === "published";
    case "problems":
      return row.status === "failed" || row.status === "skipped";
    case "cancelled":
      return row.status === "cancelled";
    default:
      return true;
  }
}

export default function OutreachConsole({ initial }: { initial: OutreachOverview }) {
  const [data, setData] = useState<OutreachOverview>(initial);
  const [nowMs, setNowMs] = useState(() => Date.parse(initial.generatedAt));
  const [toast, setToast] = useState<Toast>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<QueueFilter>("upcoming");
  const [channelFilter, setChannelFilter] = useState<OutreachChannel | "all">("all");
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial.config));
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const apply = useCallback((next: OutreachOverview) => {
    setData(next);
    setNowMs(Date.parse(next.generatedAt));
    if (!dirtyRef.current) setDraft(toDraft(next.config));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/outreach", { cache: "no-store" });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`);
      apply((await res.json()) as OutreachOverview);
    } catch (err) {
      setToast({ kind: "err", text: `Refresh failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  }, [apply]);

  useEffect(() => {
    const poll = setInterval(() => {
      if (!document.hidden) void refresh();
    }, POLL_MS);
    const clock = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [refresh]);

  const act = useCallback(
    async (key: string, body: Record<string, unknown>, okText: string) => {
      setBusy(key);
      setToast(null);
      try {
        const res = await fetch("/api/admin/outreach", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string; notice?: string; overview?: OutreachOverview };
        if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
        if (json.overview) apply(json.overview);
        setToast(json.notice ? { kind: "warn", text: json.notice } : { kind: "ok", text: okText });
        return true;
      } catch (err) {
        setToast({ kind: "err", text: err instanceof Error ? err.message : String(err) });
        return false;
      } finally {
        setBusy(null);
      }
    },
    [apply],
  );

  const paused = data.config.paused;

  const rows = useMemo(() => {
    const list = data.queue.filter((r) => matchesFilter(r, filter) && (channelFilter === "all" || r.channel === channelFilter));
    const asc = filter === "upcoming";
    return [...list]
      .sort((a, b) => (asc ? a.scheduledAt.localeCompare(b.scheduledAt) : b.scheduledAt.localeCompare(a.scheduledAt)))
      .slice(0, MAX_ROWS);
  }, [data.queue, filter, channelFilter]);

  const lanes = useMemo(() => {
    const base = new Date(nowMs);
    const dayStart = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate());
    const days = Array.from({ length: 7 }, (_, i) => new Date(dayStart + i * 86_400_000));
    const open = data.queue.filter((r) => r.status === "queued" || r.status === "publishing");
    return {
      days,
      cells: OUTREACH_CHANNELS.map((channel) => ({
        channel,
        perDay: days.map((d) => {
          const start = d.getTime();
          return open.filter((r) => r.channel === channel && Date.parse(r.scheduledAt) >= start && Date.parse(r.scheduledAt) < start + 86_400_000);
        }),
      })),
    };
  }, [data.queue, nowMs]);

  const quiet = data.config.quietHoursUtc;
  const isQuietHour = (h: number) =>
    quiet.start === quiet.end ? false : quiet.start < quiet.end ? h >= quiet.start && h < quiet.end : h >= quiet.start || h < quiet.end;

  const saveConfig = async () => {
    const caps: Partial<Record<OutreachChannel, number>> = {};
    for (const c of OUTREACH_CHANNELS) {
      const n = num(draft.caps[c]);
      if (n === null) return setToast({ kind: "err", text: `Daily cap for ${CHANNEL_LABELS[c]} must be a number` });
      caps[c] = n;
    }
    const start = num(draft.quietStart);
    const end = num(draft.quietEnd);
    const pulse = num(draft.pulse);
    const day = num(draft.digestDay);
    if (start === null || end === null || pulse === null || day === null) {
      return setToast({ kind: "err", text: "Quiet hours, pulse posts and digest day must be numbers" });
    }
    const ok = await act(
      "save_config",
      {
        action: "update_config",
        patch: {
          quietHoursUtc: { start, end },
          dailyCapsByChannel: caps,
          pulsePostsPerDay: pulse,
          digestWeekdayUtc: day,
          enabledChannels: draft.enabled,
        },
      },
      "Settings saved. The worker applies them on its next tick.",
    );
    if (ok) {
      setDirty(false);
      dirtyRef.current = false;
    }
  };

  const edit = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
  };

  return (
    <div className={s.root}>
      <header className={s.header}>
        <div>
          <span className={s.eyebrow}>
            <MorphIcon icon={Megaphone} size={13} /> OUTREACH WIRE DESK
          </span>
          <h1 className={s.title}>Autonomous Outreach Team</h1>
          <p className={s.subtitle}>
            Strategist, Pulse, Dispatcher and Analyst plan, send and learn from every post. Nothing goes out unless a channel has its credentials, and the pause switch stops everything.
          </p>
          <div className={s.pillRow}>
            <span className={`${s.pill} ${data.worker.online ? s.pillOn : s.pillBad}`}>
              <span className={s.dot} />
              Worker {data.worker.online ? "ONLINE" : "OFFLINE"}
              {data.worker.host ? ` · ${data.worker.host}` : ""} · {fmtAgo(data.worker.heartbeatAt, nowMs)}
            </span>
            <span className={s.pill}>{data.counts.queued} queued</span>
            <span className={`${s.pill} ${s.pillOn}`}>{data.counts.published24h} published 24h</span>
            <span className={`${s.pill} ${data.counts.failed24h > 0 ? s.pillBad : ""}`}>{data.counts.failed24h} failed 24h</span>
            <span className={`${s.pill} ${data.counts.skipped24h > 0 ? s.pillWarn : ""}`}>{data.counts.skipped24h} skipped 24h</span>
          </div>
        </div>

        <div className={s.tally}>
          <div className={`${s.lamp} ${paused ? s.lampOff : s.lampOn}`} role="status" aria-label={paused ? "Outreach paused" : "Outreach on air"}>
            {paused ? "OFF AIR" : "ON AIR"}
          </div>
          <div className={s.tallyActions}>
            <button
              type="button"
              className={`${s.btn} ${paused ? s.btnPrimary : s.btnEmergency}`}
              disabled={busy !== null}
              onClick={() =>
                act(
                  "pause",
                  { action: "toggle_pause", paused: !paused },
                  paused ? "Outreach resumed." : "Outreach paused. Nothing will be planned or published.",
                )
              }
            >
              <MorphIcon icon={paused ? Play : Pause} size={13} />
              {paused ? "Resume outreach" : "Emergency pause"}
            </button>
            <button type="button" className={s.btn} disabled={busy !== null} onClick={() => void refresh()}>
              <MorphIcon icon={RefreshCw} size={13} /> Refresh
            </button>
          </div>
        </div>
      </header>

      {toast && <div className={`${s.toast} ${toast.kind === "ok" ? s.toastOk : toast.kind === "warn" ? s.toastWarn : s.toastErr}`}>{toast.text}</div>}

      <section className={s.credRow} aria-label="Channel credentials">
        {OUTREACH_CHANNELS.map((channel) => {
          const cred = data.credentials[channel];
          const enabled = data.config.enabledChannels.includes(channel);
          return (
            <div className={s.cred} key={channel}>
              <span className={s.credName}>{CHANNEL_LABELS[channel]}</span>
              <span className={`${s.chip} ${cred.configured ? s.chipOk : s.chipMissing}`}>
                <span className={s.dot} />
                {cred.configured ? "Configured" : "Missing Env"}
              </span>
              <span className={s.credMeta}>
                {cred.configured ? (enabled ? "Live: posts go out" : "Configured, channel switched off") : `Posts are skipped until set: ${cred.missing.join(", ")}`}
              </span>
            </div>
          );
        })}
      </section>

      <div className={s.grid}>
        <div className={s.col}>
          <section className={s.panel}>
            <div className={s.panelHead}>
              <span className={s.panelTitle}>
                <MorphIcon icon={CalendarClock} size={13} /> Next 7 days (UTC)
              </span>
            </div>
            <div className={s.panelBody}>
              <div className={s.lanes}>
                <span />
                {lanes.days.map((d, i) => (
                  <span key={d.toISOString()} className={`${s.laneHead} ${i === 0 ? s.laneHeadToday : ""}`}>
                    {WEEKDAY_SHORT[d.getUTCDay()]} {String(d.getUTCDate()).padStart(2, "0")}
                  </span>
                ))}
                {lanes.cells.map((lane) => (
                  <LaneRow key={lane.channel} channel={lane.channel} perDay={lane.perDay} />
                ))}
              </div>
            </div>
          </section>

          <section className={s.panel}>
            <div className={s.panelHead}>
              <span className={s.panelTitle}>
                <MorphIcon icon={ListChecks} size={13} /> Queue ledger
              </span>
              <div className={s.filters}>
                <div className={s.seg} role="group" aria-label="Status filter">
                  {(["upcoming", "published", "problems", "cancelled", "all"] as QueueFilter[]).map((f) => (
                    <button key={f} type="button" className={`${s.segBtn} ${filter === f ? s.segBtnActive : ""}`} onClick={() => setFilter(f)}>
                      {f}
                    </button>
                  ))}
                </div>
                <select className={s.select} value={channelFilter} onChange={(e) => setChannelFilter(e.target.value as OutreachChannel | "all")} aria-label="Channel filter">
                  <option value="all">All channels</option>
                  {OUTREACH_CHANNELS.map((c) => (
                    <option key={c} value={c}>
                      {CHANNEL_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {rows.length === 0 ? (
              <div className={s.empty}>Nothing here. The Strategist plans new drops every 15 minutes.</div>
            ) : (
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th>When (UTC)</th>
                      <th>Channel</th>
                      <th>Post</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td className={s.when}>{fmtWhen(row.status === "published" ? row.publishedAt : row.scheduledAt)}</td>
                        <td>
                          <div className={s.what}>
                            <span className={s.whatLabel}>{CHANNEL_LABELS[row.channel]}</span>
                            <span className={s.whatPreview}>{HOOK_STYLE_LABELS[row.hookStyle]} · {row.format}</span>
                          </div>
                        </td>
                        <td>
                          <div className={s.what}>
                            {row.label && <span className={s.whatLabel}>{row.label}</span>}
                            <span className={s.whatPreview}>{row.preview || "(no preview)"}</span>
                            {row.lastError && <span className={s.whatError}>{row.lastError}</span>}
                            {row.externalUrl && (
                              <a className={s.link} href={row.externalUrl} target="_blank" rel="noreferrer noopener">
                                View live post
                              </a>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className={`${s.badge} ${s[`badge_${row.status}` as keyof typeof s]}`}>{row.status}</span>
                          {row.urgent && <div className={s.credMeta}>urgent</div>}
                          {row.attempts > 0 && row.status !== "published" && (
                            <div className={s.credMeta}>
                              try {row.attempts}/{row.maxAttempts}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className={s.rowActions}>
                            {row.status === "queued" && (
                              <>
                                <button type="button" className={`${s.btn} ${s.btnSm} ${s.btnPrimary}`} disabled={busy !== null} onClick={() => act(`now:${row.id}`, { action: "publish_now", id: row.id }, "Queued for immediate publishing.")}>
                                  Publish now
                                </button>
                                <button type="button" className={`${s.btn} ${s.btnSm} ${s.btnDanger}`} disabled={busy !== null} onClick={() => act(`cancel:${row.id}`, { action: "cancel_item", id: row.id }, "Post cancelled.")}>
                                  Cancel
                                </button>
                              </>
                            )}
                            {(row.status === "failed" || row.status === "skipped" || row.status === "cancelled") && (
                              <button type="button" className={`${s.btn} ${s.btnSm}`} disabled={busy !== null} onClick={() => act(`retry:${row.id}`, { action: "retry_item", id: row.id }, "Re-queued for another attempt.")}>
                                Retry
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <div className={s.col}>
          <section className={s.panel}>
            <div className={s.panelHead}>
              <span className={s.panelTitle}>
                <MorphIcon icon={Users} size={13} /> The crew
              </span>
            </div>
            <div className={s.panelBody}>
              {data.agents.map((agent) => {
                const copy = AGENT_COPY[agent.id];
                return (
                  <div className={s.agent} key={agent.id}>
                    <span className={s.agentName}>{copy.name}</span>
                    {copy.trigger ? (
                      <button
                        type="button"
                        className={`${s.btn} ${s.btnSm}`}
                        disabled={busy !== null || agent.runRequested}
                        onClick={() => act(`run:${agent.id}`, { action: copy.trigger }, `${copy.name} requested.`)}
                      >
                        {agent.runRequested ? "Requested" : "Run now"}
                      </button>
                    ) : (
                      <span />
                    )}
                    <span className={s.agentMeta}>
                      {copy.blurb} Last run {fmtAgo(agent.lastRunAt, nowMs)}
                      {agent.nextDueAt ? `, next ${fmtIn(agent.nextDueAt, nowMs)}` : ""}.
                    </span>
                    {agent.lastSummary && <span className={s.agentMeta}>{agent.lastSummary}</span>}
                    {agent.lastError && <span className={s.agentErr}>{agent.lastError}</span>}
                  </div>
                );
              })}
            </div>
          </section>

          <section className={s.panel}>
            <div className={s.panelHead}>
              <span className={s.panelTitle}>
                <MorphIcon icon={Brain} size={13} /> What the Analyst learned
              </span>
              <span className={s.credMeta}>
                {data.weights.sampleSize} posts · {data.weights.updatedAt ? fmtAgo(data.weights.updatedAt, nowMs) : "defaults"}
              </span>
            </div>
            <div className={s.panelBody}>
              {HOOK_STYLES.map((hook) => {
                const perf = data.hookPerformance.find((h) => h.hook === hook);
                const weight = data.weights.hookStyleWeights[hook];
                return (
                  <div className={s.fader} key={hook}>
                    <span className={s.faderName}>{HOOK_STYLE_LABELS[hook]}</span>
                    <div className={s.faderTrack}>
                      <div className={s.faderFill} style={{ width: `${Math.min(100, (weight / 0.55) * 100)}%` }} />
                    </div>
                    <span className={s.faderValue}>{Math.round(weight * 100)}%</span>
                    <span className={s.faderMeta}>
                      {perf ? `${perf.posts} posts · ${perf.visits} visits · ${perf.signups} signups (${data.windowDays}d)` : "no data yet"}
                    </span>
                  </div>
                );
              })}

              <div className={s.legend}>
                <span>▮ best hour</span>
                <span>▨ quiet hours</span>
              </div>
              {OUTREACH_CHANNELS.map((channel) => {
                const best = data.weights.bestHoursUtcByChannel[channel] ?? [];
                return (
                  <div className={s.hours} key={channel}>
                    <span>{CHANNEL_LABELS[channel]}</span>
                    <div className={s.hourStrip} title={`Best UTC hours: ${best.join(", ")}`}>
                      {Array.from({ length: 24 }, (_, h) => (
                        <span key={h} className={`${s.hour} ${best.includes(h) ? s.hourBest : isQuietHour(h) ? s.hourQuiet : ""}`} />
                      ))}
                    </div>
                  </div>
                );
              })}

              <table className={s.mini}>
                <thead>
                  <tr>
                    <th>Channel ({data.windowDays}d)</th>
                    <th>Posted</th>
                    <th>Failed</th>
                    <th>Skipped</th>
                    <th>Visits</th>
                  </tr>
                </thead>
                <tbody>
                  {data.channelStats.map((c) => (
                    <tr key={c.channel}>
                      <td>{CHANNEL_LABELS[c.channel]}</td>
                      <td>{c.published}</td>
                      <td>{c.failed}</td>
                      <td>{c.skipped}</td>
                      <td>{c.visits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className={s.panel}>
            <div className={s.panelHead}>
              <span className={s.panelTitle}>
                <MorphIcon icon={SlidersHorizontal} size={13} /> Controls
              </span>
              {dirty && <span className={s.credMeta}>unsaved changes</span>}
            </div>
            <div className={s.panelBody}>
              <div className={s.formGrid}>
                <label className={s.field}>
                  Quiet hours start (UTC)
                  <input className={s.input} inputMode="numeric" value={draft.quietStart} onChange={(e) => edit({ quietStart: e.target.value })} />
                </label>
                <label className={s.field}>
                  Quiet hours end (UTC)
                  <input className={s.input} inputMode="numeric" value={draft.quietEnd} onChange={(e) => edit({ quietEnd: e.target.value })} />
                </label>
                <label className={s.field}>
                  Pulse posts per day
                  <input className={s.input} inputMode="numeric" value={draft.pulse} onChange={(e) => edit({ pulse: e.target.value })} />
                </label>
                <label className={s.field}>
                  Weekly digest day
                  <select className={s.select} value={draft.digestDay} onChange={(e) => edit({ digestDay: e.target.value })}>
                    {WEEKDAYS.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className={s.field}>
                Daily caps per channel
                <div className={s.formGrid}>
                  {OUTREACH_CHANNELS.map((c) => (
                    <label className={s.field} key={c}>
                      {CHANNEL_LABELS[c]}
                      <input
                        className={s.input}
                        inputMode="numeric"
                        value={draft.caps[c]}
                        onChange={(e) => edit({ caps: { ...draft.caps, [c]: e.target.value } })}
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className={s.field}>
                Channels in rotation
                <div className={s.chanToggles}>
                  {OUTREACH_CHANNELS.map((c) => {
                    const on = draft.enabled.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={on}
                        className={`${s.chanToggle} ${on ? s.chanToggleOn : ""}`}
                        onClick={() => edit({ enabled: on ? draft.enabled.filter((x) => x !== c) : [...draft.enabled, c] })}
                      >
                        {CHANNEL_LABELS[c]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy !== null || !dirty} onClick={() => void saveConfig()}>
                Save settings
              </button>
            </div>
          </section>

          <section className={s.panel}>
            <div className={s.panelHead}>
              <span className={s.panelTitle}>
                <MorphIcon icon={Activity} size={13} /> Activity
              </span>
            </div>
            <div className={s.panelBody}>
              {data.activity.length === 0 ? (
                <div className={s.empty}>No crew activity logged yet.</div>
              ) : (
                <ul className={s.activity}>
                  {data.activity.map((a, i) => (
                    <li className={s.activityRow} key={`${a.ts}-${i}`}>
                      <span className={`${s.activityDot} ${s[`activityDot_${a.level}` as keyof typeof s] ?? ""}`} />
                      <span>
                        {a.summary}
                        <div className={s.activityMeta}>
                          {a.agentId.replace("outreach_", "")} · {fmtAgo(a.ts, nowMs)}
                        </div>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function LaneRow({ channel, perDay }: { channel: OutreachChannel; perDay: QueueRowView[][] }) {
  return (
    <>
      <span className={s.laneName}>{CHANNEL_LABELS[channel]}</span>
      {perDay.map((items, i) => (
        <span className={s.laneCell} key={i} title={items.length ? `${items.length} scheduled` : "nothing scheduled"}>
          {items.slice(0, 6).map((item) => (
            <span key={item.id} className={`${s.laneDot} ${item.urgent ? s.laneDotUrgent : ""}`} />
          ))}
          {items.length > 6 && <span className={s.laneMore}>+{items.length - 6}</span>}
        </span>
      ))}
    </>
  );
}
