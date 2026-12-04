"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { MorphIcon } from "morphicons/react";
import { RefreshCw } from "lucide";
import type { CompetitiveLandscape } from "@/types/idea-drop";

const VERDICT_META: Record<
  CompetitiveLandscape["verdict"],
  { label: string; badgeClass: string; dotClass: string; surfaceBg: string; borderColor: string }
> = {
  no_direct_competitor: {
    label: "No direct competitor found",
    badgeClass: "adm-badge adm-badge-emerald",
    dotClass: "adm-dot adm-dot-emerald",
    surfaceBg: "rgba(16, 185, 129, 0.05)",
    borderColor: "rgba(16, 185, 129, 0.22)",
  },
  partial_overlap: {
    label: "Partial overlap detected",
    badgeClass: "adm-badge adm-badge-amber",
    dotClass: "adm-dot adm-dot-amber",
    surfaceBg: "rgba(245, 158, 11, 0.05)",
    borderColor: "rgba(245, 158, 11, 0.24)",
  },
  close_competitor_exists: {
    label: "Close competitor exists",
    badgeClass: "adm-badge adm-badge-rose",
    dotClass: "adm-dot adm-dot-rose",
    surfaceBg: "rgba(244, 63, 94, 0.06)",
    borderColor: "rgba(244, 63, 94, 0.26)",
  },
};

/**
 * Admin-facing surfacing of the competitive gap check (Part A4 companion).
 * Advisory only: a close_competitor_exists verdict doesn't block the Approve
 * button, it's displayed prominently so the admin makes the call explicitly.
 */
export default function CompetitiveLandscapePanel({
  ideaId,
  landscape,
}: {
  ideaId: string;
  landscape: CompetitiveLandscape | null | undefined;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function recheck() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/ideas/${ideaId}/recheck-competitive`, { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Re-check failed (${res.status})`);
      }
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Re-check failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          marginBottom: 8,
        }}
      >
        <span
          className="adm-mono"
          style={{
            fontSize: 11,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            color: "var(--adm-text-3)",
            fontWeight: 500,
          }}
        >
          Competitive Landscape Check
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={recheck}
          className="adm-btn adm-btn-ghost adm-btn-sm"
        >
          <MorphIcon icon={RefreshCw} size={12} />
          {busy ? "Checking..." : landscape ? "Re-run Check" : "Run Live Check"}
        </button>
      </div>

      <AnimatePresence mode="wait">
        {landscape ? (
          <motion.div
            key="landscape"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            style={{
              border: `1px solid ${VERDICT_META[landscape.verdict].borderColor}`,
              borderRadius: "var(--adm-r-md)",
              padding: "12px 14px",
              background: VERDICT_META[landscape.verdict].surfaceBg,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: landscape.existingSolutions?.length ? 10 : 6,
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <span className={VERDICT_META[landscape.verdict].badgeClass}>
                <span className={VERDICT_META[landscape.verdict].dotClass} />
                {VERDICT_META[landscape.verdict].label}
              </span>
              <span className="adm-mono" style={{ fontSize: 11, color: "var(--adm-text-3)" }}>
                Checked {new Date(landscape.checkedAt).toLocaleDateString()}
              </span>
            </div>

            {landscape.existingSolutions && landscape.existingSolutions.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <div
                  className="adm-mono"
                  style={{
                    fontSize: 10.5,
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--adm-text-3)",
                    marginBottom: 5,
                  }}
                >
                  Identified Overlapping Solutions
                </div>
                <ul
                  style={{
                    margin: 0,
                    paddingLeft: 16,
                    fontSize: 12.5,
                    color: "var(--adm-text-2)",
                    lineHeight: 1.5,
                  }}
                >
                  {landscape.existingSolutions.map((s) => (
                    <li key={s.url || s.name} style={{ marginBottom: 4 }}>
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          fontWeight: 600,
                          color: "var(--adm-text)",
                          textDecoration: "underline",
                          textUnderlineOffset: 3,
                        }}
                      >
                        {s.name}
                      </a>
                      {" — "}
                      <span>{s.gap}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="adm-mono" style={{ margin: 0, fontSize: 11, color: "var(--adm-text-3)" }}>
              Query: &quot;{landscape.searchQueryUsed}&quot;
            </p>
          </motion.div>
        ) : (
          <motion.p
            key="empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
              fontSize: 12.5,
              color: "var(--adm-text-2)",
              margin: 0,
              padding: "10px 12px",
              borderRadius: "var(--adm-r-md)",
              background: "var(--adm-input)",
              border: "1px dashed var(--adm-border-strong)",
            }}
          >
            No competitive search record on file. Search may have timed out or was unseeded at draft time.
          </motion.p>
        )}
      </AnimatePresence>

      {error && (
        <p style={{ color: "var(--adm-rose-text)", fontSize: 12, margin: "6px 0 0" }}>
          {error}
        </p>
      )}
    </div>
  );
}
