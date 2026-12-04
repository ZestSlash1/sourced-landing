"use client";

import React, { useId } from "react";
import { motion } from "framer-motion";

const SPRING_SNAPPY = { type: "spring" as const, stiffness: 520, damping: 32, mass: 0.7 };
const SPRING_DETENT = { type: "spring" as const, stiffness: 600, damping: 28 };

export interface TactileSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  accent?: "violet" | "emerald" | "lime";
  size?: "sm" | "md";
  id?: string;
}

const SWITCH_ACCENTS = {
  violet: {
    track: "var(--adm-violet, #7C3AED)",
    border: "var(--adm-violet, #7C3AED)",
  },
  emerald: {
    track: "var(--adm-emerald, #10B981)",
    border: "var(--adm-emerald, #10B981)",
  },
  lime: {
    track: "var(--adm-emerald, #10B981)",
    border: "var(--adm-emerald, #10B981)",
  },
};

export function TactileSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  accent = "violet",
  size = "md",
  id,
}: TactileSwitchProps) {
  const autoId = useId();
  const controlId = id ?? autoId;
  const dims = size === "sm" ? { w: 40, h: 22, thumb: 16, pad: 3 } : { w: 48, h: 26, thumb: 20, pad: 3 };
  const travel = dims.w - dims.thumb - dims.pad * 2;
  const palette = SWITCH_ACCENTS[accent];

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <motion.button
        id={controlId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label ?? "Toggle"}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        whileTap={disabled ? undefined : { scale: 0.94 }}
        transition={SPRING_DETENT}
        style={{
          position: "relative",
          width: dims.w,
          height: dims.h,
          padding: dims.pad,
          borderRadius: 999,
          border: checked
            ? `1px solid ${palette.border}`
            : "1px solid var(--adm-border-strong, rgba(255, 255, 255, 0.13))",
          background: checked
            ? palette.track
            : "var(--adm-track, rgba(255, 255, 255, 0.06))",
          boxShadow: "var(--adm-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.25))",
          cursor: disabled ? "not-allowed" : "pointer",
          display: "flex",
          alignItems: "center",
          flexShrink: 0,
          outline: "none",
          transition: "background 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease",
        }}
      >
        <motion.span
          animate={{ x: checked ? travel : 0 }}
          transition={SPRING_SNAPPY}
          style={{
            width: dims.thumb,
            height: dims.thumb,
            borderRadius: "50%",
            background: "#FFFFFF",
            boxShadow: "0 1px 3px rgba(0, 0, 0, 0.28)",
            display: "block",
          }}
        />
      </motion.button>
      {(label || description) && (
        <label
          htmlFor={controlId}
          style={{
            display: "flex",
            flexDirection: "column",
            cursor: disabled ? "not-allowed" : "pointer",
            userSelect: "none",
          }}
        >
          {label && (
            <span style={{ fontSize: 13, fontWeight: 500, color: "var(--adm-text, #F4F5F8)" }}>
              {label}
            </span>
          )}
          {description && (
            <span style={{ fontSize: 11.5, color: "var(--adm-text-2, #9EA4B8)" }}>
              {description}
            </span>
          )}
        </label>
      )}
    </div>
  );
}

export interface TactileSegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface TactileSegmentedProps<T extends string> {
  options: ReadonlyArray<TactileSegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  size?: "sm" | "md";
}

export function TactileSegmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = "Options",
  size = "sm",
}: TactileSegmentedProps<T>) {
  const groupId = useId();
  const padY = size === "sm" ? 5 : 7;
  const padX = size === "sm" ? 11 : 14;
  const fontSize = size === "sm" ? 12 : 13;

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 2,
        padding: 3,
        borderRadius: 10,
        background: "var(--adm-input, #0B0D14)",
        border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
      }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <motion.button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            whileTap={{ scale: 0.96 }}
            style={{
              position: "relative",
              padding: `${padY}px ${padX}px`,
              borderRadius: 7,
              border: "none",
              background: "transparent",
              color: active ? "var(--adm-text, #F4F5F8)" : "var(--adm-text-2, #9EA4B8)",
              fontSize,
              fontWeight: active ? 600 : 500,
              cursor: "pointer",
              outline: "none",
              zIndex: 1,
              transition: "color 0.16s ease",
              whiteSpace: "nowrap",
            }}
          >
            {active && (
              <motion.span
                layoutId={`tactile-seg-${groupId}`}
                transition={SPRING_SNAPPY}
                style={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: 7,
                  background: "var(--adm-elevated, #151822)",
                  border: "1px solid var(--adm-border-strong, rgba(255, 255, 255, 0.13))",
                  boxShadow: "var(--adm-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.25))",
                  zIndex: -1,
                }}
              />
            )}
            {opt.label}
          </motion.button>
        );
      })}
    </div>
  );
}

export interface TactileSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  label?: string;
  unit?: string;
}

export function TactileSlider({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  label,
  unit = "",
}: TactileSliderProps) {
  const pct = max === min ? 0 : Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 150 }}>
      {label && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 500, color: "var(--adm-text-2, #9EA4B8)" }}>
            {label}
          </span>
          <span
            className="mono"
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: "var(--adm-violet-text, #C4B5FD)",
              background: "var(--adm-violet-bg, rgba(124, 58, 237, 0.12))",
              border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
              padding: "1px 7px",
              borderRadius: 999,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {value}
            {unit}
          </span>
        </div>
      )}
      <div style={{ position: "relative", height: 22, display: "flex", alignItems: "center" }}>
        <div
          style={{
            position: "relative",
            width: "100%",
            height: 6,
            borderRadius: 999,
            background: "var(--adm-track, rgba(255, 255, 255, 0.06))",
            border: "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: "100%",
              background: "var(--adm-violet, #7C3AED)",
              borderRadius: 999,
              transition: "width 0.08s ease-out",
            }}
          />
        </div>
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            left: `calc(${pct}% - 8px)`,
            width: 16,
            height: 16,
            borderRadius: "50%",
            background: "#FFFFFF",
            border: "2px solid var(--adm-violet, #7C3AED)",
            boxShadow: "var(--adm-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.25))",
            pointerEvents: "none",
            transition: "left 0.08s ease-out",
          }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label ?? "Slider"}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            opacity: 0,
            cursor: "pointer",
            margin: 0,
          }}
        />
      </div>
    </div>
  );
}

export interface TactileButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "ghost";
  children: React.ReactNode;
}

export function TactileButton({
  variant = "primary",
  children,
  style,
  disabled,
  ...rest
}: TactileButtonProps) {
  const isPrimary = variant === "primary";
  return (
    <motion.button
      whileTap={disabled ? undefined : { scale: 0.96, y: 1 }}
      whileHover={disabled ? undefined : { y: -1 }}
      transition={SPRING_DETENT}
      disabled={disabled}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 7,
        padding: "8px 15px",
        borderRadius: 10,
        fontSize: 13,
        fontWeight: 600,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.55 : 1,
        border: isPrimary
          ? "1px solid var(--adm-violet, #7C3AED)"
          : "1px solid var(--adm-border, rgba(255, 255, 255, 0.08))",
        background: isPrimary
          ? "var(--adm-violet, #7C3AED)"
          : "var(--adm-elevated, #151822)",
        color: isPrimary ? "#FFFFFF" : "var(--adm-text, #F4F5F8)",
        boxShadow: "var(--adm-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.25))",
        ...style,
      }}
      {...(rest as Record<string, unknown>)}
    >
      {children}
    </motion.button>
  );
}
