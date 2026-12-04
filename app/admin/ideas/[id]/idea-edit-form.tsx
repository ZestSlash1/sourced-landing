"use client";

import { useRouter } from "next/navigation";
import { useState, useMemo, useCallback } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { MorphIcon } from "morphicons/react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Megaphone,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide";
import type {
  IdeaDrop,
  Evidence,
  DataEntity,
  MatchedApi,
  StackItem,
  CompetitiveLandscape,
} from "@/types/idea-drop";
import styles from "./studio.module.css";

const JSON_FIELDS = [
  "problem",
  "evidence",
  "buildBrief",
  "matchedApis",
  "launchStack",
  "agentPrompts",
  "difficulty",
  "competitiveLandscape",
] as const;

type JsonFieldName = (typeof JSON_FIELDS)[number];

const SUPPORTED_PLATFORMS: Evidence["platform"][] = [
  "hackernews",
  "reddit",
  "github",
  "devto",
  "lobsters",
  "stackexchange",
  "twitter",
  "devrant",
  "youtube",
  "codeberg",
  "discourse",
  "mastodon",
  "bluesky",
  "g2",
  "upwork",
  "appstore",
  "other",
];

const STACK_LAYERS: StackItem["layer"][] = [
  "hosting",
  "auth",
  "database",
  "payments",
  "storage",
  "email",
  "other",
];

type StudioSection =
  | "core"
  | "problem"
  | "evidence"
  | "brief"
  | "stack"
  | "prompts"
  | "competitive";

const STATUS_BADGE: Record<IdeaDrop["status"], string> = {
  published: "adm-badge adm-badge-emerald",
  pending_review: "adm-badge adm-badge-amber",
  needs_evidence: "adm-badge adm-badge-rose",
  draft: "adm-badge adm-badge-neutral",
};

const COMPETITIVE_BADGE: Record<CompetitiveLandscape["verdict"], string> = {
  no_direct_competitor: "adm-badge adm-badge-emerald",
  partial_overlap: "adm-badge adm-badge-amber",
  close_competitor_exists: "adm-badge adm-badge-rose",
};

const COMPETITIVE_LABEL: Record<CompetitiveLandscape["verdict"], string> = {
  no_direct_competitor: "No direct competitor",
  partial_overlap: "Partial overlap",
  close_competitor_exists: "Close competitor exists",
};

export default function IdeaEditForm({ idea }: { idea: IdeaDrop }) {
  const router = useRouter();

  const [editorMode, setEditorMode] = useState<"visual" | "json">("visual");
  const [activeSection, setActiveSection] = useState<StudioSection>("core");

  // Core metadata fields
  const [title, setTitle] = useState(idea.title);
  const [category, setCategory] = useState(idea.category);
  const [tags, setTags] = useState(idea.tags.join(", "));
  const [tagInput, setTagInput] = useState("");
  const [demandScore, setDemandScore] = useState<number>(idea.demandScore);
  const [tier, setTier] = useState<IdeaDrop["tier"]>(idea.tier);
  const [status, setStatus] = useState<IdeaDrop["status"]>(idea.status);
  const [publishedAt, setPublishedAt] = useState(idea.publishedAt ?? "");
  const [whyNow, setWhyNow] = useState(idea.whyNow);
  const [featured, setFeatured] = useState(idea.featured ?? false);

  // Raw JSON fields source of truth
  const [jsonFields, setJsonFields] = useState<Record<JsonFieldName, string>>(() =>
    Object.fromEntries(
      JSON_FIELDS.map((field) => [field, JSON.stringify(idea[field] ?? null, null, 2)])
    ) as Record<JsonFieldName, string>
  );

  // Status & notifications
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [recheckingCompetitive, setRecheckingCompetitive] = useState(false);

  // Broadcast modal state
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [dryRunning, setDryRunning] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<{
    recipientCount: number;
    preview?: { subject: string; text: string };
  } | null>(null);
  const [broadcastResult, setBroadcastResult] = useState<{ recipientCount: number } | null>(null);

  // Active prompt sub-tab
  const [activePromptTab, setActivePromptTab] = useState<"claudeCode" | "cursorWindsurf" | "v0Bolt">("claudeCode");
  const [promptCopied, setPromptCopied] = useState<string | null>(null);

  const jsonErrors = useMemo(() => {
    const errors: Partial<Record<JsonFieldName, string>> = {};
    for (const field of JSON_FIELDS) {
      try {
        JSON.parse(jsonFields[field]);
      } catch (err: unknown) {
        errors[field] = err instanceof Error ? err.message : "Syntax error";
      }
    }
    return errors;
  }, [jsonFields]);

  const hasJsonErrors = Object.keys(jsonErrors).length > 0;

  const safeParse = useCallback(
    <T,>(field: JsonFieldName, fallback: T): T => {
      try {
        return JSON.parse(jsonFields[field]) as T;
      } catch {
        return fallback;
      }
    },
    [jsonFields]
  );

  const updateJsonField = useCallback(
    <T,>(field: JsonFieldName, updater: (current: T) => T, fallback: T) => {
      const current = safeParse<T>(field, fallback);
      const updated = updater(current);
      setJsonFields((prev) => ({
        ...prev,
        [field]: JSON.stringify(updated, null, 2),
      }));
    },
    [safeParse]
  );

  const problemData = useMemo(
    () =>
      safeParse<{ summary: string; whoFeelsIt: string }>(
        "problem",
        idea.problem || { summary: "", whoFeelsIt: "" }
      ),
    [safeParse, idea.problem]
  );

  const difficultyData = useMemo(
    () =>
      safeParse<{
        soloWeekendProject: boolean;
        estimatedHours: number;
        skillFloor: "beginner" | "intermediate" | "advanced";
      }>("difficulty", idea.difficulty || { soloWeekendProject: true, estimatedHours: 12, skillFloor: "intermediate" }),
    [safeParse, idea.difficulty]
  );

  const buildBriefData = useMemo(
    () =>
      safeParse<{
        coreLoop: string[];
        mvpScope: string[];
        explicitlyCut: string[];
        dataModel: DataEntity[];
      }>("buildBrief", idea.buildBrief || { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }),
    [safeParse, idea.buildBrief]
  );

  const evidenceData = useMemo(
    () => safeParse<Evidence[]>("evidence", idea.evidence || []),
    [safeParse, idea.evidence]
  );

  const matchedApisData = useMemo(
    () => safeParse<MatchedApi[]>("matchedApis", idea.matchedApis || []),
    [safeParse, idea.matchedApis]
  );

  const launchStackData = useMemo(
    () => safeParse<StackItem[]>("launchStack", idea.launchStack || []),
    [safeParse, idea.launchStack]
  );

  const agentPromptsData = useMemo(
    () =>
      safeParse<{
        claudeCode: string;
        cursorWindsurf: string;
        v0Bolt: string;
      }>("agentPrompts", idea.agentPrompts || { claudeCode: "", cursorWindsurf: "", v0Bolt: "" }),
    [safeParse, idea.agentPrompts]
  );

  const competitiveData = useMemo(
    () => safeParse<CompetitiveLandscape | null>("competitiveLandscape", idea.competitiveLandscape ?? null),
    [safeParse, idea.competitiveLandscape]
  );

  const parsedTags = useMemo(
    () => tags.split(",").map((t) => t.trim()).filter(Boolean),
    [tags]
  );

  const addTag = (newTag: string) => {
    const trimmed = newTag.trim();
    if (!trimmed || parsedTags.includes(trimmed)) return;
    setTags([...parsedTags, trimmed].join(", "));
    setTagInput("");
  };

  const removeTag = (tagToRemove: string) => {
    setTags(parsedTags.filter((t) => t !== tagToRemove).join(", "));
  };

  async function runBroadcastDryRun() {
    setDryRunning(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/ideas/${idea.id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Dry run check failed");
      setDryRunResult({
        recipientCount: data.recipientCount ?? 0,
        preview: data.preview,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to run dry run check");
    } finally {
      setDryRunning(false);
    }
  }

  async function executeBroadcastLive() {
    setBroadcasting(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/ideas/${idea.id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: false }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Broadcast failed");
      setBroadcastResult({ recipientCount: data.recipientCount ?? 0 });
      setShowBroadcastModal(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to broadcast");
    } finally {
      setBroadcasting(false);
    }
  }

  async function runCompetitiveRecheck() {
    setRecheckingCompetitive(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/ideas/${idea.id}/recheck-competitive`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Re-check failed (${res.status})`);
      setJsonFields((prev) => ({
        ...prev,
        competitiveLandscape: JSON.stringify(data.competitiveLandscape ?? null, null, 2),
      }));
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Competitive re-check failed");
    } finally {
      setRecheckingCompetitive(false);
    }
  }

  function formatField(field: JsonFieldName) {
    try {
      const parsed = JSON.parse(jsonFields[field]);
      setJsonFields((prev) => ({
        ...prev,
        [field]: JSON.stringify(parsed, null, 2),
      }));
    } catch {
      // Ignored if invalid
    }
  }

  function formatAllFields() {
    setJsonFields((prev) => {
      const next = { ...prev };
      for (const field of JSON_FIELDS) {
        try {
          const parsed = JSON.parse(next[field]);
          next[field] = JSON.stringify(parsed, null, 2);
        } catch {
          // Leave invalid as-is
        }
      }
      return next;
    });
  }

  async function copyPrompt(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setPromptCopied(key);
      setTimeout(() => setPromptCopied(null), 2500);
    } catch {
      // Clipboard fallback
    }
  }

  async function persistDrop(overrideStatus?: IdeaDrop["status"]) {
    setError(null);
    setSaveSuccess(false);

    const targetStatus = overrideStatus ?? status;

    const patch: Record<string, unknown> = {
      title,
      category,
      tags: parsedTags,
      demandScore: Number(demandScore),
      tier,
      status: targetStatus,
      publishedAt: publishedAt || null,
      whyNow,
      featured,
    };

    for (const field of JSON_FIELDS) {
      try {
        patch[field] = JSON.parse(jsonFields[field]);
      } catch {
        setError(`"${field}" contains malformed JSON. Please fix in Raw JSON mode.`);
        setEditorMode("json");
        return;
      }
    }

    setSaving(true);
    const res = await fetch(`/api/admin/ideas/${idea.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? `Save failed (${res.status})`);
      return;
    }

    const saved = (await res.json().catch(() => null)) as IdeaDrop | null;
    if (saved?.status) {
      setStatus(saved.status);
    } else if (overrideStatus) {
      setStatus(overrideStatus);
    }
    if (saved?.publishedAt !== undefined) {
      setPublishedAt(saved.publishedAt ?? "");
    }

    setSaveSuccess(true);
    router.refresh();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await persistDrop();
  }

  const filledPromptCount = [
    agentPromptsData.claudeCode,
    agentPromptsData.cursorWindsurf,
    agentPromptsData.v0Bolt,
  ].filter((p) => Boolean(p && p.trim())).length;

  const railSections: Array<{
    id: StudioSection;
    label: string;
    count?: string | number;
    complete: boolean;
  }> = [
    {
      id: "core",
      label: "Core",
      complete: Boolean(title.trim() && category.trim()),
    },
    {
      id: "problem",
      label: "Problem",
      complete: Boolean(problemData.summary?.trim() && problemData.whoFeelsIt?.trim()),
    },
    {
      id: "evidence",
      label: "Evidence",
      count: evidenceData.length,
      complete: evidenceData.length >= 3,
    },
    {
      id: "brief",
      label: "Build Brief",
      count: buildBriefData.coreLoop?.length || 0,
      complete: (buildBriefData.coreLoop?.length || 0) >= 3,
    },
    {
      id: "stack",
      label: "APIs & Stack",
      count: matchedApisData.length + launchStackData.length,
      complete: matchedApisData.length + launchStackData.length > 0,
    },
    {
      id: "prompts",
      label: "Agent Prompts",
      count: `${filledPromptCount}/3`,
      complete: filledPromptCount === 3,
    },
    {
      id: "competitive",
      label: "Competitive",
      count: competitiveData?.existingSolutions?.length ?? 0,
      complete: Boolean(competitiveData),
    },
  ];

  return (
    <form onSubmit={handleSubmit} className={styles.studioRoot}>
      {/* Sticky Studio Action Bar */}
      <div className={styles.stickyBar}>
        <div className={styles.stickyLeft}>
          <Link href="/admin" className="adm-btn adm-btn-ghost adm-btn-sm">
            <MorphIcon icon={ArrowLeft} size={13} />
            Back to Drops
          </Link>

          <div className={styles.titleGroup}>
            <h1 className={styles.studioTitle} title={title || idea.title}>
              {title || idea.title}
            </h1>
            <span className="adm-badge adm-badge-neutral">{idea.id}</span>
            <span className={STATUS_BADGE[status] ?? "adm-badge adm-badge-neutral"}>
              {status}
            </span>
          </div>
        </div>

        <div className={styles.stickyRight}>
          <div className="adm-segmented" role="tablist" aria-label="Editor mode">
            <button
              type="button"
              role="tab"
              aria-selected={editorMode === "visual"}
              onClick={() => setEditorMode("visual")}
              className={`adm-segmented-btn ${editorMode === "visual" ? "is-active" : ""}`}
            >
              Visual Studio
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={editorMode === "json"}
              onClick={() => setEditorMode("json")}
              className={`adm-segmented-btn ${editorMode === "json" ? "is-active" : ""}`}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              Raw JSON
              {hasJsonErrors && <span className="adm-dot adm-dot-rose" />}
            </button>
          </div>

          <button
            type="button"
            disabled={saving || hasJsonErrors}
            onClick={() => persistDrop(status === "published" ? "draft" : "published")}
            className="adm-btn adm-btn-ghost adm-btn-sm"
          >
            {status === "published" ? "Unpublish" : "Publish"}
          </button>

          {(idea.status === "published" || status === "published") && (
            <button
              type="button"
              onClick={() => setShowBroadcastModal(true)}
              disabled={broadcasting}
              className="adm-btn adm-btn-sm"
            >
              <MorphIcon icon={Megaphone} size={13} />
              {broadcastResult
                ? `Broadcasted (${broadcastResult.recipientCount})`
                : "Broadcast"}
            </button>
          )}

          <button
            type="submit"
            disabled={saving || hasJsonErrors}
            className="adm-btn adm-btn-primary adm-btn-sm"
          >
            <MorphIcon icon={Save} size={13} />
            {saving ? "Saving..." : saveSuccess ? "Saved" : "Save Changes"}
          </button>
        </div>
      </div>

      {/* Banners */}
      <div className={styles.bannerStack}>
        {hasJsonErrors && (
          <div className={`${styles.alertBanner} ${styles.alertRose}`}>
            <div>
              <strong>Syntax error detected:</strong> Raw JSON fields have errors:{" "}
              <span className="adm-mono">{Object.keys(jsonErrors).join(", ")}</span>.
            </div>
            <button
              type="button"
              onClick={() => setEditorMode("json")}
              className="adm-btn adm-btn-danger adm-btn-sm"
            >
              Inspect in Raw JSON →
            </button>
          </div>
        )}

        {idea.validationErrors && idea.validationErrors.length > 0 && (
          <div className={`${styles.alertBanner} ${styles.alertRose}`} style={{ display: "block" }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Currently blocked from publishing:</div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {idea.validationErrors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`${styles.alertBanner} ${styles.alertRose}`}
            >
              <span>{error}</span>
            </motion.div>
          )}
          {saveSuccess && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`${styles.alertBanner} ${styles.alertEmerald}`}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <MorphIcon icon={Check} size={14} />
                Changes saved successfully.
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Visual Studio 2-Column Workspace */}
      {editorMode === "visual" && (
        <div className={styles.studioBody}>
          {/* Left Sticky Section Rail (200px) */}
          <aside className={styles.sectionRail} aria-label="Drop Studio sections">
            <div className={styles.railHeading}>Sections</div>
            {railSections.map((sec) => {
              const isActive = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSection(sec.id)}
                  className={`${styles.railItem} ${isActive ? styles.railItemActive : ""}`}
                >
                  <span className={styles.railItemLeft}>
                    <span
                      className={`adm-dot ${
                        sec.complete ? (isActive ? "adm-dot-violet" : "adm-dot-emerald") : ""
                      }`}
                    />
                    <span className={styles.railLabel}>{sec.label}</span>
                  </span>
                  {sec.count !== undefined && (
                    <span className={styles.railCount}>{sec.count}</span>
                  )}
                </button>
              );
            })}
          </aside>

          {/* Right Editor Canvas */}
          <div className={styles.editorCanvas}>
            {/* 1. CORE & PUBLISHING */}
            {activeSection === "core" && (
              <div className="adm-card">
                <div className="adm-panel-header">
                  <h2 className="adm-panel-title">Core Metadata &amp; Publishing</h2>
                  <span className="adm-badge adm-badge-neutral">Section 1 of 7</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Drop Title</label>
                    <input
                      className="adm-input"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Micro-SaaS for Cloud Cost Guardrails"
                      required
                    />
                  </div>

                  <div className={styles.fieldGrid2}>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Category</label>
                      <input
                        className="adm-input"
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        placeholder="e.g. Developer Tools, B2B SaaS"
                        required
                      />
                    </div>

                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Tier Access</label>
                      <select
                        className="adm-select"
                        value={tier}
                        onChange={(e) => setTier(e.target.value as IdeaDrop["tier"])}
                      >
                        <option value="free">free (Open to all visitors)</option>
                        <option value="builder">builder (Builder subscribers)</option>
                        <option value="studio">studio (Studio tier only)</option>
                      </select>
                    </div>
                  </div>

                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Tags (Enter or comma)</label>
                    <div className={styles.tagBox}>
                      {parsedTags.map((tag) => (
                        <span key={tag} className="adm-badge adm-badge-violet">
                          {tag}
                          <button
                            type="button"
                            onClick={() => removeTag(tag)}
                            className={styles.tagRemove}
                            aria-label={`Remove ${tag}`}
                          >
                            <MorphIcon icon={X} size={11} />
                          </button>
                        </span>
                      ))}
                      <input
                        type="text"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === ",") {
                            e.preventDefault();
                            addTag(tagInput);
                          }
                        }}
                        placeholder={
                          parsedTags.length === 0
                            ? "Add tags (e.g. ai, nextjs, devtools)..."
                            : "Add tag..."
                        }
                        className={styles.tagInput}
                      />
                    </div>
                  </div>

                  <div className={styles.insetBox}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: 10,
                      }}
                    >
                      <span className={styles.fieldLabel}>
                        Demand Score:{" "}
                        <span style={{ color: "var(--adm-violet-text)", fontSize: 13 }}>
                          {demandScore}
                        </span>{" "}
                        / 100
                      </span>
                      <span
                        className={
                          demandScore >= 80
                            ? "adm-badge adm-badge-emerald"
                            : demandScore >= 60
                            ? "adm-badge adm-badge-violet"
                            : "adm-badge adm-badge-amber"
                        }
                      >
                        {demandScore >= 80
                          ? "High Demand"
                          : demandScore >= 60
                          ? "Solid Traction"
                          : "Emerging Signal"}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={demandScore}
                        onChange={(e) => setDemandScore(Number(e.target.value))}
                        style={{ flex: 1, accentColor: "var(--adm-violet)" }}
                      />
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={demandScore}
                        onChange={(e) =>
                          setDemandScore(Math.min(100, Math.max(0, Number(e.target.value))))
                        }
                        className="adm-input adm-mono"
                        style={{ width: 76, textAlign: "center", fontWeight: 600 }}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldGrid3}>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Status</label>
                      <select
                        className="adm-select"
                        value={status}
                        onChange={(e) => setStatus(e.target.value as IdeaDrop["status"])}
                      >
                        <option value="draft">draft</option>
                        <option value="needs_evidence">needs_evidence</option>
                        <option value="pending_review">pending_review</option>
                        <option value="published">published</option>
                      </select>
                    </div>

                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Published At</label>
                      <input
                        type="date"
                        className="adm-input adm-mono"
                        value={publishedAt}
                        onChange={(e) => setPublishedAt(e.target.value)}
                      />
                    </div>

                    <div
                      className={styles.fieldGroup}
                      style={{ justifyContent: "flex-end", paddingBottom: 6 }}
                    >
                      <label
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 8,
                          fontSize: 13,
                          color: "var(--adm-text)",
                          cursor: "pointer",
                          userSelect: "none",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={featured}
                          onChange={(e) => setFeatured(e.target.checked)}
                          style={{ width: 15, height: 15, accentColor: "var(--adm-violet)" }}
                        />
                        <span>
                          <strong>Featured Drop</strong>{" "}
                          <span className="adm-subtle">(Homepage)</span>
                        </span>
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 2. PROBLEM & VELOCITY */}
            {activeSection === "problem" && (
              <div className="adm-card">
                <div className="adm-panel-header">
                  <h2 className="adm-panel-title">Problem Thesis, Why Now &amp; Difficulty</h2>
                  <span className="adm-badge adm-badge-neutral">Section 2 of 7</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Problem Summary (1–2 crisp sentences)</label>
                    <textarea
                      className="adm-textarea"
                      style={{ minHeight: 78 }}
                      value={problemData.summary || ""}
                      onChange={(e) =>
                        updateJsonField(
                          "problem",
                          (curr: { summary: string; whoFeelsIt: string }) => ({
                            ...curr,
                            summary: e.target.value,
                          }),
                          { summary: "", whoFeelsIt: "" }
                        )
                      }
                      placeholder="What is the core user complaint or bottleneck?"
                      required
                    />
                  </div>

                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Who Feels It (Target User Persona)</label>
                    <input
                      className="adm-input"
                      value={problemData.whoFeelsIt || ""}
                      onChange={(e) =>
                        updateJsonField(
                          "problem",
                          (curr: { summary: string; whoFeelsIt: string }) => ({
                            ...curr,
                            whoFeelsIt: e.target.value,
                          }),
                          { summary: "", whoFeelsIt: "" }
                        )
                      }
                      placeholder="e.g. Solo Next.js founders, B2B sales engineers"
                      required
                    />
                  </div>

                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Why Now (Catalyst, API, or Market Shift)</label>
                    <textarea
                      className="adm-textarea"
                      style={{ minHeight: 78 }}
                      value={whyNow}
                      onChange={(e) => setWhyNow(e.target.value)}
                      placeholder="Why is this buildable or urgent right now?"
                    />
                  </div>

                  <div className={styles.insetBox}>
                    <div className={styles.fieldLabel} style={{ marginBottom: 12 }}>
                      Difficulty &amp; Build Velocity
                    </div>
                    <div className={styles.fieldGrid3}>
                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>Solo Weekend Viable?</label>
                        <label
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                            fontSize: 13,
                            color: "var(--adm-text)",
                            marginTop: 6,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(difficultyData.soloWeekendProject)}
                            onChange={(e) =>
                              updateJsonField(
                                "difficulty",
                                (curr: typeof difficultyData) => ({
                                  ...curr,
                                  soloWeekendProject: e.target.checked,
                                }),
                                {
                                  soloWeekendProject: true,
                                  estimatedHours: 12,
                                  skillFloor: "intermediate",
                                }
                              )
                            }
                            style={{ width: 15, height: 15, accentColor: "var(--adm-violet)" }}
                          />
                          <span>Viable in 1 weekend</span>
                        </label>
                      </div>

                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>Estimated Build Hours</label>
                        <input
                          type="number"
                          min={1}
                          max={200}
                          className="adm-input adm-mono"
                          value={difficultyData.estimatedHours || 12}
                          onChange={(e) =>
                            updateJsonField(
                              "difficulty",
                              (curr: typeof difficultyData) => ({
                                ...curr,
                                estimatedHours: Number(e.target.value),
                              }),
                              {
                                soloWeekendProject: true,
                                estimatedHours: 12,
                                skillFloor: "intermediate",
                              }
                            )
                          }
                        />
                      </div>

                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>Skill Floor</label>
                        <select
                          className="adm-select"
                          value={difficultyData.skillFloor || "intermediate"}
                          onChange={(e) =>
                            updateJsonField(
                              "difficulty",
                              (curr: typeof difficultyData) => ({
                                ...curr,
                                skillFloor: e.target.value as "beginner" | "intermediate" | "advanced",
                              }),
                              {
                                soloWeekendProject: true,
                                estimatedHours: 12,
                                skillFloor: "intermediate",
                              }
                            )
                          }
                        >
                          <option value="beginner">beginner</option>
                          <option value="intermediate">intermediate</option>
                          <option value="advanced">advanced</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 3. EVIDENCE SIGNALS */}
            {activeSection === "evidence" && (
              <div className="adm-card">
                <div className="adm-panel-header">
                  <div>
                    <h2 className="adm-panel-title">Evidence Signals ({evidenceData.length})</h2>
                    <p className="adm-subtle" style={{ margin: "3px 0 0", fontSize: 12 }}>
                      Minimum 3 complaint signals required for auto-publishing gate
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const newSignal: Evidence = {
                        platform: "hackernews",
                        subforum: "",
                        quote: "",
                        url: "https://",
                        date: new Date().toISOString().slice(0, 10),
                      };
                      updateJsonField(
                        "evidence",
                        (curr: Evidence[]) => [...curr, newSignal],
                        []
                      );
                    }}
                    className="adm-btn adm-btn-primary adm-btn-sm"
                  >
                    <MorphIcon icon={Plus} size={13} />
                    Add Evidence Signal
                  </button>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {evidenceData.map((ev, idx) => (
                    <div key={idx} className={styles.insetBox}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 10,
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <span className="adm-badge adm-badge-violet">Signal #{idx + 1}</span>

                          <select
                            className="adm-select"
                            value={ev.platform}
                            onChange={(e) => {
                              const val = e.target.value as Evidence["platform"];
                              updateJsonField(
                                "evidence",
                                (curr: Evidence[]) => {
                                  const next = [...curr];
                                  next[idx] = { ...next[idx], platform: val };
                                  return next;
                                },
                                []
                              );
                            }}
                          >
                            {SUPPORTED_PLATFORMS.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>

                          <input
                            className="adm-input"
                            style={{ width: 150 }}
                            placeholder="Subforum / Repo"
                            value={ev.subforum || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateJsonField(
                                "evidence",
                                (curr: Evidence[]) => {
                                  const next = [...curr];
                                  next[idx] = { ...next[idx], subforum: val };
                                  return next;
                                },
                                []
                              );
                            }}
                          />

                          <input
                            type="date"
                            className="adm-input adm-mono"
                            style={{ width: 145 }}
                            value={ev.date || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateJsonField(
                                "evidence",
                                (curr: Evidence[]) => {
                                  const next = [...curr];
                                  next[idx] = { ...next[idx], date: val };
                                  return next;
                                },
                                []
                              );
                            }}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            updateJsonField(
                              "evidence",
                              (curr: Evidence[]) => curr.filter((_, i) => i !== idx),
                              []
                            )
                          }
                          className="adm-btn adm-btn-danger adm-btn-sm"
                        >
                          <MorphIcon icon={Trash2} size={12} />
                          Remove
                        </button>
                      </div>

                      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
                        <input
                          className="adm-input adm-mono"
                          style={{ flex: 1, fontSize: 12 }}
                          placeholder="URL (https://...)"
                          value={ev.url}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField(
                              "evidence",
                              (curr: Evidence[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], url: val };
                                return next;
                              },
                              []
                            );
                          }}
                          required
                        />
                        {ev.url && ev.url.startsWith("http") && (
                          <a
                            href={ev.url}
                            target="_blank"
                            rel="noreferrer"
                            className="adm-btn adm-btn-ghost adm-btn-sm"
                          >
                            Open
                            <MorphIcon icon={ArrowUpRight} size={12} />
                          </a>
                        )}
                      </div>

                      <textarea
                        className="adm-textarea"
                        style={{ minHeight: 62, fontSize: 13 }}
                        placeholder="Quoted complaint or paraphrased frustration..."
                        value={ev.quote}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateJsonField(
                            "evidence",
                            (curr: Evidence[]) => {
                              const next = [...curr];
                              next[idx] = { ...next[idx], quote: val };
                              return next;
                            },
                            []
                          );
                        }}
                        required
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 4. BUILD BRIEF */}
            {activeSection === "brief" && (
              <div className="adm-card">
                <div className="adm-panel-header">
                  <h2 className="adm-panel-title">Build Brief (Execution Specification)</h2>
                  <span className="adm-badge adm-badge-neutral">Section 4 of 7</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
                  {/* Core Loop */}
                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: 10,
                      }}
                    >
                      <span className={styles.fieldLabel}>Core Loop (Ordered steps 1–5)</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateJsonField(
                            "buildBrief",
                            (curr: typeof buildBriefData) => ({
                              ...curr,
                              coreLoop: [...(curr.coreLoop || []), ""],
                            }),
                            { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                          )
                        }
                        className="adm-btn adm-btn-ghost adm-btn-sm"
                      >
                        <MorphIcon icon={Plus} size={12} />
                        Add Step
                      </button>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {(buildBriefData.coreLoop || []).map((step, idx) => (
                        <div key={idx} className={styles.rowBuilder}>
                          <span
                            className="adm-badge adm-badge-violet"
                            style={{ width: 24, height: 24, justifyContent: "center", padding: 0 }}
                          >
                            {idx + 1}
                          </span>
                          <input
                            className="adm-input"
                            style={{ flex: 1 }}
                            value={step}
                            placeholder={`Step ${idx + 1}...`}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateJsonField(
                                "buildBrief",
                                (curr: typeof buildBriefData) => {
                                  const next = [...(curr.coreLoop || [])];
                                  next[idx] = val;
                                  return { ...curr, coreLoop: next };
                                },
                                { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                              );
                            }}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateJsonField(
                                "buildBrief",
                                (curr: typeof buildBriefData) => ({
                                  ...curr,
                                  coreLoop: curr.coreLoop.filter((_, i) => i !== idx),
                                }),
                                { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                              )
                            }
                            className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon"
                            title="Remove step"
                            aria-label="Remove step"
                          >
                            <MorphIcon icon={X} size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* MVP Scope & Explicitly Cut */}
                  <div className={styles.fieldGrid2}>
                    <div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 10,
                        }}
                      >
                        <span className="adm-badge adm-badge-emerald">MVP Scope (In)</span>
                        <button
                          type="button"
                          onClick={() =>
                            updateJsonField(
                              "buildBrief",
                              (curr: typeof buildBriefData) => ({
                                ...curr,
                                mvpScope: [...(curr.mvpScope || []), ""],
                              }),
                              { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                            )
                          }
                          className="adm-btn adm-btn-ghost adm-btn-sm"
                        >
                          <MorphIcon icon={Plus} size={12} />
                          Add
                        </button>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {(buildBriefData.mvpScope || []).map((item, idx) => (
                          <div key={idx} className={styles.rowBuilder}>
                            <input
                              className="adm-input"
                              style={{ flex: 1 }}
                              value={item}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateJsonField(
                                  "buildBrief",
                                  (curr: typeof buildBriefData) => {
                                    const next = [...(curr.mvpScope || [])];
                                    next[idx] = val;
                                    return { ...curr, mvpScope: next };
                                  },
                                  { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                                );
                              }}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateJsonField(
                                  "buildBrief",
                                  (curr: typeof buildBriefData) => ({
                                    ...curr,
                                    mvpScope: curr.mvpScope.filter((_, i) => i !== idx),
                                  }),
                                  { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                                )
                              }
                              className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon"
                              aria-label="Remove MVP item"
                            >
                              <MorphIcon icon={X} size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 10,
                        }}
                      >
                        <span className="adm-badge adm-badge-rose">Explicitly Cut (Out)</span>
                        <button
                          type="button"
                          onClick={() =>
                            updateJsonField(
                              "buildBrief",
                              (curr: typeof buildBriefData) => ({
                                ...curr,
                                explicitlyCut: [...(curr.explicitlyCut || []), ""],
                              }),
                              { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                            )
                          }
                          className="adm-btn adm-btn-ghost adm-btn-sm"
                        >
                          <MorphIcon icon={Plus} size={12} />
                          Add
                        </button>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {(buildBriefData.explicitlyCut || []).map((item, idx) => (
                          <div key={idx} className={styles.rowBuilder}>
                            <input
                              className="adm-input"
                              style={{ flex: 1 }}
                              value={item}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateJsonField(
                                  "buildBrief",
                                  (curr: typeof buildBriefData) => {
                                    const next = [...(curr.explicitlyCut || [])];
                                    next[idx] = val;
                                    return { ...curr, explicitlyCut: next };
                                  },
                                  { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                                );
                              }}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateJsonField(
                                  "buildBrief",
                                  (curr: typeof buildBriefData) => ({
                                    ...curr,
                                    explicitlyCut: curr.explicitlyCut.filter((_, i) => i !== idx),
                                  }),
                                  { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                                )
                              }
                              className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon"
                              aria-label="Remove cut item"
                            >
                              <MorphIcon icon={X} size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Data Model Entities */}
                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: 10,
                      }}
                    >
                      <span className={styles.fieldLabel}>
                        Data Model Schema ({buildBriefData.dataModel?.length || 0} Entities)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateJsonField(
                            "buildBrief",
                            (curr: typeof buildBriefData) => ({
                              ...curr,
                              dataModel: [...(curr.dataModel || []), { name: "", fields: "" }],
                            }),
                            { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                          )
                        }
                        className="adm-btn adm-btn-ghost adm-btn-sm"
                      >
                        <MorphIcon icon={Plus} size={12} />
                        Add Entity
                      </button>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {(buildBriefData.dataModel || []).map((entity, idx) => (
                        <div key={idx} className={styles.entityGrid}>
                          <input
                            className="adm-input adm-mono"
                            placeholder="Entity Name (e.g. Lead)"
                            value={entity.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateJsonField(
                                "buildBrief",
                                (curr: typeof buildBriefData) => {
                                  const next = [...(curr.dataModel || [])];
                                  next[idx] = { ...next[idx], name: val };
                                  return { ...curr, dataModel: next };
                                },
                                { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                              );
                            }}
                          />
                          <input
                            className="adm-input adm-mono"
                            placeholder="Fields (e.g. id, team_id, email, score, created_at)"
                            value={entity.fields}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateJsonField(
                                "buildBrief",
                                (curr: typeof buildBriefData) => {
                                  const next = [...(curr.dataModel || [])];
                                  next[idx] = { ...next[idx], fields: val };
                                  return { ...curr, dataModel: next };
                                },
                                { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                              );
                            }}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateJsonField(
                                "buildBrief",
                                (curr: typeof buildBriefData) => ({
                                  ...curr,
                                  dataModel: curr.dataModel.filter((_, i) => i !== idx),
                                }),
                                { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] }
                              )
                            }
                            className="adm-btn adm-btn-danger adm-btn-sm adm-btn-icon"
                            title="Delete entity"
                            aria-label="Delete entity"
                          >
                            <MorphIcon icon={Trash2} size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 5. MATCHED APIS & LAUNCH STACK */}
            {activeSection === "stack" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div className="adm-card">
                  <div className="adm-panel-header">
                    <div>
                      <h2 className="adm-panel-title">
                        Matched Public APIs ({matchedApisData.length})
                      </h2>
                      <p className="adm-subtle" style={{ margin: "3px 0 0", fontSize: 12 }}>
                        Curated APIs enabling this specific drop with generous free limits
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const newApi: MatchedApi = {
                          name: "",
                          purpose: "",
                          freeTierLimit: "",
                          sourceUrl: "https://",
                        };
                        updateJsonField(
                          "matchedApis",
                          (curr: MatchedApi[]) => [...curr, newApi],
                          []
                        );
                      }}
                      className="adm-btn adm-btn-ghost adm-btn-sm"
                    >
                      <MorphIcon icon={Plus} size={12} />
                      Add Matched API
                    </button>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {matchedApisData.map((api, idx) => (
                      <div key={idx} className={styles.apiRowGrid}>
                        <input
                          className="adm-input"
                          placeholder="API Name"
                          value={api.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField(
                              "matchedApis",
                              (curr: MatchedApi[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], name: val };
                                return next;
                              },
                              []
                            );
                          }}
                        />
                        <input
                          className="adm-input"
                          placeholder="Specific Purpose for this Idea"
                          value={api.purpose}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField(
                              "matchedApis",
                              (curr: MatchedApi[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], purpose: val };
                                return next;
                              },
                              []
                            );
                          }}
                        />
                        <input
                          className="adm-input"
                          placeholder="Free tier limit"
                          value={api.freeTierLimit}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField(
                              "matchedApis",
                              (curr: MatchedApi[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], freeTierLimit: val };
                                return next;
                              },
                              []
                            );
                          }}
                        />
                        <input
                          className="adm-input adm-mono"
                          placeholder="Documentation URL"
                          value={api.sourceUrl}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField(
                              "matchedApis",
                              (curr: MatchedApi[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], sourceUrl: val };
                                return next;
                              },
                              []
                            );
                          }}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateJsonField(
                              "matchedApis",
                              (curr: MatchedApi[]) => curr.filter((_, i) => i !== idx),
                              []
                            )
                          }
                          className="adm-btn adm-btn-danger adm-btn-sm adm-btn-icon"
                          aria-label="Remove matched API"
                        >
                          <MorphIcon icon={Trash2} size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="adm-card">
                  <div className="adm-panel-header">
                    <div>
                      <h2 className="adm-panel-title">
                        Zero-Marginal-Cost Launch Stack ({launchStackData.length})
                      </h2>
                      <p className="adm-subtle" style={{ margin: "3px 0 0", fontSize: 12 }}>
                        Recommended components across hosting, auth, DB, and payments
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const newStack: StackItem = {
                          layer: "hosting",
                          tool: "",
                          freeTierNote: "",
                          sourceUrl: "https://",
                        };
                        updateJsonField(
                          "launchStack",
                          (curr: StackItem[]) => [...curr, newStack],
                          []
                        );
                      }}
                      className="adm-btn adm-btn-ghost adm-btn-sm"
                    >
                      <MorphIcon icon={Plus} size={12} />
                      Add Stack Item
                    </button>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {launchStackData.map((item, idx) => (
                      <div key={idx} className={styles.stackRowGrid}>
                        <select
                          className="adm-select"
                          value={item.layer}
                          onChange={(e) => {
                            const val = e.target.value as StackItem["layer"];
                            updateJsonField(
                              "launchStack",
                              (curr: StackItem[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], layer: val };
                                return next;
                              },
                              []
                            );
                          }}
                        >
                          {STACK_LAYERS.map((layer) => (
                            <option key={layer} value={layer}>
                              {layer}
                            </option>
                          ))}
                        </select>
                        <input
                          className="adm-input"
                          placeholder="Tool (e.g. Supabase)"
                          value={item.tool}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField(
                              "launchStack",
                              (curr: StackItem[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], tool: val };
                                return next;
                              },
                              []
                            );
                          }}
                        />
                        <input
                          className="adm-input"
                          placeholder="Free tier quota note"
                          value={item.freeTierNote}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField(
                              "launchStack",
                              (curr: StackItem[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], freeTierNote: val };
                                return next;
                              },
                              []
                            );
                          }}
                        />
                        <input
                          className="adm-input adm-mono"
                          placeholder="Source URL"
                          value={item.sourceUrl || ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField(
                              "launchStack",
                              (curr: StackItem[]) => {
                                const next = [...curr];
                                next[idx] = { ...next[idx], sourceUrl: val };
                                return next;
                              },
                              []
                            );
                          }}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateJsonField(
                              "launchStack",
                              (curr: StackItem[]) => curr.filter((_, i) => i !== idx),
                              []
                            )
                          }
                          className="adm-btn adm-btn-danger adm-btn-sm adm-btn-icon"
                          aria-label="Remove stack item"
                        >
                          <MorphIcon icon={Trash2} size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 6. TURNKEY AGENT PROMPTS */}
            {activeSection === "prompts" && (
              <div className="adm-card">
                <div className="adm-panel-header">
                  <div>
                    <h2 className="adm-panel-title">Turnkey Agent Prompts</h2>
                    <p className="adm-subtle" style={{ margin: "3px 0 0", fontSize: 12 }}>
                      Ready-to-paste prompts tailored for Claude Code, Cursor/Windsurf, and v0/Bolt
                    </p>
                  </div>
                  <div className="adm-segmented" role="tablist" aria-label="Agent prompt target">
                    {(
                      [
                        { key: "claudeCode", label: "Claude Code" },
                        { key: "cursorWindsurf", label: "Cursor / Windsurf" },
                        { key: "v0Bolt", label: "v0 / Bolt" },
                      ] as const
                    ).map((tab) => {
                      const promptLen = (agentPromptsData[tab.key] || "").length;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          role="tab"
                          aria-selected={activePromptTab === tab.key}
                          onClick={() => setActivePromptTab(tab.key)}
                          className={`adm-segmented-btn ${
                            activePromptTab === tab.key ? "is-active" : ""
                          }`}
                          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                        >
                          <span>{tab.label}</span>
                          <span className="adm-mono" style={{ fontSize: 10, color: "var(--adm-text-3)" }}>
                            {promptLen}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    marginBottom: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <span className="adm-mono" style={{ fontSize: 11, color: "var(--adm-text-3)" }}>
                    {activePromptTab === "claudeCode" && "Optimized for Claude Code CLI terminal session"}
                    {activePromptTab === "cursorWindsurf" && "Optimized for Cursor / Windsurf system context"}
                    {activePromptTab === "v0Bolt" && "Optimized for v0.dev / Bolt.new prompt-to-app generator"}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyPrompt(agentPromptsData[activePromptTab] || "", activePromptTab)
                    }
                    className="adm-btn adm-btn-ghost adm-btn-sm"
                  >
                    <MorphIcon icon={promptCopied === activePromptTab ? Check : Copy} size={12} />
                    {promptCopied === activePromptTab ? "Copied" : "Copy Prompt"}
                  </button>
                </div>

                <textarea
                  className={styles.codeEditor}
                  value={agentPromptsData[activePromptTab] || ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateJsonField(
                      "agentPrompts",
                      (curr: typeof agentPromptsData) => ({
                        ...curr,
                        [activePromptTab]: val,
                      }),
                      { claudeCode: "", cursorWindsurf: "", v0Bolt: "" }
                    );
                  }}
                  placeholder={`Write or paste the turnkey ${activePromptTab} prompt here...`}
                  spellCheck={false}
                />
              </div>
            )}

            {/* 7. COMPETITIVE LANDSCAPE */}
            {activeSection === "competitive" && (
              <div className="adm-card">
                <div className="adm-panel-header">
                  <div>
                    <h2 className="adm-panel-title">Competitive Landscape</h2>
                    <p className="adm-subtle" style={{ margin: "3px 0 0", fontSize: 12 }}>
                      Web-search-grounded overlap check and differentiation gaps
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={recheckingCompetitive}
                    onClick={runCompetitiveRecheck}
                    className="adm-btn adm-btn-ghost adm-btn-sm"
                  >
                    <MorphIcon icon={RefreshCw} size={12} />
                    {recheckingCompetitive ? "Running Check..." : "Re-run Live Web Check"}
                  </button>
                </div>

                {competitiveData ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        flexWrap: "wrap",
                      }}
                    >
                      <span className={COMPETITIVE_BADGE[competitiveData.verdict]}>
                        {competitiveData.verdict === "close_competitor_exists" && (
                          <MorphIcon icon={AlertTriangle} size={11} />
                        )}
                        {COMPETITIVE_LABEL[competitiveData.verdict]}
                      </span>
                      <span className="adm-mono" style={{ fontSize: 11.5, color: "var(--adm-text-3)" }}>
                        Checked {new Date(competitiveData.checkedAt).toLocaleString()}
                      </span>
                    </div>

                    <div className={styles.fieldGrid2}>
                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>Verdict</label>
                        <select
                          className="adm-select"
                          value={competitiveData.verdict}
                          onChange={(e) => {
                            const val = e.target.value as CompetitiveLandscape["verdict"];
                            updateJsonField<CompetitiveLandscape | null>(
                              "competitiveLandscape",
                              (curr) =>
                                curr
                                  ? { ...curr, verdict: val }
                                  : {
                                      verdict: val,
                                      existingSolutions: [],
                                      checkedAt: new Date().toISOString(),
                                      searchQueryUsed: "",
                                    },
                              null
                            );
                          }}
                        >
                          <option value="no_direct_competitor">no_direct_competitor</option>
                          <option value="partial_overlap">partial_overlap</option>
                          <option value="close_competitor_exists">close_competitor_exists</option>
                        </select>
                      </div>

                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>Search Query Used</label>
                        <input
                          className="adm-input adm-mono"
                          value={competitiveData.searchQueryUsed || ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateJsonField<CompetitiveLandscape | null>(
                              "competitiveLandscape",
                              (curr) => (curr ? { ...curr, searchQueryUsed: val } : curr),
                              null
                            );
                          }}
                        />
                      </div>
                    </div>

                    <div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 10,
                        }}
                      >
                        <span className={styles.fieldLabel}>
                          Existing Solutions ({competitiveData.existingSolutions?.length || 0})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateJsonField<CompetitiveLandscape | null>(
                              "competitiveLandscape",
                              (curr) =>
                                curr
                                  ? {
                                      ...curr,
                                      existingSolutions: [
                                        ...(curr.existingSolutions || []),
                                        { name: "", url: "https://", gap: "" },
                                      ],
                                    }
                                  : curr,
                              null
                            )
                          }
                          className="adm-btn adm-btn-ghost adm-btn-sm"
                        >
                          <MorphIcon icon={Plus} size={12} />
                          Add Competitor
                        </button>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {(competitiveData.existingSolutions || []).map((sol, idx) => (
                          <div key={idx} className={styles.solutionRowGrid}>
                            <input
                              className="adm-input"
                              placeholder="Competitor Name"
                              value={sol.name}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateJsonField<CompetitiveLandscape | null>(
                                  "competitiveLandscape",
                                  (curr) => {
                                    if (!curr) return curr;
                                    const next = [...(curr.existingSolutions || [])];
                                    next[idx] = { ...next[idx], name: val };
                                    return { ...curr, existingSolutions: next };
                                  },
                                  null
                                );
                              }}
                            />
                            <input
                              className="adm-input adm-mono"
                              placeholder="URL"
                              value={sol.url}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateJsonField<CompetitiveLandscape | null>(
                                  "competitiveLandscape",
                                  (curr) => {
                                    if (!curr) return curr;
                                    const next = [...(curr.existingSolutions || [])];
                                    next[idx] = { ...next[idx], url: val };
                                    return { ...curr, existingSolutions: next };
                                  },
                                  null
                                );
                              }}
                            />
                            <input
                              className="adm-input"
                              placeholder="Differentiation / Gap"
                              value={sol.gap}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateJsonField<CompetitiveLandscape | null>(
                                  "competitiveLandscape",
                                  (curr) => {
                                    if (!curr) return curr;
                                    const next = [...(curr.existingSolutions || [])];
                                    next[idx] = { ...next[idx], gap: val };
                                    return { ...curr, existingSolutions: next };
                                  },
                                  null
                                );
                              }}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateJsonField<CompetitiveLandscape | null>(
                                  "competitiveLandscape",
                                  (curr) =>
                                    curr
                                      ? {
                                          ...curr,
                                          existingSolutions: curr.existingSolutions.filter(
                                            (_, i) => i !== idx
                                          ),
                                        }
                                      : curr,
                                  null
                                )
                              }
                              className="adm-btn adm-btn-danger adm-btn-sm adm-btn-icon"
                              aria-label="Remove competitor"
                            >
                              <MorphIcon icon={Trash2} size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className={styles.insetBox} style={{ textAlign: "center", padding: "28px 16px" }}>
                    <p className="adm-muted" style={{ margin: "0 0 12px", fontSize: 13 }}>
                      No competitive landscape record is attached to this drop yet.
                    </p>
                    <button
                      type="button"
                      disabled={recheckingCompetitive}
                      onClick={runCompetitiveRecheck}
                      className="adm-btn adm-btn-primary adm-btn-sm"
                    >
                      <MorphIcon icon={RefreshCw} size={12} />
                      {recheckingCompetitive ? "Running Check..." : "Run Live Competitive Check"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Raw JSON Mode */}
      {editorMode === "json" && (
        <div className="adm-card" style={{ marginBottom: 18 }}>
          <div className="adm-panel-header">
            <div>
              <h2 className="adm-panel-title">Raw JSON Field Inspector</h2>
              <p className="adm-subtle" style={{ margin: "3px 0 0", fontSize: 12 }}>
                Directly edit JSON fields. Malformed JSON blocks saving and flags live syntax errors.
              </p>
            </div>
            <button
              type="button"
              onClick={formatAllFields}
              className="adm-btn adm-btn-ghost adm-btn-sm"
            >
              Format All Valid JSON
            </button>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {JSON_FIELDS.map((field) => {
              const fieldError = jsonErrors[field];
              const isValid = !fieldError;

              return (
                <div
                  key={field}
                  className={styles.insetBox}
                  style={{
                    borderColor: isValid ? "var(--adm-border)" : "rgba(244, 63, 94, 0.45)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 8,
                      gap: 8,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="adm-mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {field}
                      </span>
                      <span className={isValid ? "adm-badge adm-badge-emerald" : "adm-badge adm-badge-rose"}>
                        {isValid ? "Valid JSON" : "Syntax Error"}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={!isValid}
                      onClick={() => formatField(field)}
                      className="adm-btn adm-btn-ghost adm-btn-sm"
                    >
                      Format JSON
                    </button>
                  </div>

                  {fieldError && (
                    <p style={{ color: "var(--adm-rose-text)", fontSize: 12, margin: "0 0 8px" }}>
                      {fieldError}
                    </p>
                  )}

                  <textarea
                    className={`${styles.codeEditor} ${!isValid ? styles.codeEditorError : ""}`}
                    style={{ minHeight: 160 }}
                    value={jsonFields[field]}
                    onChange={(e) =>
                      setJsonFields((prev) => ({ ...prev, [field]: e.target.value }))
                    }
                    spellCheck={false}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Save & Sync Status Strip */}
      <div className={styles.bottomStatusBar} style={{ marginTop: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className={`adm-dot ${hasJsonErrors ? "adm-dot-rose" : "adm-dot-emerald"}`} />
          <span
            className="adm-mono"
            style={{
              fontSize: 12,
              color: hasJsonErrors ? "var(--adm-rose-text)" : "var(--adm-text-2)",
            }}
          >
            {hasJsonErrors
              ? "Cannot save while Raw JSON contains syntax errors"
              : "All structured & JSON fields synchronized"}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Link href="/admin" className="adm-btn adm-btn-ghost adm-btn-sm">
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving || hasJsonErrors}
            className="adm-btn adm-btn-primary adm-btn-sm"
          >
            <MorphIcon icon={Save} size={13} />
            {saving ? "Saving..." : "Save Drop"}
          </button>
        </div>
      </div>

      {/* Broadcast Modal (.adm-modal-backdrop + .adm-modal) */}
      <AnimatePresence>
        {showBroadcastModal && (
          <div className="adm-modal-backdrop" role="presentation">
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="broadcast-modal-title"
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              className="adm-modal"
            >
              <div className={styles.modalHead}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <MorphIcon icon={Megaphone} size={15} style={{ color: "var(--adm-violet-text)" }} />
                  <h2
                    id="broadcast-modal-title"
                    className="adm-panel-title"
                    style={{ fontSize: 15 }}
                  >
                    Broadcast to Active Subscribers
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBroadcastModal(false)}
                  className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon"
                  aria-label="Close modal"
                >
                  <MorphIcon icon={X} size={14} />
                </button>
              </div>

              <div className={styles.modalBody}>
                <p style={{ fontSize: 13.5, color: "var(--adm-text-2)", margin: 0, lineHeight: 1.55 }}>
                  You are about to broadcast drop{" "}
                  <strong style={{ color: "var(--adm-text)" }}>&quot;{title}&quot;</strong> to all
                  active subscribers. Run a dry run check first to verify recipient count and email
                  preview.
                </p>

                {dryRunResult && (
                  <div
                    className={styles.insetBox}
                    style={{
                      borderColor: "var(--adm-border-focus)",
                      background: "var(--adm-violet-bg)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                      <span className="adm-badge adm-badge-violet">Dry Run Telemetry</span>
                      <span className="adm-mono" style={{ fontSize: 12, color: "var(--adm-text)" }}>
                        <strong>{dryRunResult.recipientCount}</strong> active subscriber(s) targeted
                      </span>
                    </div>
                    {dryRunResult.preview && (
                      <div style={{ fontSize: 12, color: "var(--adm-text-2)", lineHeight: 1.45 }}>
                        <p style={{ margin: "0 0 4px" }}>
                          <strong style={{ color: "var(--adm-text)" }}>Subject:</strong>{" "}
                          {dryRunResult.preview.subject}
                        </p>
                        <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                          <strong style={{ color: "var(--adm-text)" }}>Preview:</strong>{" "}
                          {dryRunResult.preview.text?.slice(0, 160)}...
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className={styles.modalFoot}>
                <button
                  type="button"
                  disabled={dryRunning || broadcasting}
                  onClick={runBroadcastDryRun}
                  className="adm-btn adm-btn-ghost adm-btn-sm"
                >
                  {dryRunning ? "Checking..." : "1. Run Dry Run Check"}
                </button>

                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setShowBroadcastModal(false)}
                    className="adm-btn adm-btn-ghost adm-btn-sm"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={broadcasting}
                    onClick={executeBroadcastLive}
                    className="adm-btn adm-btn-primary adm-btn-sm"
                  >
                    {broadcasting ? "Broadcasting..." : "2. Confirm & Send Live"}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </form>
  );
}
