"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { MorphIcon, type IconInput } from "morphicons/react";
import {
  ArrowUpRight,
  BarChart3,
  Bot,
  Inbox,
  Layers,
  Megaphone,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Send,
  Server,
  Sparkles,
  Sun,
} from "lucide";
import "./admin-v2.css";
import SignOutButton from "./sign-out-button";
import CommandPalette from "./command-palette";
import {
  PipelineCommandDrawer,
  PipelineProvider,
  PipelineStatusTrigger,
} from "./pipeline-banner";

export type AdminNavHref =
  | "/admin"
  | "/admin/pending"
  | "/admin/analytics"
  | "/admin/team"
  | "/admin/telegram"
  | "/admin/outreach"
  | "/admin/oracle";

interface NavItem {
  href: AdminNavHref;
  label: string;
  icon: IconInput;
  liveDot?: boolean;
}

const NAV_GROUPS: ReadonlyArray<{ group: string; items: ReadonlyArray<NavItem> }> = [
  {
    group: "WORKSPACE",
    items: [
      { href: "/admin", label: "Drops", icon: Layers },
      { href: "/admin/pending", label: "Pending", icon: Inbox },
    ],
  },
  {
    group: "INTELLIGENCE",
    items: [
      { href: "/admin/analytics", label: "Analytics", icon: BarChart3, liveDot: true },
      { href: "/admin/team", label: "Agent Crew", icon: Bot },
      { href: "/admin/telegram", label: "Telegram Studio", icon: Send },
      { href: "/admin/outreach", label: "Outreach Team", icon: Megaphone },
    ],
  },
  {
    group: "INFRASTRUCTURE",
    items: [{ href: "/admin/oracle", label: "Oracle Host", icon: Server }],
  },
];

const ROUTE_LABELS: Record<AdminNavHref, string> = {
  "/admin": "Drops",
  "/admin/pending": "Pending",
  "/admin/analytics": "Analytics",
  "/admin/team": "Agent Crew",
  "/admin/telegram": "Telegram Studio",
  "/admin/outreach": "Outreach Team",
  "/admin/oracle": "Oracle Host",
};

const SIDEBAR_STORAGE_KEY = "sourced.admin.sidebar.collapsed";
const THEME_STORAGE_KEY = "sourced.admin.theme";

export interface AdminShellProps {
  active: AdminNavHref;
  children: ReactNode;
  pendingCount?: number;
  pageTitle?: string;
  actions?: ReactNode;
}

/**
 * Shared workspace chrome for every signed-in /admin route:
 * Obsidian Precision collapsible rail, 48px utility topbar, ⌘K command palette,
 * and slide-over Ingest Pipeline Command Drawer.
 */
export default function AdminShell({
  active,
  children,
  pendingCount,
  pageTitle,
  actions,
}: AdminShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === "1") setCollapsed(true);
      const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  }, []);

  const toggleSidebar = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (mobileOpen && e.key === "Escape") {
        setMobileOpen(false);
        return;
      }

      if (e.key === "[" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target?.isContentEditable
        ) {
          return;
        }
        e.preventDefault();
        toggleSidebar();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen, toggleSidebar]);

  const breadcrumbLabel = pageTitle ?? ROUTE_LABELS[active] ?? "Console";

  return (
    <PipelineProvider>
      <div className="adm-root adm-workspace" data-adm-theme={theme}>
        {mobileOpen && (
          <div
            className="adm-sidebar-backdrop"
            role="presentation"
            onClick={() => setMobileOpen(false)}
          />
        )}

        <aside
          className={`adm-sidebar ${collapsed ? "is-collapsed" : ""} ${
            mobileOpen ? "is-mobile-open" : ""
          }`}
          aria-label="Admin navigation"
        >
          {/* Sidebar Header */}
          <div className="adm-sidebar-head">
            <Link
              href="/admin"
              className="adm-brand"
              onClick={() => setMobileOpen(false)}
            >
              <span className="adm-brand-mark">
                <MorphIcon icon={Sparkles} size={14} strokeWidth={2} />
              </span>
              <span className="adm-brand-text">SOURCED</span>
              <span className="adm-brand-pill">OPS</span>
            </Link>

            <button
              type="button"
              className="adm-collapse-btn"
              onClick={toggleSidebar}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar [" : "Collapse sidebar ["}
            >
              <MorphIcon
                icon={collapsed ? PanelLeftOpen : PanelLeftClose}
                size={15}
                strokeWidth={1.85}
              />
            </button>
          </div>

          {/* Grouped Navigation */}
          <nav className="adm-nav-scroll" aria-label="Workspace sections">
            {NAV_GROUPS.map((section) => (
              <div key={section.group} className="adm-nav-group">
                <div className="adm-nav-group-label">{section.group}</div>
                {section.items.map((item) => {
                  const isActive = item.href === active;
                  const showPendingBadge =
                    item.href === "/admin/pending" &&
                    typeof pendingCount === "number" &&
                    pendingCount > 0;

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`adm-nav-item ${isActive ? "is-active" : ""}`}
                      title={collapsed ? item.label : undefined}
                      onClick={() => setMobileOpen(false)}
                    >
                      <span className="adm-nav-icon">
                        <MorphIcon icon={item.icon} size={16} strokeWidth={1.85} />
                      </span>
                      <span className="adm-nav-label">{item.label}</span>

                      {showPendingBadge && (
                        <span className="adm-nav-trailing">
                          <span className="adm-badge adm-badge-amber">{pendingCount}</span>
                        </span>
                      )}

                      {item.liveDot && (
                        <span className="adm-nav-trailing">
                          <span
                            className="adm-dot adm-dot-emerald is-pulsing"
                            aria-label="Live telemetry"
                          />
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Sidebar Footer */}
          <div className="adm-sidebar-footer">
            <PipelineStatusTrigger
              variant="sidebar"
              collapsed={collapsed}
              onClick={() => {
                setMobileOpen(false);
                setPipelineOpen(true);
              }}
            />

            <div className="adm-sidebar-links">
              <Link
                href="/feed"
                target="_blank"
                rel="noreferrer"
                className="adm-sidebar-ext"
                title="Open live subscriber feed"
              >
                <span className="adm-sidebar-ext-label">Live Feed</span>
                <MorphIcon icon={ArrowUpRight} size={13} style={{ color: "var(--adm-text-3)" }} />
              </Link>
              <Link
                href="/"
                target="_blank"
                rel="noreferrer"
                className="adm-sidebar-ext"
                title="Open public landing page"
              >
                <span className="adm-sidebar-ext-label">Landing</span>
                <MorphIcon icon={ArrowUpRight} size={13} style={{ color: "var(--adm-text-3)" }} />
              </Link>
            </div>

            <SignOutButton />
          </div>
        </aside>

        {/* Main Column */}
        <div className="adm-main-col">
          <header className="adm-topbar">
            <div className="adm-topbar-left">
              <button
                type="button"
                className="adm-mobile-menu-btn"
                aria-label="Open navigation menu"
                aria-expanded={mobileOpen}
                onClick={() => setMobileOpen(true)}
              >
                <MorphIcon icon={Menu} size={16} />
              </button>

              <nav className="adm-breadcrumb" aria-label="Breadcrumb">
                <Link href="/admin" className="adm-breadcrumb-root">
                  Admin
                </Link>
                <span className="adm-breadcrumb-sep">/</span>
                <span className="adm-breadcrumb-current">{breadcrumbLabel}</span>
              </nav>
            </div>

            <div className="adm-topbar-right">
              <button
                type="button"
                className="adm-cmdk-trigger"
                onClick={() => setCmdkOpen(true)}
                aria-label="Open command palette"
              >
                <MorphIcon icon={Search} size={13} style={{ color: "var(--adm-text-3)" }} />
                <span className="adm-cmdk-trigger-label">Command…</span>
                <kbd className="adm-kbd">⌘K</kbd>
              </button>

              <PipelineStatusTrigger
                variant="topbar"
                onClick={() => setPipelineOpen(true)}
              />

              <button
                type="button"
                className="adm-theme-toggle"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              >
                <MorphIcon icon={theme === "dark" ? Sun : Moon} size={14} strokeWidth={1.85} />
              </button>

              {actions}
            </div>
          </header>

          <main className="adm-content">{children}</main>
        </div>

        <CommandPalette
          open={cmdkOpen}
          onOpen={() => setCmdkOpen(true)}
          onClose={() => setCmdkOpen(false)}
          onOpenPipeline={() => setPipelineOpen(true)}
          onToggleSidebar={toggleSidebar}
          onToggleTheme={toggleTheme}
        />

        <PipelineCommandDrawer open={pipelineOpen} onOpenChange={setPipelineOpen} />
      </div>
    </PipelineProvider>
  );
}
