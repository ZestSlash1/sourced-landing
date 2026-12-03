import "server-only";
import { getIdeaById, listPendingReviewIdeas, upsertIdeaDrop } from "@/lib/idea-drops/repository";
import { sendStudioPulseNow } from "./crew-runners";
import { getDistributionPacks, getTeamSnapshot, updateAgentConfig } from "./state-store";
import {
  agentLabel,
  codeSafe,
  escMd,
  formatActivityLogMessage,
  formatTeamRosterMessage,
  getTelegramCredentials,
  sendTelegramMessage,
  type InlineKeyboard,
} from "./telegram-reporter";
import { isAgentId } from "./types";

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id?: number };
    chat?: { id?: number };
    text?: string;
  };
  callback_query?: {
    id: string;
    from?: { id?: number };
    message?: { chat?: { id?: number } };
    data?: string;
  };
}

export function isAuthorizedTelegramUser(
  userId: number | undefined | null,
  allowedUserId: number | undefined | null,
): boolean {
  if (typeof userId !== "number" || typeof allowedUserId !== "number") return false;
  if (!Number.isInteger(userId) || !Number.isInteger(allowedUserId)) return false;
  if (userId <= 0 || allowedUserId <= 0) return false;
  return userId === allowedUserId;
}

function mainMenuKeyboard(): InlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: "📋 Pending Drops", callback_data: "menu:queue" },
        { text: "👥 Agent Team", callback_data: "menu:team" },
      ],
      [
        { text: "📦 Launch Vault", callback_data: "menu:vault" },
        { text: "📊 Pulse Now", callback_data: "menu:pulse" },
      ],
      [
        { text: "🤖 Autopilot", callback_data: "menu:autopilot_toggle" },
        { text: "🔕 Quiet Alerts", callback_data: "menu:quiet_toggle" },
      ],
      [
        { text: "📜 Activity Log", callback_data: "menu:teamlog" },
        { text: "📈 Source ROI", callback_data: "menu:roi" },
      ],
    ],
  };
}

async function answerCallbackQuery(token: string, callbackQueryId: string, text?: string): Promise<void> {
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // Non-fatal
  }
}

async function sendQueueMenu(chatId: number): Promise<void> {
  const pending = await listPendingReviewIdeas();
  const slice = pending.slice(0, 8);
  if (slice.length === 0) {
    await sendTelegramMessage("📋 *Pending Drops Queue*\n_No drops currently awaiting review._", { chatId });
    return;
  }

  const lines = [`📋 *Pending Review Queue (${pending.length})*`, ""];
  const rows: InlineKeyboard["inline_keyboard"] = [];

  slice.forEach((idea, idx) => {
    const n = idx + 1;
    const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform))).length;
    lines.push(`*${n}. ${escMd(idea.title)}*`);
    lines.push(
      `   🏷️ \`${codeSafe(idea.category)}\`  •  🎯 \`${idea.demandScore}/100\`  •  📊 \`${idea.evidence.length}\` sig / \`${platforms}\` plat`,
    );
    rows.push([
      { text: `🚀 #${n} Publish`, callback_data: `dp:p:${idea.id}` },
      { text: `⭐ Feature`, callback_data: `dp:f:${idea.id}` },
      { text: `🗑️ Park`, callback_data: `dp:d:${idea.id}` },
    ]);
  });

  await sendTelegramMessage(lines.join("\n"), {
    chatId,
    replyMarkup: { inline_keyboard: rows },
  });
}

async function sendVaultMenu(chatId: number): Promise<void> {
  const packs = (await getDistributionPacks()).slice(0, 5);
  if (packs.length === 0) {
    await sendTelegramMessage("📦 *Launch Vault*\n_No distribution packs stockpiled yet._", { chatId });
    return;
  }

  const lines = [`📦 *Launch Vault (${packs.length} recent)*`, ""];
  const rows: InlineKeyboard["inline_keyboard"] = [];
  packs.forEach((p, idx) => {
    const n = idx + 1;
    lines.push(`*${n}. ${escMd(p.title)}*`);
    lines.push(`   _${escMd(p.shortHook.slice(0, 120))}_`);
    rows.push([
      { text: `📋 #${n} X Thread`, callback_data: `vp:x:${p.ideaId}` },
      { text: `🦋 Bluesky`, callback_data: `vp:b:${p.ideaId}` },
      { text: `📧 Email`, callback_data: `vp:n:${p.ideaId}` },
    ]);
  });

  await sendTelegramMessage(lines.join("\n"), {
    chatId,
    replyMarkup: { inline_keyboard: rows },
  });
}

async function sendRoiMenu(chatId: number): Promise<void> {
  const snap = await getTeamSnapshot();
  const roi = snap.runtime.sourceRoi;
  if (roi.length === 0) {
    await sendTelegramMessage("📈 *Source ROI*\n_Guardian hasn't computed ROI yet._", { chatId });
    return;
  }
  const lines = ["📈 *Source ROI & Scout Weights*", ""];
  for (const r of roi) {
    lines.push(
      `• \`${codeSafe(r.source.padEnd(13))}\` Yield \`${r.complaintYieldPct}%\` (${r.complaints}/${r.rawSignals}) · Pub *${r.publishedDrops}* · \`${r.priorityWeight.toFixed(1)}x\``,
    );
  }
  await sendTelegramMessage(lines.join("\n"), { chatId });
}

async function handleAction(action: string, chatId: number): Promise<void> {
  if (action === "menu:start") {
    await sendTelegramMessage(
      "🛰️ *Sourced Autonomous Studio — Control Center*\nSelect an operation below:",
      { chatId, replyMarkup: mainMenuKeyboard() },
    );
    return;
  }
  if (action === "menu:team") {
    const snap = await getTeamSnapshot();
    const { text, replyMarkup } = formatTeamRosterMessage(snap);
    await sendTelegramMessage(text, { chatId, replyMarkup });
    return;
  }
  if (action === "menu:pulse") {
    await sendStudioPulseNow(chatId);
    return;
  }
  if (action === "menu:teamlog") {
    const snap = await getTeamSnapshot();
    await sendTelegramMessage(formatActivityLogMessage(snap.runtime.activityLog, 15), { chatId });
    return;
  }
  if (action === "menu:queue") {
    await sendQueueMenu(chatId);
    return;
  }
  if (action === "menu:vault") {
    await sendVaultMenu(chatId);
    return;
  }
  if (action === "menu:roi") {
    await sendRoiMenu(chatId);
    return;
  }
  if (action === "menu:autopilot_toggle") {
    const next = await updateAgentConfig((prev) => ({
      ...prev,
      autopilotEnabled: !prev.autopilotEnabled,
    }));
    await sendTelegramMessage(
      `🤖 Autopilot is now *${next.autopilotEnabled ? "ON 🟢" : "PAUSED ⏸️"}*.`,
      { chatId },
    );
    return;
  }
  if (action === "menu:quiet_toggle") {
    const next = await updateAgentConfig((prev) => ({
      ...prev,
      quietAlerts: !prev.quietAlerts,
    }));
    await sendTelegramMessage(
      `${next.quietAlerts ? "🔕 Quiet Alerts enabled (silent routine updates)." : "🔔 Live Alerts enabled."}`,
      { chatId },
    );
    return;
  }

  if (action.startsWith("agent_run:")) {
    const id = action.slice("agent_run:".length);
    if (!isAgentId(id)) return;
    await updateAgentConfig((prev) => ({
      ...prev,
      runNowRequests: { ...prev.runNowRequests, [id]: new Date().toISOString() },
    }));
    await sendTelegramMessage(
      `▶ Triggered *${escMd(agentLabel(id))}* run (starting within 5s on falcon).`,
      { chatId },
    );
    return;
  }

  if (action.startsWith("agent_pause:") || action.startsWith("agent_resume:")) {
    const isPause = action.startsWith("agent_pause:");
    const id = action.slice(isPause ? "agent_pause:".length : "agent_resume:".length);
    if (!isAgentId(id)) return;
    await updateAgentConfig((prev) => ({
      ...prev,
      agents: {
        ...prev.agents,
        [id]: { ...prev.agents[id], enabled: !isPause },
      },
    }));
    await sendTelegramMessage(
      `${isPause ? "⏸️ Paused" : "▶ Resumed"} *${escMd(agentLabel(id))}*.`,
      { chatId },
    );
    return;
  }

  if (action.startsWith("dp:")) {
    const [, mode, ideaId] = action.split(":", 3);
    if (!ideaId) return;
    const idea = await getIdeaById(ideaId);
    if (!idea) {
      await sendTelegramMessage(`❌ Drop \`${codeSafe(ideaId)}\` not found.`, { chatId });
      return;
    }

    if (mode === "d") {
      await upsertIdeaDrop({ ...idea, status: "draft" });
      await sendTelegramMessage(`🗑️ Parked *${escMd(idea.title)}* to drafts.`, { chatId });
      return;
    }

    const updated = await upsertIdeaDrop({
      ...idea,
      status: "published",
      publishedAt: new Date().toISOString(),
      ...(mode === "f" ? { featured: true } : {}),
    });

    if (updated.status === "published") {
      await sendTelegramMessage(
        `✅ *Published Live${mode === "f" ? " (Featured)" : ""}:* ${escMd(updated.title)}\n🔗 https://www.getsourced.dev/feed/${updated.slug}`,
        { chatId },
      );
    } else {
      await sendTelegramMessage(
        `⚠️ Evidence gate held *${escMd(updated.title)}* as \`${codeSafe(updated.status)}\`. Review in /admin/pending.`,
        { chatId },
      );
    }
    return;
  }

  if (action.startsWith("vp:")) {
    const [, mode, ideaId] = action.split(":", 3);
    if (!ideaId) return;
    const packs = await getDistributionPacks();
    const pack = packs.find((p) => p.ideaId === ideaId);
    if (!pack) {
      await sendTelegramMessage(`❌ Launch pack for \`${codeSafe(ideaId)}\` not found.`, { chatId });
      return;
    }

    const label = mode === "x" ? "X Thread" : mode === "b" ? "Bluesky Post" : "Newsletter Blurb";
    const body =
      mode === "x" ? pack.xThread.join("\n\n---\n\n") : mode === "b" ? pack.blueskyPost : pack.newsletterBlurb;
    await sendTelegramMessage(
      `📋 *Tap to Copy ${label} (${escMd(pack.title)}):*\n\`\`\`\n${codeSafe(body)}\n\`\`\``,
      { chatId },
    );
  }
}

async function handleTextCommand(text: string, chatId: number): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return;

  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].split("@")[0].toLowerCase();
  const args = parts.slice(1).map((a) => a.toLowerCase());

  if (cmd === "/start" || cmd === "/menu" || cmd === "/help") {
    await handleAction("menu:start", chatId);
  } else if (cmd === "/team") {
    await handleAction("menu:team", chatId);
  } else if (cmd === "/pulse") {
    await handleAction("menu:pulse", chatId);
  } else if (cmd === "/teamlog") {
    await handleAction("menu:teamlog", chatId);
  } else if (cmd === "/queue" || cmd === "/pending") {
    await handleAction("menu:queue", chatId);
  } else if (cmd === "/vault") {
    await handleAction("menu:vault", chatId);
  } else if (cmd === "/roi" || cmd === "/stats") {
    await handleAction("menu:roi", chatId);
  } else if (cmd === "/autopilot") {
    if (args.length === 0) {
      const snap = await getTeamSnapshot();
      await sendTelegramMessage(
        `🤖 *Autopilot Config*\n• Status: *${snap.config.autopilotEnabled ? "ON 🟢" : "PAUSED ⏸️"}*\n• Quiet Alerts: \`${snap.config.quietAlerts}\`\n• Pulse Interval: \`${snap.config.pulseIntervalHours}h\`\n\n_Usage:_ \`/autopilot [on|off|quiet on|quiet off|pulse <1-24>]\``,
        { chatId },
      );
      return;
    }

    if (args[0] === "on" || args[0] === "off") {
      const enabled = args[0] === "on";
      await updateAgentConfig((prev) => ({ ...prev, autopilotEnabled: enabled }));
      await sendTelegramMessage(`🤖 Autopilot set to *${enabled ? "ON 🟢" : "PAUSED ⏸️"}*.`, { chatId });
    } else if (args[0] === "quiet" && (args[1] === "on" || args[1] === "off")) {
      const quiet = args[1] === "on";
      await updateAgentConfig((prev) => ({ ...prev, quietAlerts: quiet }));
      await sendTelegramMessage(quiet ? "🔕 Quiet Alerts enabled." : "🔔 Live Alerts enabled.", { chatId });
    } else if (args[0] === "pulse" && args[1] && /^\d+$/.test(args[1])) {
      const hrs = Math.max(1, Math.min(24, Number(args[1])));
      await updateAgentConfig((prev) => ({ ...prev, pulseIntervalHours: hrs }));
      await sendTelegramMessage(`📊 Studio Pulse interval set to *${hrs}h*.`, { chatId });
    } else {
      await sendTelegramMessage("Usage: `/autopilot [on|off|quiet on|quiet off|pulse <1-24>]`", { chatId });
    }
  }
}

export async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  const creds = getTelegramCredentials();
  if (!creds) return;

  if (update.callback_query) {
    const q = update.callback_query;
    const fromId = q.from?.id;
    if (!isAuthorizedTelegramUser(fromId, creds.chatId)) {
      await answerCallbackQuery(creds.token, q.id, "Unauthorized");
      return;
    }
    await answerCallbackQuery(creds.token, q.id);
    const chatId = q.message?.chat?.id ?? creds.chatId;
    if (q.data) await handleAction(q.data, chatId);
    return;
  }

  if (update.message?.text) {
    const fromId = update.message.from?.id;
    if (!isAuthorizedTelegramUser(fromId, creds.chatId)) return;
    const chatId = update.message.chat?.id ?? creds.chatId;
    await handleTextCommand(update.message.text, chatId);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function startTelegramBotLoop(shouldStop: () => boolean): Promise<void> {
  const creds = getTelegramCredentials();
  if (!creds) return;

  await fetch(`https://api.telegram.org/bot${creds.token}/setMyCommands`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      commands: [
        { command: "menu", description: "Open Sourced Control Center" },
        { command: "team", description: "6-Agent crew status & controls" },
        { command: "pulse", description: "Send Studio Pulse digest now" },
        { command: "queue", description: "Review & publish pending drops" },
        { command: "vault", description: "Copy Launch Vault distribution packs" },
        { command: "autopilot", description: "Configure autopilot, quiet mode & pulse" },
        { command: "teamlog", description: "Latest 15 crew activity events" },
        { command: "roi", description: "Source complaint yield & Scout weights" },
      ],
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {});

  let offset = 0;
  while (!shouldStop()) {
    try {
      const url =
        `https://api.telegram.org/bot${creds.token}/getUpdates?offset=${offset}&timeout=20` +
        `&allowed_updates=${encodeURIComponent(JSON.stringify(["message", "callback_query"]))}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });

      if (res.status === 409) {
        console.warn(
          "[telegram] Another bot process is polling getUpdates (HTTP 409); pausing inbound command listener for 5m (outbound agent alerts remain active)",
        );
        await sleep(300_000);
        continue;
      }

      if (!res.ok) {
        await sleep(5_000);
        continue;
      }

      const data = (await res.json()) as { ok?: boolean; result?: TelegramUpdate[] };
      for (const update of data.result ?? []) {
        offset = Math.max(offset, update.update_id + 1);
        await handleTelegramUpdate(update).catch((err) =>
          console.error("[telegram] update error:", err instanceof Error ? err.message : err),
        );
      }
    } catch (err) {
      if (!shouldStop()) {
        console.warn("[telegram] poll error:", err instanceof Error ? err.message : err);
        await sleep(5_000);
      }
    }
  }
}
