/**
 * Telegram controls for the outreach crew: `/outreach [status|pause|resume|queue]`
 * and the `or:*` inline-button callbacks. Pure DB reads/writes: the actual work
 * happens in the PM2 outreach worker, so this is safe to serve from the main
 * worker's single getUpdates loop.
 */
import "server-only";
import { b, code, escapeHtml, i } from "@/lib/agents/telegram-html";
import { sendTelegramMessage, type InlineKeyboard } from "@/lib/agents/telegram-reporter";
import { getAllChannelCredentialStatus, type ChannelCredentialStatus } from "./adapters";
import {
  getOutreachConfig,
  getOutreachRuntime,
  getOutreachWeights,
  logOutreachActivity,
  updateOutreachConfig,
  type OutreachRuntime,
} from "./config";
import { getQueueCounts, listQueue, type QueueCounts } from "./queue-repository";
import {
  CHANNEL_LABELS,
  HOOK_STYLES,
  HOOK_STYLE_LABELS,
  OUTREACH_CHANNELS,
  type OutreachChannel,
  type OutreachConfig,
  type OutreachQueueItem,
  type OutreachWeights,
} from "./types";

export const OUTREACH_USAGE = "/outreach [status|pause|resume|queue]";
const CONSOLE_URL = "https://www.getsourced.dev/admin/outreach";
/** The worker ticks every 60s; three missed ticks means it is not running. */
const WORKER_ALIVE_MS = 3 * 60_000;

function formatAge(iso: string | null, nowMs: number): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "unknown";
  const s = Math.max(0, Math.floor((nowMs - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

function formatWhen(iso: string): string {
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)}Z`;
}

export function outreachKeyboard(paused: boolean): InlineKeyboard {
  return {
    inline_keyboard: [
      [
        paused
          ? { text: "▶ Resume outreach", callback_data: "or:resume" }
          : { text: "⏸ Pause outreach", callback_data: "or:pause" },
      ],
      [
        { text: "📋 Queue", callback_data: "or:queue" },
        { text: "🔄 Status", callback_data: "or:status" },
      ],
      [{ text: "🌐 Open console", url: CONSOLE_URL }],
    ],
  };
}

export function formatOutreachStatus(args: {
  config: OutreachConfig;
  runtime: OutreachRuntime;
  counts: QueueCounts;
  credentials: Record<OutreachChannel, ChannelCredentialStatus>;
  weights: OutreachWeights;
  nowMs: number;
}): string {
  const { config, runtime, counts, credentials, weights, nowMs } = args;
  const heartbeat = runtime.workerHeartbeatAt ? Date.parse(runtime.workerHeartbeatAt) : NaN;
  const alive = Number.isFinite(heartbeat) && nowMs - heartbeat < WORKER_ALIVE_MS;

  const lines = [
    `📣 ${b("Outreach Team")}: ${b(config.paused ? "PAUSED ⏸️" : "ACTIVE 🟢")}`,
    `Worker: ${alive ? "online" : "offline"} ${i(`(heartbeat ${formatAge(runtime.workerHeartbeatAt, nowMs)})`)}`,
    "",
    `${b("Queue:")} ${counts.queued} queued`,
    `${b("Last 24h:")} ${counts.published} published · ${counts.failed} failed · ${counts.skipped} skipped`,
    counts.next
      ? `${b("Next:")} ${escapeHtml(CHANNEL_LABELS[counts.next.channel])} at ${code(formatWhen(counts.next.scheduledAt))}`
      : `${b("Next:")} nothing scheduled`,
    "",
    b("Channels"),
    ...OUTREACH_CHANNELS.map((c) => {
      const cred = credentials[c];
      const enabled = config.enabledChannels.includes(c);
      const state = !enabled ? "disabled" : cred.configured ? "ready" : `missing ${cred.missing.join(", ")}`;
      return `${cred.configured && enabled ? "✅" : "⚠️"} ${escapeHtml(CHANNEL_LABELS[c])}: ${code(state)}`;
    }),
    "",
    `${b("Hook weights")} ${i(`(${weights.sampleSize} posts learned)`)}`,
    HOOK_STYLES.map((h) => `${escapeHtml(HOOK_STYLE_LABELS[h])} ${code(`${Math.round(weights.hookStyleWeights[h] * 100)}%`)}`).join(" · "),
  ];
  return lines.join("\n");
}

export function formatOutreachQueue(items: OutreachQueueItem[]): string {
  if (items.length === 0) return `📋 ${b("Outreach queue")}\n${i("Nothing queued.")}`;
  const rows = items.map((it) => {
    const label = it.payload.label ? ` · ${escapeHtml(it.payload.label.slice(0, 40))}` : "";
    return `${code(formatWhen(it.scheduledAt))} ${escapeHtml(CHANNEL_LABELS[it.channel])} · ${escapeHtml(HOOK_STYLE_LABELS[it.hookStyle])}${label}`;
  });
  return `📋 ${b("Outreach queue")} ${i(`(next ${items.length})`)}\n${rows.join("\n")}`;
}

async function sendStatus(chatId: number): Promise<void> {
  const now = Date.now();
  const [config, runtime, counts, weights] = await Promise.all([
    getOutreachConfig(),
    getOutreachRuntime(),
    getQueueCounts(new Date(now - 86_400_000).toISOString()),
    getOutreachWeights(),
  ]);
  await sendTelegramMessage(
    formatOutreachStatus({ config, runtime, counts, credentials: getAllChannelCredentialStatus(), weights, nowMs: now }),
    { chatId, replyMarkup: outreachKeyboard(config.paused) },
  );
}

async function sendQueue(chatId: number): Promise<void> {
  const [config, items] = await Promise.all([
    getOutreachConfig(),
    listQueue({ statuses: ["queued"], limit: 8, order: "asc" }),
  ]);
  await sendTelegramMessage(formatOutreachQueue(items), { chatId, replyMarkup: outreachKeyboard(config.paused) });
}

async function setPaused(paused: boolean, chatId: number): Promise<void> {
  const next = await updateOutreachConfig((prev) => ({ ...prev, paused }));
  await logOutreachActivity({
    agentId: "outreach_dispatcher",
    level: "warn",
    summary: paused ? "Outreach paused from Telegram" : "Outreach resumed from Telegram",
  });
  await sendTelegramMessage(
    paused
      ? `⏸️ ${b("Outreach paused.")} Nothing will be planned or published until you resume.`
      : `▶ ${b("Outreach resumed.")} The worker picks up within a minute.`,
    { chatId, replyMarkup: outreachKeyboard(next.paused) },
  );
}

/** Handles `or:*` callbacks. Returns false when `action` is not an outreach action. */
export async function handleOutreachAction(action: string, chatId: number): Promise<boolean> {
  if (!action.startsWith("or:")) return false;
  switch (action) {
    case "or:pause":
      await setPaused(true, chatId);
      return true;
    case "or:resume":
      await setPaused(false, chatId);
      return true;
    case "or:queue":
      await sendQueue(chatId);
      return true;
    case "or:status":
      await sendStatus(chatId);
      return true;
    default:
      return false;
  }
}

/** `/outreach [status|pause|resume|queue]`; no argument shows status. */
export async function handleOutreachCommand(args: string[], chatId: number): Promise<void> {
  const sub = args[0] ?? "status";
  const action = `or:${sub}`;
  if (!(await handleOutreachAction(action, chatId))) {
    await sendTelegramMessage(`Usage: ${code(OUTREACH_USAGE)}`, { chatId });
  }
}
