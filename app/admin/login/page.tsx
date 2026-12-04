"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import "../admin-v2.css";

function ArrowRightIcon() {
  return (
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
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function XIcon() {
  return (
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
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

/**
 * Single-admin operations portal.
 * Authenticates against the `admins` allowlist via requireAdmin() once redirected to /admin.
 */
export default function AdminLoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [currentEmail, setCurrentEmail] = useState<string | null>(null);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user?.email) {
        setCurrentEmail(user.email);
      }
    });
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const supabase = getSupabaseBrowserClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    setLoading(false);

    if (signInError) {
      setError(signInError.message);
      return;
    }

    window.location.href = "/admin";
  }

  async function handleSignOut() {
    const supabase = getSupabaseBrowserClient();
    await supabase.auth.signOut();
    setCurrentEmail(null);
  }

  return (
    <main
      className="adm-root"
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--adm-canvas)",
        padding: "24px",
      }}
    >
      <motion.form
        onSubmit={handleSubmit}
        className="adm-card"
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 400,
          padding: "28px 28px 24px",
          background: "var(--adm-surface)",
          border: "1px solid var(--adm-border)",
          borderRadius: "var(--adm-r-xl)",
          boxShadow: "var(--adm-shadow-sm)",
        }}
        initial={{ opacity: 0, y: 12 }}
        animate={
          error
            ? { opacity: 1, y: 0, x: [0, -6, 6, -4, 4, 0] }
            : { opacity: 1, y: 0 }
        }
        transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
      >
        {/* Top brand header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            paddingBottom: 18,
            marginBottom: 20,
            borderBottom: "1px solid var(--adm-border)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <span className="adm-brand-mark" aria-hidden="true">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="9" opacity="0.4" />
                <circle cx="12" cy="12" r="2.5" fill="currentColor" />
                <line x1="12" y1="12" x2="18.5" y2="5.5" />
              </svg>
            </span>
            <span className="adm-brand-text">SOURCED</span>
            <span className="adm-brand-pill">OPS</span>
          </div>

          <span className="adm-mono adm-subtle" style={{ fontSize: 10.5, letterSpacing: "0.06em" }}>
            ALLOWLIST
          </span>
        </div>

        <div style={{ marginBottom: 20 }}>
          <h1
            className="adm-display"
            style={{
              fontSize: 20,
              fontWeight: 600,
              letterSpacing: "-0.025em",
              color: "var(--adm-text)",
              margin: "0 0 4px",
            }}
          >
            Operations Gateway
          </h1>
          <p className="adm-muted" style={{ fontSize: 13, margin: 0 }}>
            Sign in with your verified administrator credentials.
          </p>
        </div>

        {/* Active Session Callout */}
        {currentEmail && (
          <div
            style={{
              padding: "12px",
              background: "var(--adm-rail)",
              border: "1px solid var(--adm-border-strong)",
              borderRadius: "var(--adm-r-md)",
              marginBottom: 18,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                <span className="adm-dot adm-dot-emerald is-pulsing" aria-hidden="true" />
                <span
                  className="adm-mono"
                  style={{
                    fontSize: 11.5,
                    color: "var(--adm-text)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={currentEmail}
                >
                  {currentEmail}
                </span>
              </div>
              <span className="adm-badge adm-badge-emerald">Active</span>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={() => {
                  window.location.href = "/admin";
                }}
                className="adm-btn adm-btn-primary adm-btn-sm"
                style={{ flex: 1 }}
              >
                <span>Open Dashboard</span>
                <ArrowRightIcon />
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="adm-btn adm-btn-ghost adm-btn-sm"
              >
                Sign out
              </button>
            </div>
          </div>
        )}

        {/* Email Field */}
        <div style={{ marginBottom: 14 }}>
          <label
            htmlFor="adm-login-email"
            className="adm-mono adm-muted"
            style={{
              display: "block",
              fontSize: 11,
              fontWeight: 500,
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              marginBottom: 6,
            }}
          >
            Email
          </label>
          <input
            id="adm-login-email"
            type="email"
            required
            autoComplete="email"
            placeholder="admin@getsourced.dev"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="adm-input adm-mono"
            style={{ width: "100%", height: 36 }}
          />
        </div>

        {/* Password Field */}
        <div style={{ marginBottom: 18 }}>
          <label
            htmlFor="adm-login-password"
            className="adm-mono adm-muted"
            style={{
              display: "block",
              fontSize: 11,
              fontWeight: 500,
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              marginBottom: 6,
            }}
          >
            Password
          </label>
          <input
            id="adm-login-password"
            type="password"
            required
            autoComplete="current-password"
            placeholder="••••••••••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="adm-input adm-mono"
            style={{ width: "100%", height: 36 }}
          />
        </div>

        {error && (
          <div
            role="alert"
            className="adm-mono"
            style={{
              fontSize: 12,
              color: "var(--adm-rose-text)",
              background: "var(--adm-rose-bg)",
              border: "1px solid rgba(244, 63, 94, 0.3)",
              borderRadius: "var(--adm-r-sm)",
              padding: "9px 11px",
              marginBottom: 16,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span style={{ color: "var(--adm-rose)", display: "inline-flex", flexShrink: 0 }}>
              <XIcon />
            </span>
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="adm-btn adm-btn-primary"
          style={{ width: "100%", height: 36, fontWeight: 600 }}
        >
          {loading ? (
            <>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                aria-hidden="true"
              >
                <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round">
                  <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from="0 12 12"
                    to="360 12 12"
                    dur="0.75s"
                    repeatCount="indefinite"
                  />
                </path>
              </svg>
              <span>Authenticating…</span>
            </>
          ) : (
            <>
              <span>Authenticate Clearance</span>
              <ArrowRightIcon />
            </>
          )}
        </button>

        <div
          className="adm-mono adm-subtle"
          style={{
            marginTop: 18,
            paddingTop: 14,
            borderTop: "1px solid var(--adm-border)",
            fontSize: 10.5,
            textAlign: "center",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
          }}
        >
          <span className="adm-dot adm-dot-emerald" aria-hidden="true" />
          <span>Single-Admin Allowlist Protected</span>
        </div>
      </motion.form>
    </main>
  );
}
