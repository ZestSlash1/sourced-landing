"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { MorphIcon } from "morphicons/react";
import { Activity, ChevronRight, Play, RefreshCw, Square, X } from "lucide";
import { POLLER_LIST } from "@/lib/ingest/poller-ids";

const PipelineFlow = dynamic(() => import("./pipeline-flow"), { ssr: false });

type StepState = "idle" | "running" | "done" | "error";

export interface Step {
  state: StepState;
  detail?: string;
  inserted?: number;
}

/** Client view of a pipeline_jobs row (see lib/ingest/pipeline-jobs-repository.ts). */
interface DraftJob {
  id: string;
  status: "queued" | "running" | "done" | "error";
  result: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
}

export interface CrewStatus {
  workerOnline: boolean;
  activeAgent: string | null;
}

export interface PipelineContextValue {
  steps: Record<string, Step>;
  busy: boolean;
  activeJobId: string | null;
  crewStatus: CrewStatus | null;
  isRunning: boolean;
  hasError: boolean;
  pollAll: Step | undefined;
  draft: Step | undefined;
  runPoll: (id: string) => Promise<boolean>;
  runPollAll: () => Promise<void>;
  runDraft: () => Promise<boolean>;
  runFullPipeline: () => Promise<void>;
  cancelActiveJob: () => Promise<void>;
  guard: (fn: () => Promise<unknown>) => Promise<void>;
}

const POLL_ALL = "poll-all";
const DRAFT = "draft";
const JOB_POLL_MS = 5_000;
// A queued job the worker hasn't claimed within this long most likely means
// the worker isn't running on falcon.
const WORKER_HINT_AFTER_MS = 45_000;

const RUN_URL = "/api/admin/pipeline/run";

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof json.error === "string" ? json.error : `HTTP ${res.status}`);
  return json;
}

async function callStage(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return readJson(
    await fetch(RUN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function fetchJob(job: string): Promise<DraftJob | null> {
  const json = await readJson(await fetch(`${RUN_URL}?job=${encodeURIComponent(job)}`, { cache: "no-store" }));
  return (json.job as DraftJob | null) ?? null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function elapsed(since: string): string {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(since)) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

function describeActiveJob(job: DraftJob): string {
  if (job.status === "running") return `running on falcon… ${elapsed(job.startedAt ?? job.createdAt)}`;
  return Date.now() - Date.parse(job.createdAt) > WORKER_HINT_AFTER_MS
    ? `queued ${elapsed(job.createdAt)} — is \`npm run worker\` running on falcon?`
    : "queued — waiting for the falcon worker";
}

function summarizePoll(r: Record<string, unknown>): string {
  return `${r.inserted} new · ${r.fetched} fetched`;
}

function summarizeDraft(r: Record<string, unknown>): string {
  const errors = Array.isArray(r.errors) ? r.errors.length : 0;
  return `${r.drafted} drafted · ${r.clustersPassingBar} clusters passed${errors ? ` · ${errors} errors` : ""}`;
}

const PipelineContext = createContext<PipelineContextValue | null>(null);

function usePipelineController(): PipelineContextValue {
  const [steps, setSteps] = useState<Record<string, Step>>({});
  const [busy, setBusy] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [crewStatus, setCrewStatus] = useState<CrewStatus | null>(null);
  const unmounted = useRef(false);
  const busyRef = useRef(false);

  const set = useCallback((key: string, step: Step) => {
    setSteps((prev) => ({ ...prev, [key]: step }));
  }, []);

  /** Polls a queued/running draft job until it settles. Resolves true on success. */
  const followJob = useCallback(
    async (initial: DraftJob): Promise<boolean> => {
      let job: DraftJob | null = initial;
      let failedPolls = 0;
      try {
        while (job && (job.status === "queued" || job.status === "running")) {
          setActiveJobId(job.id);
          set(DRAFT, { state: "running", detail: describeActiveJob(job) });
          await sleep(JOB_POLL_MS);
          if (unmounted.current) return false;
          try {
            job = await fetchJob(job.id);
            failedPolls = 0;
          } catch (err) {
            // A flaky poll shouldn't abandon a job that's still running on falcon.
            if (++failedPolls >= 3) {
              set(DRAFT, { state: "error", detail: `lost track of job: ${err instanceof Error ? err.message : err}` });
              return false;
            }
          }
        }
        if (!job) {
          set(DRAFT, { state: "error", detail: "job disappeared" });
          return false;
        }
        if (job.status === "error") {
          set(DRAFT, { state: "error", detail: job.error ?? "failed on falcon" });
          return false;
        }
        set(DRAFT, { state: "done", detail: job.result ? summarizeDraft(job.result) : "done" });
        return true;
      } finally {
        if (!unmounted.current) setActiveJobId(null);
      }
    },
    [set],
  );

  const cancelActiveJob = useCallback(async (): Promise<void> => {
    if (!activeJobId) return;
    const jobId = activeJobId;
    setActiveJobId(null);
    try {
      await callStage({ stage: "cancel", jobId });
      set(DRAFT, { state: "error", detail: "cancelled" });
    } catch (err) {
      set(DRAFT, { state: "error", detail: err instanceof Error ? err.message : String(err) });
    } finally {
      if (!unmounted.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }, [activeJobId, set]);

  useEffect(() => {
    unmounted.current = false;
    // Pick back up a draft job started from another admin page (or by the cron).
    fetchJob("latest")
      .then(async (job) => {
        if (unmounted.current || !job || (job.status !== "queued" && job.status !== "running")) return;
        busyRef.current = true;
        setBusy(true);
        try {
          await followJob(job);
        } finally {
          if (!unmounted.current) {
            busyRef.current = false;
            setBusy(false);
          }
        }
      })
      .catch(() => {});

    const fetchCrew = async () => {
      try {
        const res = await fetch("/api/admin/team", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as {
          workerOnline?: boolean;
          runtime?: { activeAgent?: string | null };
        };
        if (!unmounted.current) {
          setCrewStatus({
            workerOnline: Boolean(json.workerOnline),
            activeAgent: json.runtime?.activeAgent ?? null,
          });
        }
      } catch {
        // Silent crew poll retry
      }
    };
    void fetchCrew();
    const crewTimer = setInterval(fetchCrew, 15_000);

    return () => {
      unmounted.current = true;
      clearInterval(crewTimer);
    };
  }, [followJob]);

  const runPoll = useCallback(
    async (id: string): Promise<boolean> => {
      set(id, { state: "running" });
      try {
        const res = await callStage({ stage: "poll", source: id });
        set(id, { state: "done", detail: summarizePoll(res), inserted: Number(res.inserted) || 0 });
        return true;
      } catch (err) {
        set(id, { state: "error", detail: err instanceof Error ? err.message : String(err) });
        return false;
      }
    },
    [set],
  );

  const runPollAll = useCallback(async (): Promise<void> => {
    set(POLL_ALL, { state: "running" });
    const failed: string[] = [];
    for (const { id, label } of POLLER_LIST) {
      if (!(await runPoll(id))) failed.push(label);
    }
    set(POLL_ALL, {
      state: failed.length === POLLER_LIST.length ? "error" : "done",
      detail: failed.length
        ? `${failed.length} of ${POLLER_LIST.length} sources failed (${failed.join(", ")})`
        : "all sources polled",
    });
  }, [runPoll, set]);

  const runDraft = useCallback(async (): Promise<boolean> => {
    set(DRAFT, { state: "running" });
    try {
      const res = await callStage({ stage: "draft" });
      if (res.queued) return await followJob(res.job as DraftJob);
      set(DRAFT, { state: "done", detail: summarizeDraft(res) });
      return true;
    } catch (err) {
      set(DRAFT, { state: "error", detail: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }, [followJob, set]);

  const guard = useCallback(async (fn: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      if (!unmounted.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }, []);

  const runFullPipeline = useCallback(async () => {
    await guard(async () => {
      await runPollAll();
      await runDraft();
    });
  }, [guard, runDraft, runPollAll]);

  const pollAll = steps[POLL_ALL];
  const draft = steps[DRAFT];
  const isRunning = busy || pollAll?.state === "running" || draft?.state === "running";
  const hasError = pollAll?.state === "error" || draft?.state === "error";

  return {
    steps,
    busy,
    activeJobId,
    crewStatus,
    isRunning,
    hasError,
    pollAll,
    draft,
    runPoll,
    runPollAll,
    runDraft,
    runFullPipeline,
    cancelActiveJob,
    guard,
  };
}

export function PipelineProvider({ children }: { children: ReactNode }) {
  const controller = usePipelineController();
  return <PipelineContext.Provider value={controller}>{children}</PipelineContext.Provider>;
}

export function usePipeline(): PipelineContextValue {
  const ctx = useContext(PipelineContext);
  if (!ctx) {
    throw new Error("usePipeline must be used inside <PipelineProvider>");
  }
  return ctx;
}

export function PipelineStatusTrigger({
  variant = "topbar",
  onClick,
  collapsed = false,
}: {
  variant?: "topbar" | "sidebar";
  onClick: () => void;
  collapsed?: boolean;
}) {
  const { isRunning, hasError, crewStatus, pollAll, draft } = usePipeline();

  const dotClass = isRunning
    ? "adm-dot adm-dot-violet is-pulsing"
    : hasError
      ? "adm-dot adm-dot-rose"
      : crewStatus?.workerOnline
        ? "adm-dot adm-dot-emerald is-pulsing"
        : crewStatus
          ? "adm-dot adm-dot-amber"
          : "adm-dot";

  const statusText = isRunning
    ? draft?.state === "running"
      ? "Pipeline · Drafting"
      : pollAll?.state === "running"
        ? "Pipeline · Polling"
        : "Pipeline · Running"
    : hasError
      ? "Pipeline · Attention"
      : crewStatus
        ? crewStatus.workerOnline
          ? "Falcon Online"
          : "Falcon Offline"
        : "Pipeline";

  if (variant === "sidebar") {
    const badgeLabel = isRunning
      ? "RUN"
      : hasError
        ? "ERR"
        : crewStatus
          ? crewStatus.workerOnline
            ? "LIVE"
            : "OFF"
          : "IDLE";
    const badgeClass = isRunning
      ? "adm-badge adm-badge-violet"
      : hasError
        ? "adm-badge adm-badge-rose"
        : crewStatus?.workerOnline
          ? "adm-badge adm-badge-emerald"
          : "adm-badge adm-badge-neutral";

    return (
      <button
        type="button"
        className="adm-sidebar-status"
        onClick={onClick}
        title={collapsed ? `${statusText} — Open Pipeline Drawer` : "Open Pipeline Command Drawer"}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span className={dotClass} />
          <span className="adm-sidebar-status-text">Pipeline</span>
        </span>
        <span className={`adm-sidebar-status-badge ${badgeClass}`}>{badgeLabel}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`adm-status-pill ${isRunning ? "is-running" : ""} ${hasError ? "is-error" : ""}`}
      onClick={onClick}
      title="Open Pipeline Command Drawer"
    >
      <span className={dotClass} />
      <span>{statusText}</span>
      <MorphIcon icon={ChevronRight} size={12} style={{ opacity: 0.65 }} />
    </button>
  );
}

export function PipelineCommandDrawer({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    steps,
    busy,
    activeJobId,
    crewStatus,
    isRunning,
    hasError,
    pollAll,
    draft,
    runPoll,
    runPollAll,
    runDraft,
    runFullPipeline,
    cancelActiveJob,
    guard,
  } = usePipeline();

  const [showFlow, setShowFlow] = useState(true);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onOpenChange(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (busy) setShowFlow(true);
  }, [busy]);

  if (!open) return null;

  const dotClass = isRunning
    ? "adm-dot adm-dot-violet is-pulsing"
    : hasError
      ? "adm-dot adm-dot-rose"
      : "adm-dot adm-dot-emerald";

  return (
    <div
      className="adm-drawer-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onOpenChange(false);
      }}
    >
      <aside
        className="adm-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Ingest Pipeline Command Center"
      >
        <div className="adm-drawer-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <span className={dotClass} />
            <div style={{ minWidth: 0 }}>
              <div className="adm-display" style={{ fontSize: 15, fontWeight: 600, color: "var(--adm-text)" }}>
                Ingest Pipeline
              </div>
              <div className="adm-mono" style={{ fontSize: 11, color: "var(--adm-text-3)" }}>
                poll → classify → cluster → draft
              </div>
            </div>
          </div>

          <button
            type="button"
            className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon"
            onClick={() => onOpenChange(false)}
            aria-label="Close pipeline drawer"
          >
            <MorphIcon icon={X} size={14} />
          </button>
        </div>

        <div className="adm-drawer-body">
          {/* Runtime & Worker Strip */}
          <div className="adm-card-tight" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {crewStatus ? (
                <Link
                  href="/admin/team"
                  onClick={() => onOpenChange(false)}
                  className={`adm-badge ${crewStatus.workerOnline ? "adm-badge-emerald" : "adm-badge-rose"}`}
                  style={{ textDecoration: "none" }}
                >
                  <span className={`adm-dot ${crewStatus.workerOnline ? "adm-dot-emerald" : "adm-dot-rose"}`} />
                  falcon: {crewStatus.workerOnline ? "online" : "offline"}
                  {crewStatus.activeAgent ? ` · ${crewStatus.activeAgent}` : ""}
                </Link>
              ) : (
                <span className="adm-badge adm-badge-neutral">falcon: probing…</span>
              )}

              {activeJobId && (
                <span className="adm-badge adm-badge-violet">
                  job {activeJobId.slice(0, 8)}
                </span>
              )}
            </div>

            {activeJobId && (
              <button
                type="button"
                className="adm-btn adm-btn-danger adm-btn-sm"
                onClick={cancelActiveJob}
              >
                <MorphIcon icon={Square} size={11} />
                Cancel Job
              </button>
            )}
          </div>

          {/* Primary Stage Triggers */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="adm-btn adm-btn-primary"
              disabled={busy}
              onClick={runFullPipeline}
            >
              <MorphIcon icon={Play} size={13} />
              {busy ? "Running Pipeline…" : "Run Full Pipeline"}
            </button>

            <button
              type="button"
              className="adm-btn adm-btn-ghost"
              disabled={busy}
              onClick={() => guard(runPollAll)}
            >
              <MorphIcon icon={RefreshCw} size={13} />
              {pollAll?.state === "running" ? "Polling…" : "Poll All"}
            </button>

            <button
              type="button"
              className="adm-btn adm-btn-ghost"
              disabled={busy}
              onClick={() => guard(runDraft)}
            >
              <MorphIcon icon={Activity} size={13} />
              {draft?.state === "running" ? "Drafting…" : "Draft Pass"}
            </button>
          </div>

          {/* Live Stage Status Badges */}
          {(pollAll || draft) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {pollAll && (
                <div
                  className={`adm-badge ${
                    pollAll.state === "error"
                      ? "adm-badge-rose"
                      : pollAll.state === "running"
                        ? "adm-badge-violet"
                        : "adm-badge-emerald"
                  }`}
                  style={{ height: "auto", padding: "6px 10px", justifyContent: "space-between", whiteSpace: "normal" }}
                >
                  <span>poll: {pollAll.state === "running" ? "running…" : pollAll.detail}</span>
                </div>
              )}
              {draft && (
                <div
                  className={`adm-badge ${
                    draft.state === "error"
                      ? "adm-badge-rose"
                      : draft.state === "running"
                        ? "adm-badge-violet"
                        : "adm-badge-emerald"
                  }`}
                  style={{ height: "auto", padding: "6px 10px", justifyContent: "space-between", whiteSpace: "normal" }}
                >
                  <span>draft: {draft.state === "running" ? draft.detail ?? "running…" : draft.detail}</span>
                </div>
              )}
            </div>
          )}

          {/* Flow DAG Visualizer */}
          <div className="adm-card-tight">
            <div className="adm-panel-header" style={{ marginBottom: showFlow ? 12 : 0, paddingBottom: showFlow ? 10 : 0, borderBottom: showFlow ? undefined : "none" }}>
              <span className="adm-panel-title">Stage Flow</span>
              <button
                type="button"
                className="adm-btn adm-btn-ghost adm-btn-sm"
                aria-expanded={showFlow}
                onClick={() => setShowFlow((v) => !v)}
              >
                {showFlow ? "Collapse" : "Expand"}
              </button>
            </div>
            {showFlow && (
              <div className="adm-pflow-wrap">
                <PipelineFlow steps={steps} pollAllKey={POLL_ALL} draftKey={DRAFT} />
              </div>
            )}
          </div>

          {/* Individual Poller Sources */}
          <div className="adm-card-tight">
            <div className="adm-panel-header">
              <span className="adm-panel-title">Signal Sources ({POLLER_LIST.length})</span>
              <span className="adm-mono adm-subtle" style={{ fontSize: 11 }}>
                Click any source to poll
              </span>
            </div>
            <div className="adm-source-grid">
              {POLLER_LIST.map(({ id, label }) => {
                const s = steps[id];
                const state = s?.state ?? "idle";
                return (
                  <button
                    key={id}
                    type="button"
                    className={`adm-source-btn is-${state}`}
                    disabled={busy}
                    title={s?.detail ?? `Poll ${label}`}
                    onClick={() => guard(() => runPoll(id))}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                      <span
                        className={`adm-dot ${
                          state === "running"
                            ? "adm-dot-violet is-pulsing"
                            : state === "done"
                              ? "adm-dot-emerald"
                              : state === "error"
                                ? "adm-dot-rose"
                                : ""
                        }`}
                      />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {label}
                      </span>
                    </span>
                    <span className="adm-mono adm-subtle" style={{ fontSize: 10.5, flexShrink: 0 }}>
                      {state === "running" ? "…" : s?.detail ?? "run"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="adm-drawer-foot">
          <span className="adm-mono adm-subtle" style={{ fontSize: 11, marginRight: "auto" }}>
            ESC to close
          </span>
          <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm" onClick={() => onOpenChange(false)}>
            Done
          </button>
        </div>
      </aside>
    </div>
  );
}

export interface PipelineBannerProps {
  mode?: "noop" | "drawer" | "trigger" | "inline";
  inline?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Backward-compatible PipelineBanner entry point.
 * AdminShell mounts PipelineProvider + PipelineStatusTrigger + PipelineCommandDrawer
 * globally, so a bare <PipelineBanner /> is a zero-height no-op unless `inline` or
 * an explicit `mode` is requested.
 */
export default function PipelineBanner({
  mode,
  inline = false,
  open = false,
  onOpenChange,
}: PipelineBannerProps = {}) {
  const ctx = useContext(PipelineContext);
  const [localOpen, setLocalOpen] = useState(false);

  if (mode === "drawer") {
    return <PipelineCommandDrawer open={open} onOpenChange={onOpenChange ?? (() => {})} />;
  }

  if (mode === "trigger") {
    return <PipelineStatusTrigger onClick={() => onOpenChange?.(true)} />;
  }

  if (!inline && mode !== "inline") {
    return null;
  }

  const content = (
    <div className="adm-card-tight" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
      <PipelineStatusTrigger onClick={() => setLocalOpen(true)} />
      <PipelineCommandDrawer open={localOpen} onOpenChange={setLocalOpen} />
    </div>
  );

  return ctx ? content : <PipelineProvider>{content}</PipelineProvider>;
}
