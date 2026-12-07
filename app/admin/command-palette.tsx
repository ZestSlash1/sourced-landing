"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MorphIcon, type IconInput } from "morphicons/react";
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Bot,
  Inbox,
  Layers,
  Megaphone,
  PanelLeft,
  Search,
  Send,
  Server,
  Sun,
} from "lucide";

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpen?: () => void;
  onOpenPipeline: () => void;
  onToggleSidebar: () => void;
  onToggleTheme?: () => void;
}

interface PaletteItem {
  id: string;
  group: "Navigate" | "Actions";
  label: string;
  meta: string;
  keywords: string;
  icon: IconInput;
  run: () => void;
}

function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const text = target.toLowerCase();
  const idx = text.indexOf(q);
  if (idx !== -1) return idx === 0 ? 100 : 60 - Math.min(idx, 40);

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < text.length && qi < q.length; ti++) {
    if (text[ti] === q[qi]) {
      qi++;
      consecutive++;
      score += 2 + consecutive;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : 0;
}

export default function CommandPalette({
  open,
  onClose,
  onOpen,
  onOpenPipeline,
  onToggleSidebar,
  onToggleTheme,
}: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const items = useMemo<PaletteItem[]>(
    () => [
      {
        id: "nav-drops",
        group: "Navigate",
        label: "Overview & Drops",
        meta: "/admin",
        keywords: "overview drops ideas home directory dashboard",
        icon: Layers,
        run: () => {
          onClose();
          router.push("/admin");
        },
      },
      {
        id: "nav-pending",
        group: "Navigate",
        label: "Pending Queue",
        meta: "/admin/pending",
        keywords: "pending review queue triage approve reject",
        icon: Inbox,
        run: () => {
          onClose();
          router.push("/admin/pending");
        },
      },
      {
        id: "nav-analytics",
        group: "Navigate",
        label: "Analytics & Live Globe",
        meta: "/admin/analytics",
        keywords: "analytics globe live map visitors pipeline runs telemetry",
        icon: BarChart3,
        run: () => {
          onClose();
          router.push("/admin/analytics");
        },
      },
      {
        id: "nav-team",
        group: "Navigate",
        label: "Agent Crew",
        meta: "/admin/team",
        keywords: "agent crew autopilot telegram scout triage arbiter architect",
        icon: Bot,
        run: () => {
          onClose();
          router.push("/admin/team");
        },
      },
      {
        id: "nav-telegram",
        group: "Navigate",
        label: "Telegram Studio",
        meta: "/admin/telegram",
        keywords: "telegram studio publish broadcast channel bot review preview",
        icon: Send,
        run: () => {
          onClose();
          router.push("/admin/telegram");
        },
      },
      {
        id: "nav-outreach",
        group: "Navigate",
        label: "Outreach Team",
        meta: "/admin/outreach",
        keywords: "outreach social media queue x twitter linkedin bluesky devto email strategist pulse dispatcher analyst utm pause",
        icon: Megaphone,
        run: () => {
          onClose();
          router.push("/admin/outreach");
        },
      },
      {
        id: "nav-oracle",
        group: "Navigate",
        label: "Oracle Host",
        meta: "/admin/oracle",
        keywords: "oracle host falcon server pm2 docker systemd ollama",
        icon: Server,
        run: () => {
          onClose();
          router.push("/admin/oracle");
        },
      },
      {
        id: "act-pipeline",
        group: "Actions",
        label: "Open Pipeline Controls",
        meta: "Drawer",
        keywords: "pipeline poll draft run cancel sources flow",
        icon: Activity,
        run: () => {
          onClose();
          onOpenPipeline();
        },
      },
      {
        id: "act-sidebar",
        group: "Actions",
        label: "Toggle Sidebar",
        meta: "[",
        keywords: "sidebar collapse expand rail navigation",
        icon: PanelLeft,
        run: () => {
          onClose();
          onToggleSidebar();
        },
      },
      {
        id: "act-theme",
        group: "Actions",
        label: "Toggle Light / Dark Theme",
        meta: "Theme",
        keywords: "theme light dark appearance mode sun moon",
        icon: Sun,
        run: () => {
          onClose();
          onToggleTheme?.();
        },
      },
      {
        id: "act-feed",
        group: "Actions",
        label: "Open Live Feed",
        meta: "/feed ↗",
        keywords: "live feed subscriber public drops",
        icon: ArrowUpRight,
        run: () => {
          onClose();
          window.open("/feed", "_blank", "noopener,noreferrer");
        },
      },
      {
        id: "act-landing",
        group: "Actions",
        label: "Open Landing",
        meta: "/ ↗",
        keywords: "landing homepage public marketing site",
        icon: ArrowUpRight,
        run: () => {
          onClose();
          window.open("/", "_blank", "noopener,noreferrer");
        },
      },
    ],
    [onClose, onOpenPipeline, onToggleSidebar, onToggleTheme, router],
  );

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return items;
    return items
      .map((item) => ({
        item,
        score: fuzzyScore(q, `${item.label} ${item.meta} ${item.keywords} ${item.group}`),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);
  }, [items, query]);

  const grouped = useMemo(() => {
    const groups: Array<{ group: PaletteItem["group"]; entries: Array<{ item: PaletteItem; flatIndex: number }> }> = [];
    const navEntries: Array<{ item: PaletteItem; flatIndex: number }> = [];
    const actionEntries: Array<{ item: PaletteItem; flatIndex: number }> = [];

    filtered.forEach((item, flatIndex) => {
      if (item.group === "Navigate") navEntries.push({ item, flatIndex });
      else actionEntries.push({ item, flatIndex });
    });

    if (navEntries.length > 0) groups.push({ group: "Navigate", entries: navEntries });
    if (actionEntries.length > 0) groups.push({ group: "Actions", entries: actionEntries });
    return groups;
  }, [filtered]);

  useEffect(() => {
    function handleGlobalKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) {
          onClose();
        } else {
          onOpen?.();
        }
        return;
      }

      if (open && e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [open, onClose, onOpen]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    if (selectedIndex >= filtered.length) {
      setSelectedIndex(0);
    }
  }, [filtered.length, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, selectedIndex]);

  if (!open) return null;

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (filtered.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      filtered[selectedIndex]?.run();
    }
  }

  return (
    <div
      className="adm-cmdk-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="adm-cmdk-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div className="adm-cmdk-input-row">
          <MorphIcon icon={Search} size={15} style={{ color: "var(--adm-text-3)", flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            className="adm-cmdk-input"
            placeholder="Jump to route or run command…"
            aria-label="Search admin routes and commands"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
          />
          <kbd className="adm-kbd">ESC</kbd>
        </div>

        <div className="adm-cmdk-list" role="listbox" aria-label="Commands">
          {grouped.length === 0 ? (
            <div className="adm-cmdk-empty">No matching routes or actions for &ldquo;{query}&rdquo;</div>
          ) : (
            grouped.map((section) => (
              <div key={section.group} className="adm-cmdk-group">
                <div className="adm-cmdk-group-label">{section.group}</div>
                {section.entries.map(({ item, flatIndex }) => {
                  const isSelected = flatIndex === selectedIndex;
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[flatIndex] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`adm-cmdk-item ${isSelected ? "is-selected" : ""}`}
                      onMouseEnter={() => setSelectedIndex(flatIndex)}
                      onClick={() => item.run()}
                    >
                      <span className="adm-cmdk-item-left">
                        <span className="adm-cmdk-item-icon">
                          <MorphIcon icon={item.icon} size={15} strokeWidth={1.85} />
                        </span>
                        <span>{item.label}</span>
                      </span>
                      <span className="adm-cmdk-item-meta">{item.meta}</span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="adm-cmdk-footer">
          <div className="adm-cmdk-hints">
            <span className="adm-cmdk-hint">
              <kbd className="adm-kbd">↑</kbd>
              <kbd className="adm-kbd">↓</kbd>
              <span>navigate</span>
            </span>
            <span className="adm-cmdk-hint">
              <kbd className="adm-kbd">↵</kbd>
              <span>select</span>
            </span>
          </div>
          <span className="adm-mono">Obsidian Precision</span>
        </div>
      </div>
    </div>
  );
}
