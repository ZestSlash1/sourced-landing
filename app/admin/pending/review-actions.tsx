"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { MorphIcon } from "morphicons/react";
import { AlertTriangle, Check, X } from "lucide";

export default function ReviewActions({
  ideaId,
  hasCloseCompetitor,
  onStatusChange,
}: {
  ideaId: string;
  hasCloseCompetitor?: boolean;
  onStatusChange?: (status: "published" | "draft") => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [showCompetitorConfirm, setShowCompetitorConfirm] = useState(false);
  const [optimisticStatus, setOptimisticStatus] = useState<
    "idle" | "approving" | "rejecting" | "published" | "draft" | "error"
  >("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function executeSetStatus(status: "published" | "draft") {
    setBusy(true);
    setErrorMsg(null);
    setOptimisticStatus(status === "published" ? "approving" : "rejecting");

    try {
      const res = await fetch(`/api/admin/ideas/${ideaId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }

      setOptimisticStatus(status);
      onStatusChange?.(status);
      setShowCompetitorConfirm(false);
      router.refresh();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update status");
      setOptimisticStatus("error");
      setBusy(false);
    }
  }

  function handleApproveClick() {
    if (hasCloseCompetitor) {
      setShowCompetitorConfirm(true);
      return;
    }
    executeSetStatus("published");
  }

  if (optimisticStatus === "published") {
    return (
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <span className="adm-badge adm-badge-emerald" style={{ height: 28, padding: "0 10px", fontSize: 12 }}>
          <MorphIcon icon={Check} size={13} />
          Approved &amp; Published Live
        </span>
      </div>
    );
  }

  if (optimisticStatus === "draft") {
    return (
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <span className="adm-badge adm-badge-neutral" style={{ height: 28, padding: "0 10px", fontSize: 12 }}>
          <MorphIcon icon={Check} size={13} />
          Rejected &amp; Saved as Draft
        </span>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <AnimatePresence>
        {showCompetitorConfirm && (
          <motion.div
            initial={{ opacity: 0, y: -6, height: 0 }}
            animate={{ opacity: 1, y: 0, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            style={{
              padding: "12px 14px",
              background: "var(--adm-rose-bg)",
              border: "1px solid rgba(244, 63, 94, 0.32)",
              borderRadius: "var(--adm-r-md)",
            }}
          >
            <p
              style={{
                margin: "0 0 10px",
                fontSize: 12.5,
                fontWeight: 600,
                color: "var(--adm-rose-text)",
                display: "flex",
                alignItems: "center",
                gap: 7,
              }}
            >
              <MorphIcon icon={AlertTriangle} size={14} />
              Close competitor flagged by web search. Are you sure you want to publish this drop?
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => executeSetStatus("published")}
                className="adm-btn adm-btn-danger adm-btn-sm"
              >
                {busy && optimisticStatus === "approving" ? "Publishing..." : "Confirm Publish Anyway"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowCompetitorConfirm(false)}
                className="adm-btn adm-btn-ghost adm-btn-sm"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          disabled={busy}
          onClick={() => executeSetStatus("draft")}
          className="adm-btn adm-btn-danger adm-btn-sm"
        >
          <MorphIcon icon={X} size={13} />
          {busy && optimisticStatus === "rejecting" ? "Rejecting..." : "Reject"}
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={handleApproveClick}
          className="adm-btn adm-btn-primary adm-btn-sm"
        >
          <MorphIcon icon={Check} size={13} />
          {busy && optimisticStatus === "approving" ? "Publishing..." : "Approve & Publish"}
        </button>
      </div>

      {errorMsg && (
        <p style={{ color: "var(--adm-rose-text)", fontSize: 12, margin: 0, textAlign: "right" }}>
          {errorMsg}
        </p>
      )}
    </div>
  );
}
