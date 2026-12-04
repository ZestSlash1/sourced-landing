"use client";

import { MorphIcon } from "morphicons/react";
import type { IconNode } from "lucide";
import { motion, type Variants } from "framer-motion";
import type { ACCENTS } from "./accents";

export const statCardVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] },
  },
};

const OBSIDIAN_ACCENTS: Record<
  keyof typeof ACCENTS,
  { color: string; dotClass: string; dotStyle?: React.CSSProperties; badgeClass: string }
> = {
  violet: {
    color: "var(--adm-violet-soft, #A78BFA)",
    dotClass: "adm-dot adm-dot-violet",
    badgeClass: "adm-badge adm-badge-violet",
  },
  sky: {
    color: "var(--adm-sky, #38BDF8)",
    dotClass: "adm-dot",
    dotStyle: {
      background: "var(--adm-sky, #38BDF8)",
      boxShadow: "0 0 8px rgba(56, 189, 248, 0.65)",
    },
    badgeClass: "adm-badge adm-badge-sky",
  },
  sun: {
    color: "var(--adm-amber, #F59E0B)",
    dotClass: "adm-dot adm-dot-amber",
    badgeClass: "adm-badge adm-badge-amber",
  },
  coral: {
    color: "var(--adm-rose, #F43F5E)",
    dotClass: "adm-dot adm-dot-rose",
    badgeClass: "adm-badge adm-badge-rose",
  },
};

export function StatCard({
  icon,
  accent,
  label,
  value,
  trend,
}: {
  icon: IconNode;
  accent: keyof typeof ACCENTS;
  label: string;
  value: string;
  trend?: string;
}) {
  const palette = OBSIDIAN_ACCENTS[accent];

  return (
    <motion.div variants={statCardVariants} className="adm-kpi-card">
      <div className="adm-kpi-label">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              color: palette.color,
              display: "inline-flex",
              alignItems: "center",
              flexShrink: 0,
            }}
          >
            <MorphIcon icon={icon} size={13} />
          </span>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {label}
          </span>
        </span>
        {trend ? (
          <span className={palette.badgeClass}>{trend}</span>
        ) : (
          <span className={palette.dotClass} style={palette.dotStyle} aria-hidden="true" />
        )}
      </div>

      <div className="adm-kpi-value">{value}</div>
    </motion.div>
  );
}
