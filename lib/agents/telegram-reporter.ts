import { b, code, escapeHtml, htmlToPlainText, i, truncateTelegramHtml } from "./telegram-html";
import {
  AGENT_ROSTER,
  type ActivityLogEntry,
  type AgentId,
  type DistributionPack,
  type TeamSnapshot,
} from "./types";

export { escapeHtml, escapeHtmlAttr } from "./telegram-html";

export const TELEGRAM_MAX_TEXT_LEN = 4000;

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface InlineKeyboard {
  inline_keyboard: InlineButton[][];
}

export interface TelegramCredentials {
  token: string;
  chatId: number;
}

const AGENT_SHORT_LABELS: Record<AgentId, string> = {
  scout: "Scout",
  triage: "Triage",
  arbiter: "Arbiter",
  architect: "Architect",
  distributor: "Distributor",
  guardian: "Guardian",
  seo: "SEO",
};

export function agentLabel(id: AgentId): string {
  return AGENT_SHORT_LABELS[id] ?? id;
}

export function getTelegramCredentials(): TelegramCredentials | null {
  const token = (process.env.SOURCED_TELEGRAM_BOT_TOKEN || "").trim();
  const rawId = (
    process.env.SOURCED_TELEGRAM_ALLOWED_USER_ID ||
    process.env.TELEGRAM_ALLOWED_USER_ID ||
    ""
  ).trim();
  const chatId = Number(rawId);
  if (!token || !Number.isInteger(chatId) || chatId <= 0) return null;
  return { token, chatId };
}

function formatAge(iso: string | null, nowMs: number): string {
  if (!iso) return "Never";
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso.slice(0, 16);
  const diff = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function formatCountdown(lastRunAt: string | null, intervalSec: number, nowMs: number): string {
  if (!lastRunAt) return "Due now";
  const parsed = Date.parse(lastRunAt);
  if (Number.isNaN(parsed)) return "Due now";
  const diff = Math.floor((parsed + intervalSec * 1000 - nowMs) / 1000);
  if (diff <= 0) return "Due now";
  if (diff < 60) return `in ${diff}s`;
  if (diff < 3600) return `in ${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `in ${Math.floor(diff / 3600)}h`;
  return `in ${Math.floor(diff / 86400)}d`;
}

function formatIstAndUtc(nowMs: number): { ist: string; utc: string } {
  const istDate = new Date(nowMs + 330 * 60 * 1000);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = String(istDate.getUTCDate()).padStart(2, "0");
  const mon = months[istDate.getUTCMonth()];
  let hrs = istDate.getUTCHours();
  const mins = String(istDate.getUTCMinutes()).padStart(2, "0");
  const ampm = hrs >= 12 ? "PM" : "AM";
  hrs = hrs % 12 || 12;
  const ist = `${day} ${mon}, ${String(hrs).padStart(2, "0")}:${mins} ${ampm} IST`;

  const utcDate = new Date(nowMs);
  const utc = `${String(utcDate.getUTCHours()).padStart(2, "0")}:${String(utcDate.getUTCMinutes()).padStart(2, "0")} UTC`;
  return { ist, utc };
}

/**
 * Sends an HTML-formatted message (`parse_mode: "HTML"`). Callers build `text`
 * with the helpers in ./telegram-html (or `escapeHtml` for dynamic prose), which
 * makes UTM query strings, underscores and asterisks safe. Plain text is only
 * used as a last resort if Telegram still rejects the HTML for some reason.
 */
export async function sendTelegramMessage(
  text: string,
  options?: { replyMarkup?: InlineKeyboard; disableNotification?: boolean; chatId?: number },
): Promise<boolean> {
  const creds = getTelegramCredentials();
  if (!creds) return false;

  const targetChatId = options?.chatId ?? creds.chatId;
  const clamped = truncateTelegramHtml(text, TELEGRAM_MAX_TEXT_LEN);
  const endpoint = `https://api.telegram.org/bot${creds.token}/sendMessage`;

  const payloadBase: Record<string, unknown> = {
    chat_id: targetChatId,
    disable_notification: Boolean(options?.disableNotification),
    disable_web_page_preview: true,
    ...(options?.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
  };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payloadBase, text: clamped, parse_mode: "HTML" }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return true;

    // Retry once as plain text (tags stripped, entities unescaped) so an unexpected
    // parse failure never drops an alert.
    const retry = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payloadBase, text: htmlToPlainText(clamped) }),
      signal: AbortSignal.timeout(15_000),
    });
    return retry.ok;
  } catch (err) {
    console.warn("[telegram-reporter] sendMessage failed:", err instanceof Error ? err.message : err);
    return false;
  }
}

export function formatTeamRosterMessage(
  snap: TeamSnapshot,
  nowMs = Date.now(),
): { text: string; replyMarkup: InlineKeyboard } {
  const { config, runtime, workerOnline } = snap;
  const autoLabel = config.autopilotEnabled ? "🟢 ACTIVE" : "⏸️ PAUSED";
  const alertLabel = config.quietAlerts ? "🔕 Quiet" : "🔔 Live";
  const workerLabel = workerOnline
    ? `🟢 ONLINE (${code(runtime.workerHost ?? "falcon")})`
    : "🔴 OFFLINE";
  const ollamaLabel = runtime.ollamaOk === null ? "UNKNOWN" : runtime.ollamaOk ? "UP" : "DOWN";
  const omniLabel = runtime.omnirouteOk === null ? "UNKNOWN" : runtime.omnirouteOk ? "UP" : "FALLBACK";

  const lines: string[] = [
    `👥 ${b("Sourced Autonomous Crew")}`,
    `🤖 ${b("Autopilot:")} ${autoLabel}  •  Pulse ${code(`${config.pulseIntervalHours}h`)}  •  Alerts ${alertLabel}`,
    `🖥️ ${b("Falcon Worker:")} ${workerLabel}  •  Ollama ${code(ollamaLabel)}  •  OmniRoute ${code(omniLabel)}`,
    "",
  ];

  const statusEmoji: Record<string, string> = {
    idle: "🟢",
    working: "⚡",
    error: "❌",
  };
  const statusWord: Record<string, string> = {
    idle: "Ready",
    working: "Working",
    error: "Error",
  };

  const keyboardRows: InlineButton[][] = [];

  for (const meta of AGENT_ROSTER) {
    const cfg = config.agents[meta.id];
    const rt = runtime.agents[meta.id];
    const em = !cfg.enabled ? "⏸️" : statusEmoji[rt.status] ?? "⚪";
    const stateLabel = !cfg.enabled ? "Disabled" : statusWord[rt.status] ?? rt.status;
    const lastStr = formatAge(rt.lastRunAt, nowMs);
    const nextStr = cfg.enabled ? formatCountdown(rt.lastRunAt, cfg.intervalSec, nowMs) : "Paused";

    lines.push(`${em} ${b(meta.name)} — ${i(stateLabel)}`);
    lines.push(`   ⏱️ Last: ${escapeHtml(lastStr)}  •  Next: ${escapeHtml(nextStr)}`);
    if (rt.lastSummary) {
      lines.push(`   📝 ${escapeHtml(rt.lastSummary.slice(0, 110))}`);
    }
    if (rt.lastError) {
      lines.push(`   ⚠️ ${code(rt.lastError.slice(0, 110))}`);
    }

    const short = agentLabel(meta.id);
    keyboardRows.push([
      { text: `▶ Run ${short}`, callback_data: `agent_run:${meta.id}` },
      cfg.enabled
        ? { text: `⏸️ Pause ${short}`, callback_data: `agent_pause:${meta.id}` }
        : { text: `▶ Resume ${short}`, callback_data: `agent_resume:${meta.id}` },
    ]);
  }

  keyboardRows.push([
    { text: "🔄 Toggle Autopilot", callback_data: "menu:autopilot_toggle" },
    { text: "📊 Pulse Now", callback_data: "menu:pulse" },
  ]);

  return {
    text: lines.join("\n"),
    replyMarkup: { inline_keyboard: keyboardRows },
  };
}

export function formatPulseMessage(params: {
  snap: TeamSnapshot;
  counts: { published: number; pendingReview: number; drafts: number };
  nowMs?: number;
}): string {
  const { snap, counts } = params;
  const nowMs = params.nowMs ?? Date.now();
  const { ist, utc } = formatIstAndUtc(nowMs);
  const { runtime, recentPacks, workerOnline } = snap;

  const lines: string[] = [
    `📊 ${b("Sourced — Autonomous Studio Pulse")}`,
    `🕒 ${code(ist)} (${code(utc)})`,
    "",
    `📈 ${b("Marketplace & Drops:")}`,
    `• Published Live: ${b(counts.published)} drops  |  Pending Review: ${b(counts.pendingReview)}  |  Backlog: ${b(counts.drafts)}`,
    `• Launch Vault: ${b(recentPacks.length)} ready distribution packs`,
    "",
    `🔬 ${b("Signal & Clustering Funnel:")}`,
    `• Arbiter Approved Queue: ${b(runtime.approvedClusters.length)} clusters ready for Architect`,
  ];

  const topRoi = runtime.sourceRoi.slice(0, 3);
  if (topRoi.length > 0) {
    const roiText = topRoi.map((r) => `${r.source} (${r.complaintYieldPct}%)`).join(" · ");
    lines.push(`• ${b("Top Signal Yield:")} ${escapeHtml(roiText)}`);
  }

  const ollama = runtime.ollamaOk ? "UP" : runtime.ollamaOk === false ? "DOWN" : "UNKNOWN";
  const omni = runtime.omnirouteOk ? "UP" : runtime.omnirouteOk === false ? "FALLBACK" : "UNKNOWN";

  const crewParts = AGENT_ROSTER.map((meta) => {
    const cfg = snap.config.agents[meta.id];
    const rt = runtime.agents[meta.id];
    const em = !cfg.enabled ? "⏸️" : rt.status === "working" ? "⚡" : rt.status === "error" ? "❌" : "🟢";
    return `${agentLabel(meta.id)} ${em}`;
  });

  lines.push(
    "",
    `🤖 ${b("Crew & Compute Health:")}`,
    `• Falcon: ${b(workerOnline ? "ONLINE" : "OFFLINE")}  |  Ollama: ${code(ollama)}  |  OmniRoute: ${code(omni)}  |  Rust Engine: ${code("ACTIVE")}`,
    `• ${b("Crew:")} ${crewParts.join(" · ")}`,
  );

  return lines.join("\n");
}

export function formatActivityLogMessage(entries: ActivityLogEntry[], limit = 15): string {
  const slice = entries.slice(0, limit);
  if (slice.length === 0) {
    return `📜 ${b("Sourced Activity Log")}\n${i("No activity recorded yet.")}`;
  }

  const levelIcons: Record<ActivityLogEntry["level"], string> = {
    info: "ℹ️",
    warn: "⚠️",
    error: "❌",
  };

  const lines = [`📜 ${b(`Sourced Activity Log (Last ${slice.length})`)}`, ""];
  for (const entry of slice) {
    const timeStr = entry.ts.length >= 16 && entry.ts.includes("T") ? entry.ts.slice(11, 16) : entry.ts;
    const icon = levelIcons[entry.level] ?? "•";
    const label = agentLabel(entry.agentId);
    lines.push(`${code(timeStr)} ${icon} ${b(label)}: ${escapeHtml(entry.summary)}`);
  }

  return lines.join("\n");
}

export async function reportAgentStageUpdate(
  agentId: AgentId,
  summary: string,
  quietAlerts: boolean,
): Promise<boolean> {
  const msg = `🔔 ${b(`Team Update — ${agentLabel(agentId)}`)}\n${escapeHtml(summary)}`;
  return sendTelegramMessage(msg, { disableNotification: quietAlerts });
}

export async function reportAgentFailure(agentId: AgentId, errorText: string): Promise<boolean> {
  const label = agentLabel(agentId);
  const msg =
    `🚨 ${b(`Team Alert: ${label} Failed`)}\n` +
    `⚠️ ${b("Error:")} ${code(errorText.slice(0, 500))}\n\n` +
    `Use controls below to trigger or pause the agent:`;

  return sendTelegramMessage(msg, {
    disableNotification: false,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: `▶ Run ${label}`, callback_data: `agent_run:${agentId}` },
          { text: `⏸️ Pause ${label}`, callback_data: `agent_pause:${agentId}` },
        ],
      ],
    },
  });
}

export async function reportNewDraftReady(
  idea: {
    id: string;
    title: string;
    slug: string;
    category: string;
    demandScore: number;
    evidenceCount: number;
    platformCount: number;
    problemSummary: string;
    status: string;
  },
  quietAlerts: boolean,
): Promise<boolean> {
  const msg =
    `🎯 ${b("New Micro-SaaS Drop Drafted")}\n` +
    `📌 ${b("Title:")} ${escapeHtml(idea.title)}\n` +
    `🏷️ ${b("Category:")} ${code(idea.category)}  •  🎯 Score ${code(`${idea.demandScore}/100`)}  •  📊 ${code(idea.evidenceCount)} signals (${code(idea.platformCount)} platforms)\n` +
    `💡 ${i(idea.problemSummary.slice(0, 260))}`;

  return sendTelegramMessage(msg, {
    disableNotification: quietAlerts,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: "🔍 Inspect Dossier", callback_data: `dp:v:${idea.id}` },
          { text: "🚀 Publish Live", callback_data: `dp:p:${idea.id}` },
        ],
        [
          { text: "⭐ Feature & Publish", callback_data: `dp:f:${idea.id}` },
          { text: "📡 Publish + Distribute", callback_data: `dp:pd:${idea.id}` },
        ],
        [{ text: "🗑️ Park Draft", callback_data: `dp:d:${idea.id}` }],
      ],
    },
  });
}

export interface LaunchPackPublishSummary {
  publishedChannels?: string[];
  pendingManualChannels?: string[];
}

export async function reportNewLaunchPack(
  pack: DistributionPack,
  quietAlerts: boolean,
  publishSummary?: LaunchPackPublishSummary,
): Promise<boolean> {
  const autoLine =
    publishSummary?.publishedChannels && publishSummary.publishedChannels.length > 0
      ? `\n✅ ${b("Auto-posted:")} ${code(publishSummary.publishedChannels.join(", "))}`
      : "";
  const manualLine =
    publishSummary?.pendingManualChannels && publishSummary.pendingManualChannels.length > 0
      ? `\n📋 ${b("Manual copy/approval:")} ${code(publishSummary.pendingManualChannels.join(", "))}`
      : "";

  // shortHook carries the UTM URL (`?utm_source=x&utm_medium=social&...`): this is the
  // exact string that used to break legacy Markdown. escapeHtml makes it inert.
  const msg =
    `📦 ${b("Launch Vault Pack Ready")}\n` +
    `📌 ${b(pack.title)}\n` +
    `${i(pack.shortHook)}` +
    autoLine +
    manualLine;

  return sendTelegramMessage(msg, {
    disableNotification: quietAlerts,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: "📋 Copy X Thread", callback_data: `vp:x:${pack.ideaId}` },
          { text: "🦋 Copy Bluesky", callback_data: `vp:b:${pack.ideaId}` },
          { text: "📧 Copy Email", callback_data: `vp:n:${pack.ideaId}` },
        ],
        [
          { text: "📢 Post TG Channel", callback_data: `vp:pub:telegram:${pack.ideaId}` },
          { text: "⚡ Dispatch All", callback_data: `vp:all:${pack.ideaId}` },
        ],
      ],
    },
  });
}
