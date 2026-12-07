"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { MorphIcon } from "morphicons/react";
import {
  CheckCircle2,
  ExternalLink,
  Layers,
  Radio,
  RefreshCw,
  Rocket,
  Send,
  Sparkles,
} from "lucide";
import { TactileButton, TactileSegmented } from "@/components/uipeak/tactile-controls";
import { buildUtmUrl } from "@/lib/agents/distribution-generator";
import type { PublishChannel, PublishResult } from "@/lib/agents/publishers/types";
import type { TelegramStudioState } from "@/lib/agents/telegram-studio";
import type { IdeaDrop } from "@/types/idea-drop";
import s from "./telegram-studio.module.css";

type RailFilter = "pending" | "published";
type PreviewMode = "channel" | "dossier" | "x" | "bluesky" | "newsletter";

const CHANNEL_ORDER: PublishChannel[] = ["telegram", "bluesky", "devto", "postiz"];

function buildClientChannelPreview(idea: IdeaDrop): string {
  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const platformLabel = platforms.length ? platforms.join(", ") : "developer forums";
  const mvpItems = idea.buildBrief.mvpScope.slice(0, 3);
  const topQuote = idea.evidence[0]?.quote?.trim();

  const lines = [
    `⚡ *NEW SOURCED BRIEF*  •  \`${idea.category}\`  •  🎯 \`${idea.demandScore}/100\``,
    "",
    `*${idea.title}*`,
    "",
    idea.problem.summary,
    "",
    `👤 *Who feels it:* ${idea.problem.whoFeelsIt}`,
    `📊 *Evidence:* \`${idea.evidence.length}\` verified signals across _${platformLabel}_`,
  ];

  if (topQuote) {
    lines.push(`> _"${topQuote.slice(0, 180)}${topQuote.length > 180 ? "…" : ""}"_`);
  }

  if (mvpItems.length > 0) {
    lines.push("", "🛠️ *Weekend MVP Scope:*");
    for (const item of mvpItems) {
      lines.push(`• ${item}`);
    }
  }

  lines.push("", `⏱️ *Build:* ~${idea.difficulty.estimatedHours}h · \`${idea.difficulty.skillFloor}\``);
  return lines.join("\n");
}

function buildClientDossierPreview(idea: IdeaDrop): string {
  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const lines = [
    `🔍 *DROP DOSSIER*  •  \`${idea.category}\`  •  🎯 \`${idea.demandScore}/100\`  •  \`${idea.tier}\``,
    "",
    `*${idea.title}*`,
    "",
    `🔥 *Problem:* ${idea.problem.summary}`,
    `👤 *Who feels it:* ${idea.problem.whoFeelsIt}`,
    `📊 *Evidence:* \`${idea.evidence.length}\` signals (${platforms.join(", ") || "none"})`,
  ];

  for (const ev of idea.evidence.slice(0, 3)) {
    const q = ev.quote.trim().slice(0, 140);
    lines.push(`   • ${ev.platform}: _"${q}${ev.quote.length > 140 ? "…" : ""}"_`);
  }

  if (idea.buildBrief.mvpScope.length > 0) {
    lines.push("", "🛠️ *MVP Scope:*");
    for (const m of idea.buildBrief.mvpScope.slice(0, 3)) {
      lines.push(`   • ${m}`);
    }
  }

  if (idea.buildBrief.explicitlyCut.length > 0) {
    lines.push("", "✂️ *Explicitly Cut:*");
    for (const c of idea.buildBrief.explicitlyCut.slice(0, 2)) {
      lines.push(`   • ${c}`);
    }
  }

  lines.push("", `⏱️ *Build:* ~${idea.difficulty.estimatedHours}h · \`${idea.difficulty.skillFloor}\``);
  return lines.join("\n");
}

function renderInlineTokens(line: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRe = /(\*[^*]+\*|`[^`]+`|_[^_]+_)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > last) {
      parts.push(line.slice(last, match.index));
    }
    const token = match[0];
    const inner = token.slice(1, -1);
    if (token.startsWith("*")) {
      parts.push(<strong key={`${keyPrefix}-b-${idx++}`}>{inner}</strong>);
    } else if (token.startsWith("`")) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          style={{
            padding: "1px 5px",
            borderRadius: 4,
            background: "rgba(124, 58, 237, 0.18)",
            fontFamily: "var(--adm-font-mono)",
            fontSize: "0.9em",
          }}
        >
          {inner}
        </code>,
      );
    } else {
      parts.push(<em key={`${keyPrefix}-i-${idx++}`}>{inner}</em>);
    }
    last = match.index + token.length;
  }

  if (last < line.length) {
    parts.push(line.slice(last));
  }
  return parts;
}

function TelegramMarkdownPreview({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((line, i) => {
        if (line.startsWith("> ")) {
          return (
            <div
              key={i}
              style={{
                borderLeft: "2px solid #2AABEE",
                paddingLeft: 10,
                margin: "4px 0",
                opacity: 0.92,
              }}
            >
              {renderInlineTokens(line.slice(2), `l${i}`)}
            </div>
          );
        }
        return (
          <div key={i} style={{ minHeight: line.trim() === "" ? 8 : undefined }}>
            {renderInlineTokens(line, `l${i}`)}
          </div>
        );
      })}
    </>
  );
}

export default function TelegramStudio({ initial }: { initial: TelegramStudioState }) {
  const [state, setState] = useState<TelegramStudioState>(initial);
  const [railFilter, setRailFilter] = useState<RailFilter>(
    initial.pendingDrops.length > 0 ? "pending" : "published",
  );
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<PreviewMode>("channel");
  const [selectedId, setSelectedId] = useState<string>(
    initial.pendingDrops[0]?.id ?? initial.publishedDrops[0]?.id ?? "",
  );
  const [customTelegramById, setCustomTelegramById] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const visibleDrops = useMemo(() => {
    const source = railFilter === "pending" ? state.pendingDrops : state.publishedDrops;
    const q = search.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        d.slug.toLowerCase().includes(q),
    );
  }, [railFilter, search, state.pendingDrops, state.publishedDrops]);

  const selectedDrop = useMemo(() => {
    const all = [...state.pendingDrops, ...state.publishedDrops];
    return all.find((d) => d.id === selectedId) ?? visibleDrops[0] ?? all[0] ?? null;
  }, [selectedId, state.pendingDrops, state.publishedDrops, visibleDrops]);

  const selectedPack = useMemo(() => {
    if (!selectedDrop) return null;
    return state.packs.find((p) => p.ideaId === selectedDrop.id) ?? null;
  }, [selectedDrop, state.packs]);

  const defaultTelegramText = useMemo(() => {
    if (!selectedDrop) return "";
    return buildClientChannelPreview(selectedDrop);
  }, [selectedDrop]);

  const activeTelegramText = selectedDrop
    ? customTelegramById[selectedDrop.id] ?? defaultTelegramText
    : "";

  const previewText = useMemo(() => {
    if (!selectedDrop) return "Select a drop on the left to inspect and publish.";
    if (mode === "channel") return activeTelegramText;
    if (mode === "dossier") return buildClientDossierPreview(selectedDrop);
    if (!selectedPack) {
      return `No Launch Vault pack generated yet for "${selectedDrop.title}".\n\nClick "Dispatch All" or "Broadcast Telegram" to generate and store it automatically.`;
    }
    if (mode === "x") return selectedPack.xThread.join("\n\n---\n\n");
    if (mode === "bluesky") return selectedPack.blueskyPost;
    return selectedPack.newsletterBlurb;
  }, [activeTelegramText, mode, selectedDrop, selectedPack]);

  const refreshState = useCallback(async () => {
    setBusyAction("refresh");
    try {
      const res = await fetch("/api/admin/telegram", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = (await res.json()) as TelegramStudioState;
      setState(next);
    } catch (err) {
      setToast({
        kind: "err",
        text: err instanceof Error ? err.message : "Failed to refresh Telegram Studio",
      });
    } finally {
      setBusyAction(null);
    }
  }, []);

  const runAction = useCallback(
    async (
      key: string,
      payload: Record<string, unknown>,
      successMsg: (data: Record<string, unknown>) => string,
    ) => {
      setBusyAction(key);
      setToast(null);
      try {
        const res = await fetch("/api/admin/telegram", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) {
          throw new Error(typeof data.error === "string" ? data.error : `HTTP ${res.status}`);
        }
        setToast({ kind: "ok", text: successMsg(data) });
        await refreshState();
      } catch (err) {
        setToast({
          kind: "err",
          text: err instanceof Error ? err.message : "Action failed",
        });
      } finally {
        setBusyAction(null);
      }
    },
    [refreshState],
  );

  const selectedPubEntry = selectedDrop ? state.publishedMap[selectedDrop.slug] : undefined;
  const publishedChannels = new Set<PublishChannel>(selectedPubEntry?.channels ?? []);

  const gates = selectedDrop
    ? [
        { label: "3+ Evidence Signals", ok: selectedDrop.evidence.length >= 3 },
        {
          label: "Problem & Buyer Defined",
          ok: Boolean(selectedDrop.problem.summary.trim() && selectedDrop.problem.whoFeelsIt.trim()),
        },
        { label: "MVP Scope (2+ items)", ok: selectedDrop.buildBrief.mvpScope.length >= 2 },
        { label: "Bot Credentials Ready", ok: state.botConfigured },
        { label: "Telegram Channel Ready", ok: state.channelConfigured },
      ]
    : [];

  return (
    <div className={s.studioRoot}>
      {/* Header & Live Readiness Strip */}
      <header className={s.headerBar}>
        <div className={s.headerLeft}>
          <span className={s.eyebrow}>
            <MorphIcon icon={Send} size={13} /> TELEGRAM PUBLISHING STUDIO
          </span>
          <h1 className={s.title}>Review, Simulate &amp; Broadcast</h1>
          <p className={s.subtitle}>
            Inspect drop dossiers, preview live Telegram cards with inline buttons, and dispatch across channels.
          </p>
        </div>

        <div className={s.readinessStrip}>
          <span className={`${s.statusPill} ${state.botConfigured ? s.statusPillOn : s.statusPillWarn}`}>
            <span className={s.dot} />
            Bot {state.botConfigured ? "READY" : "UNSET"}
          </span>
          <span className={`${s.statusPill} ${state.channelConfigured ? s.statusPillOn : s.statusPillWarn}`}>
            <span className={s.dot} />
            Channel {state.channelConfigured ? state.channelLabel ?? "READY" : "UNSET"}
          </span>
          <span className={`${s.statusPill} ${state.workerOnline ? s.statusPillOn : s.statusPillWarn}`}>
            <span className={s.dot} />
            Falcon {state.workerOnline ? "ONLINE" : "OFFLINE"}
          </span>
          <TactileButton
            variant="ghost"
            onClick={refreshState}
            disabled={busyAction !== null}
          >
            <MorphIcon icon={RefreshCw} size={13} />
            Refresh
          </TactileButton>
        </div>
      </header>

      {toast && (
        <div className={`${s.toastBanner} ${toast.kind === "ok" ? s.toastOk : s.toastErr}`}>
          {toast.text}
        </div>
      )}

      {/* 3-Column Studio */}
      <div className={s.studioGrid}>
        {/* Left Rail: Queue / Published Selector */}
        <aside className={s.panel}>
          <div className={s.panelHeader}>
            <span className={s.panelTitle}>
              <MorphIcon icon={Layers} size={13} />
              Drops ({visibleDrops.length})
            </span>
          </div>
          <div className={s.railControls}>
            <TactileSegmented<RailFilter>
              ariaLabel="Drop status filter"
              value={railFilter}
              onChange={(v) => {
                setRailFilter(v);
                const nextList = v === "pending" ? state.pendingDrops : state.publishedDrops;
                if (nextList[0]) setSelectedId(nextList[0].id);
              }}
              options={[
                { value: "pending", label: `Pending (${state.pendingDrops.length})` },
                { value: "published", label: `Published (${state.publishedDrops.length})` },
              ]}
            />
            <input
              type="search"
              className={s.searchInput}
              placeholder="Filter title, category, slug..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className={s.dropList}>
            {visibleDrops.length === 0 ? (
              <div style={{ padding: 20, fontSize: 12.5, color: "var(--adm-text-3)" }}>
                No matching drops in {railFilter}.
              </div>
            ) : (
              visibleDrops.map((drop) => {
                const active = selectedDrop?.id === drop.id;
                const entry = state.publishedMap[drop.slug];
                const chSet = new Set(entry?.channels ?? []);
                return (
                  <button
                    key={drop.id}
                    type="button"
                    onClick={() => setSelectedId(drop.id)}
                    className={`${s.dropItem} ${active ? s.dropItemActive : ""}`}
                  >
                    <span className={s.dropItemTitle}>{drop.title}</span>
                    <span className={s.dropItemMeta}>
                      <span>
                        {drop.category} · {drop.demandScore}/100
                      </span>
                      <span className={s.miniBadges} title="Telegram / Bluesky / Dev.to / Postiz">
                        {CHANNEL_ORDER.map((ch) => (
                          <span
                            key={ch}
                            className={`${s.miniDot} ${chSet.has(ch) ? s.miniDotLive : ""}`}
                          />
                        ))}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Center Stage: Interactive Telegram Chat Simulator + Copy Editor */}
        <section className={s.panel}>
          <div className={s.panelHeader}>
            <span className={s.panelTitle}>
              <MorphIcon icon={Radio} size={13} />
              Live Telegram Simulator
            </span>
            {selectedDrop && (
              <a
                href={`/feed/${selectedDrop.slug}`}
                target="_blank"
                rel="noreferrer"
                className={s.channelUrl}
                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                /feed/{selectedDrop.slug}
                <MorphIcon icon={ExternalLink} size={11} />
              </a>
            )}
          </div>

          <div className={s.stageBody}>
            <div className={s.modeRow}>
              <TactileSegmented<PreviewMode>
                ariaLabel="Message preview mode"
                value={mode}
                onChange={setMode}
                options={[
                  { value: "channel", label: "Channel Card" },
                  { value: "dossier", label: "Bot Dossier" },
                  { value: "x", label: "X Thread" },
                  { value: "bluesky", label: "Bluesky" },
                  { value: "newsletter", label: "Email" },
                ]}
              />
            </div>

            <div className={s.tgPhoneFrame}>
              <div className={s.tgTopBar}>
                <div className={s.tgBotIdentity}>
                  <div className={s.tgAvatar}>S</div>
                  <div>
                    <div className={s.tgBotName}>
                      GetSourced.Dev <span className={s.tgBotTag}>bot</span>
                    </div>
                    <div className={s.tgBotSub}>
                      {mode === "channel"
                        ? state.channelLabel ?? "Public Channel Preview"
                        : "Admin Review Dossier"}
                    </div>
                  </div>
                </div>
                <span className={s.tgBotTag}>Markdown</span>
              </div>

              <div className={s.tgCanvas}>
                <div className={s.tgBubble}>
                  <TelegramMarkdownPreview text={previewText} />
                  <div className={s.tgBubbleFooter}>just now ✓✓</div>
                </div>

                {selectedDrop && mode === "channel" && (
                  <div className={s.tgInlineGrid}>
                    <div className={s.tgInlineRow}>
                      <a
                        className={s.tgInlineBtn}
                        href={buildUtmUrl(selectedDrop.slug, "telegram", "social")}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Read Full Build Brief → ↗
                      </a>
                    </div>
                  </div>
                )}

                {selectedDrop && mode === "dossier" && (
                  <div className={s.tgInlineGrid}>
                    <div className={s.tgInlineRow}>
                      <button
                        type="button"
                        className={s.tgInlineBtn}
                        onClick={() =>
                          runAction(
                            "publish_drop",
                            { action: "publish_drop", ideaId: selectedDrop.id },
                            (d) =>
                              d.heldByGate
                                ? "Held by evidence gate — inspect drop details."
                                : `Published "${selectedDrop.title}" live.`,
                          )
                        }
                      >
                        🚀 Publish to Site
                      </button>
                      <button
                        type="button"
                        className={s.tgInlineBtn}
                        onClick={() =>
                          runAction(
                            "feature_drop",
                            { action: "publish_drop", ideaId: selectedDrop.id, featured: true },
                            (d) =>
                              d.heldByGate
                                ? "Held by evidence gate."
                                : `Featured & published "${selectedDrop.title}".`,
                          )
                        }
                      >
                        ⭐ Feature &amp; Publish
                      </button>
                    </div>
                    <div className={s.tgInlineRow}>
                      <button
                        type="button"
                        className={s.tgInlineBtn}
                        onClick={() =>
                          runAction(
                            "dispatch_all",
                            {
                              action: "dispatch_all",
                              ideaId: selectedDrop.id,
                              customText: activeTelegramText,
                            },
                            () => `Dispatched "${selectedDrop.title}" across configured channels.`,
                          )
                        }
                      >
                        📡 Dispatch All Channels
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {selectedDrop && mode === "channel" && (
              <div className={s.composerBox}>
                <div className={s.composerHeader}>
                  <span>TELEGRAM CHANNEL COPY OVERRIDE</span>
                  <span>
                    {activeTelegramText.length}/4000 chars ·{" "}
                    <button
                      type="button"
                      onClick={() =>
                        setCustomTelegramById((prev) => {
                          const next = { ...prev };
                          delete next[selectedDrop.id];
                          return next;
                        })
                      }
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--adm-violet-soft)",
                        cursor: "pointer",
                        font: "inherit",
                        padding: 0,
                      }}
                    >
                      Reset
                    </button>
                  </span>
                </div>
                <textarea
                  className={s.composerTextarea}
                  value={activeTelegramText}
                  onChange={(e) =>
                    setCustomTelegramById((prev) => ({ ...prev, [selectedDrop.id]: e.target.value }))
                  }
                />
              </div>
            )}
          </div>
        </section>

        {/* Right Dock: Pre-flight Gate & Multi-Channel Dispatch */}
        <aside className={s.panel}>
          <div className={s.panelHeader}>
            <span className={s.panelTitle}>
              <MorphIcon icon={CheckCircle2} size={13} />
              Pre-Flight &amp; Dispatch
            </span>
          </div>

          <div className={s.dockSection}>
            {gates.map((g) => (
              <div key={g.label} className={s.checkRow}>
                <span>{g.label}</span>
                <span className={g.ok ? s.checkOk : s.checkMiss}>{g.ok ? "PASS" : "CHECK"}</span>
              </div>
            ))}
          </div>

          {selectedDrop && (
            <div className={s.dockSection}>
              <div className={s.actionStack}>
                <TactileButton
                  variant="ghost"
                  disabled={busyAction !== null || !state.botConfigured}
                  onClick={() =>
                    runAction(
                      "test_dm",
                      {
                        action: "test_dm",
                        ideaId: selectedDrop.id,
                        customText: activeTelegramText,
                      },
                      () => `Sent live preview card to your Telegram DM.`,
                    )
                  }
                >
                  <MorphIcon icon={Send} size={13} />
                  {busyAction === "test_dm" ? "Sending Test DM..." : "Send Test to My DM"}
                </TactileButton>

                {selectedDrop.status !== "published" && (
                  <TactileButton
                    variant="ghost"
                    disabled={busyAction !== null}
                    onClick={() =>
                      runAction(
                        "publish_drop",
                        { action: "publish_drop", ideaId: selectedDrop.id },
                        (d) =>
                          d.heldByGate
                            ? "Held by evidence gate — review evidence first."
                            : `Published "${selectedDrop.title}" live on getsourced.dev.`,
                      )
                    }
                  >
                    <MorphIcon icon={Rocket} size={13} />
                    {busyAction === "publish_drop" ? "Publishing..." : "Publish Drop to Site"}
                  </TactileButton>
                )}

                <TactileButton
                  variant="primary"
                  disabled={busyAction !== null || !state.channelConfigured}
                  onClick={() =>
                    runAction(
                      "pub_telegram",
                      {
                        action: "dispatch_channel",
                        ideaId: selectedDrop.id,
                        channel: "telegram",
                        customText: activeTelegramText,
                        force: true,
                      },
                      (d) => {
                        const res = ((d.results as PublishResult[] | undefined) ?? [])[0];
                        return res?.status === "published"
                          ? `Broadcasted to Telegram Channel!`
                          : `Telegram result: ${res?.status ?? "unknown"} (${res?.reason ?? "check config"})`;
                      },
                    )
                  }
                >
                  <MorphIcon icon={Radio} size={13} />
                  {busyAction === "pub_telegram" ? "Broadcasting..." : "Broadcast to Telegram Channel"}
                </TactileButton>

                <TactileButton
                  variant="ghost"
                  disabled={busyAction !== null}
                  onClick={() =>
                    runAction(
                      "dispatch_all",
                      {
                        action: "dispatch_all",
                        ideaId: selectedDrop.id,
                        customText: activeTelegramText,
                      },
                      (d) => {
                        const list = (d.newlyPublishedChannels as string[] | undefined) ?? [];
                        return list.length > 0
                          ? `Dispatched to: ${list.join(", ")}`
                          : "No new channels posted (already published or unconfigured).";
                      },
                    )
                  }
                >
                  <MorphIcon icon={Sparkles} size={13} />
                  {busyAction === "dispatch_all" ? "Dispatching..." : "Dispatch All Channels"}
                </TactileButton>
              </div>
            </div>
          )}

          {selectedDrop && (
            <div className={s.dockSection}>
              <span className={s.panelTitle} style={{ marginBottom: 4 }}>
                Channel Matrix
              </span>
              {CHANNEL_ORDER.map((ch) => {
                const ready = state.channelsReady[ch];
                const isPosted = publishedChannels.has(ch);
                const extUrl = selectedPubEntry?.externalUrls?.[ch];
                return (
                  <div key={ch} className={s.channelCard}>
                    <div className={s.channelTop}>
                      <span className={s.channelName}>{ch}</span>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span
                          className={`${s.statusPill} ${
                            isPosted ? s.statusPillOn : ready ? "" : s.statusPillWarn
                          }`}
                          style={{ padding: "2px 8px", fontSize: 10 }}
                        >
                          {isPosted ? "POSTED" : ready ? "READY" : "UNSET"}
                        </span>
                        <TactileButton
                          variant="ghost"
                          disabled={busyAction !== null || !ready}
                          onClick={() =>
                            runAction(
                              `ch_${ch}`,
                              {
                                action: "dispatch_channel",
                                ideaId: selectedDrop.id,
                                channel: ch,
                                ...(ch === "telegram" ? { customText: activeTelegramText } : {}),
                                force: true,
                              },
                              (d) => {
                                const res = ((d.results as PublishResult[] | undefined) ?? [])[0];
                                return res?.status === "published"
                                  ? `Posted to ${ch}!`
                                  : `${ch}: ${res?.status ?? "done"} (${res?.reason ?? "check creds"})`;
                              },
                            )
                          }
                        >
                          {isPosted ? "Repost" : "Post"}
                        </TactileButton>
                      </div>
                    </div>
                    {extUrl && (
                      <a href={extUrl} target="_blank" rel="noreferrer" className={s.channelUrl}>
                        {extUrl}
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
