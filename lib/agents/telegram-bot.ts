import "server-only";
import { getIdeaById, listPendingReviewIdeas, upsertIdeaDrop } from "@/lib/idea-drops/repository";
import { sendStudioPulseNow } from "./crew-runners";
import { generateDistributionPack } from "./distribution-generator";
import { publishAndRecordChannels, readDistributionPublishedMap } from "./publishers/events";
import { buildTelegramChannelPayload } from "./publishers/telegram";
import { PUBLISH_CHANNELS, type PublishChannel, type PublishResult } from "./publishers/types";
import { getDistributionPacks, getTeamSnapshot, updateAgentConfig, upsertDistributionPack } from "./state-store";
import { b, code, escapeHtml, escapeHtmlAttr, htmlToPlainText, i, pre } from "./telegram-html";
import {
  agentLabel,
  formatActivityLogMessage,
  formatTeamRosterMessage,
  getTelegramCredentials,
  sendTelegramMessage,
  type InlineKeyboard,
} from "./telegram-reporter";
import { isAgentId } from "./types";
import { handleOutreachAction, handleOutreachCommand } from "@/lib/outreach/telegram-controls";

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
      [{ text: "📣 Outreach Team", callback_data: "or:status" }],
      [{ text: "🌐 Open Telegram Studio", url: "https://www.getsourced.dev/admin/telegram" }],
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

const QUEUE_PAGE_SIZE = 5;
const VAULT_PAGE_SIZE = 3;

function formatPublishResultLine(r: PublishResult): string {
  const icon = r.status === "published" ? "✅" : r.status === "skipped" ? "⏭️" : "❌";
  const detail = r.externalUrl ? ` — ${escapeHtml(r.externalUrl)}` : r.reason ? ` (${code(r.reason)})` : "";
  return `${icon} ${b(r.channel)}: ${code(r.status)}${detail}`;
}

async function sendQueueMenu(chatId: number, page = 0): Promise<void> {
  const pending = await listPendingReviewIdeas();
  if (pending.length === 0) {
    await sendTelegramMessage(`📋 ${b("Pending Drops Queue")}\n${i("No drops currently awaiting review.")}`, { chatId });
    return;
  }

  const totalPages = Math.max(1, Math.ceil(pending.length / QUEUE_PAGE_SIZE));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const start = safePage * QUEUE_PAGE_SIZE;
  const slice = pending.slice(start, start + QUEUE_PAGE_SIZE);

  const lines = [
    `📋 ${b(`Pending Review Queue (${pending.length})`)} — Page ${safePage + 1}/${totalPages}`,
    "",
  ];
  const rows: InlineKeyboard["inline_keyboard"] = [];

  slice.forEach((idea, idx) => {
    const n = start + idx + 1;
    const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform))).length;
    lines.push(b(`${n}. ${idea.title}`));
    lines.push(
      `   🏷️ ${code(idea.category)}  •  🎯 ${code(`${idea.demandScore}/100`)}  •  📊 ${code(idea.evidence.length)} sig / ${code(platforms)} plat`,
    );
    rows.push([
      { text: `🔍 #${n} Inspect`, callback_data: `dp:v:${idea.id}` },
      { text: `🚀 Publish`, callback_data: `dp:p:${idea.id}` },
      { text: `⭐ Feature`, callback_data: `dp:f:${idea.id}` },
      { text: `🗑️ Park`, callback_data: `dp:d:${idea.id}` },
    ]);
  });

  if (totalPages > 1) {
    const navRow: InlineKeyboard["inline_keyboard"][number] = [];
    if (safePage > 0) navRow.push({ text: "← Prev", callback_data: `menu:queue:${safePage - 1}` });
    navRow.push({ text: `${safePage + 1} / ${totalPages}`, callback_data: `menu:queue:${safePage}` });
    if (safePage < totalPages - 1) navRow.push({ text: "Next →", callback_data: `menu:queue:${safePage + 1}` });
    rows.push(navRow);
  }

  await sendTelegramMessage(lines.join("\n"), {
    chatId,
    replyMarkup: { inline_keyboard: rows },
  });
}

async function sendDropDossier(chatId: number, ideaId: string): Promise<void> {
  const idea = await getIdeaById(ideaId);
  if (!idea) {
    await sendTelegramMessage(`❌ Drop ${code(ideaId)} not found.`, { chatId });
    return;
  }

  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const lines: string[] = [
    `🔍 ${b("DROP DOSSIER")}  •  ${code(idea.category)}  •  🎯 ${code(`${idea.demandScore}/100`)}  •  ${code(idea.tier)}`,
    "",
    b(idea.title),
    "",
    `🔥 ${b("Problem:")} ${escapeHtml(idea.problem.summary)}`,
    `👤 ${b("Who feels it:")} ${escapeHtml(idea.problem.whoFeelsIt)}`,
    `📊 ${b("Evidence:")} ${code(idea.evidence.length)} signals (${escapeHtml(platforms.join(", ") || "none")})`,
  ];

  for (const ev of idea.evidence.slice(0, 3)) {
    const quote = ev.quote.trim().slice(0, 140);
    lines.push(
      `   • <a href="${escapeHtmlAttr(ev.url)}">${escapeHtml(ev.platform)}</a>: ${i(`"${quote}${ev.quote.length > 140 ? "…" : ""}"`)}`,
    );
  }

  if (idea.buildBrief.mvpScope.length > 0) {
    lines.push("", `🛠️ ${b("MVP Scope:")}`);
    for (const m of idea.buildBrief.mvpScope.slice(0, 3)) {
      lines.push(`   • ${escapeHtml(m)}`);
    }
  }

  if (idea.buildBrief.explicitlyCut.length > 0) {
    lines.push("", `✂️ ${b("Explicitly Cut:")}`);
    for (const c of idea.buildBrief.explicitlyCut.slice(0, 2)) {
      lines.push(`   • ${escapeHtml(c)}`);
    }
  }

  lines.push(
    "",
    `⏱️ ${b("Build:")} ~${idea.difficulty.estimatedHours}h · ${code(idea.difficulty.skillFloor)}`,
  );
  if (idea.competitiveLandscape?.verdict) {
    lines.push(`🧭 ${b("Competition:")} ${code(idea.competitiveLandscape.verdict)}`);
  }

  await sendTelegramMessage(lines.join("\n"), {
    chatId,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: "🚀 Publish to Site", callback_data: `dp:p:${idea.id}` },
          { text: "⭐ Feature & Publish", callback_data: `dp:f:${idea.id}` },
        ],
        [
          { text: "📡 Publish + Distribute All", callback_data: `dp:pd:${idea.id}` },
          { text: "🗑️ Park", callback_data: `dp:d:${idea.id}` },
        ],
        [{ text: "← Back to Queue", callback_data: "menu:queue:0" }],
      ],
    },
  });
}

async function sendVaultMenu(chatId: number, page = 0): Promise<void> {
  const packs = await getDistributionPacks();
  if (packs.length === 0) {
    await sendTelegramMessage(`📦 ${b("Launch Vault")}\n${i("No distribution packs stockpiled yet.")}`, { chatId });
    return;
  }

  const publishedMap = await readDistributionPublishedMap().catch(() => new Map());
  const totalPages = Math.max(1, Math.ceil(packs.length / VAULT_PAGE_SIZE));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const start = safePage * VAULT_PAGE_SIZE;
  const slice = packs.slice(start, start + VAULT_PAGE_SIZE);

  const lines = [
    `📦 ${b(`Launch Vault (${packs.length} packs)`)} — Page ${safePage + 1}/${totalPages}`,
    "",
  ];
  const rows: InlineKeyboard["inline_keyboard"] = [];

  slice.forEach((p, idx) => {
    const n = start + idx + 1;
    const entry = publishedMap.get(p.slug);
    const chSet = entry?.channels ?? new Set<PublishChannel>();
    const badges = [
      `🦋${chSet.has("bluesky") ? "✓" : "○"}`,
      `📝${chSet.has("devto") ? "✓" : "○"}`,
      `📣${chSet.has("postiz") ? "✓" : "○"}`,
      `📢${chSet.has("telegram") ? "✓" : "○"}`,
    ].join(" ");

    lines.push(b(`${n}. ${p.title}`));
    lines.push(`   ${i(p.shortHook.slice(0, 110))}`);
    lines.push(`   📡 Channels: ${badges}`);

    rows.push([
      { text: `📋 #${n} X`, callback_data: `vp:x:${p.ideaId}` },
      { text: `🦋 Bsky`, callback_data: `vp:b:${p.ideaId}` },
      { text: `📧 Email`, callback_data: `vp:n:${p.ideaId}` },
      { text: `📢 TG Copy`, callback_data: `vp:t:${p.ideaId}` },
    ]);
    rows.push([
      { text: `🚀 Post TG`, callback_data: `vp:pub:telegram:${p.ideaId}` },
      { text: `🦋 Post Bsky`, callback_data: `vp:pub:bluesky:${p.ideaId}` },
      { text: `📝 Post Dev.to`, callback_data: `vp:pub:devto:${p.ideaId}` },
      { text: `⚡ Dispatch All`, callback_data: `vp:all:${p.ideaId}` },
    ]);
  });

  if (totalPages > 1) {
    const navRow: InlineKeyboard["inline_keyboard"][number] = [];
    if (safePage > 0) navRow.push({ text: "← Prev", callback_data: `menu:vault:${safePage - 1}` });
    navRow.push({ text: `${safePage + 1} / ${totalPages}`, callback_data: `menu:vault:${safePage}` });
    if (safePage < totalPages - 1) navRow.push({ text: "Next →", callback_data: `menu:vault:${safePage + 1}` });
    rows.push(navRow);
  }

  await sendTelegramMessage(lines.join("\n"), {
    chatId,
    replyMarkup: { inline_keyboard: rows },
  });
}

async function sendRoiMenu(chatId: number): Promise<void> {
  const snap = await getTeamSnapshot();
  const roi = snap.runtime.sourceRoi;
  if (roi.length === 0) {
    await sendTelegramMessage(`📈 ${b("Source ROI")}\n${i("Guardian hasn't computed ROI yet.")}`, { chatId });
    return;
  }
  const lines = [`📈 ${b("Source ROI & Scout Weights")}`, ""];
  for (const r of roi) {
    lines.push(
      `• ${code(r.source.padEnd(13))} Yield ${code(`${r.complaintYieldPct}%`)} (${r.complaints}/${r.rawSignals}) · Pub ${b(r.publishedDrops)} · ${code(`${r.priorityWeight.toFixed(1)}x`)}`,
    );
  }
  await sendTelegramMessage(lines.join("\n"), { chatId });
}

async function handleAction(action: string, chatId: number): Promise<void> {
  if (await handleOutreachAction(action, chatId)) return;

  if (action === "menu:start") {
    await sendTelegramMessage(
      `🛰️ ${b("Sourced Autonomous Studio — Control Center")}\nSelect an operation below:`,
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
  if (action === "menu:queue" || action.startsWith("menu:queue:")) {
    const page = action.startsWith("menu:queue:") ? Number(action.slice("menu:queue:".length)) || 0 : 0;
    await sendQueueMenu(chatId, page);
    return;
  }
  if (action === "menu:vault" || action.startsWith("menu:vault:")) {
    const page = action.startsWith("menu:vault:") ? Number(action.slice("menu:vault:".length)) || 0 : 0;
    await sendVaultMenu(chatId, page);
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
      `🤖 Autopilot is now ${b(next.autopilotEnabled ? "ON 🟢" : "PAUSED ⏸️")}.`,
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
      `▶ Triggered ${b(agentLabel(id))} run (starting within 5s on falcon).`,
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
      `${isPause ? "⏸️ Paused" : "▶ Resumed"} ${b(agentLabel(id))}.`,
      { chatId },
    );
    return;
  }

  if (action.startsWith("dp:")) {
    const [, mode, ideaId] = action.split(":", 3);
    if (!ideaId) return;

    if (mode === "v") {
      await sendDropDossier(chatId, ideaId);
      return;
    }

    const idea = await getIdeaById(ideaId);
    if (!idea) {
      await sendTelegramMessage(`❌ Drop ${code(ideaId)} not found.`, { chatId });
      return;
    }

    if (mode === "d") {
      await upsertIdeaDrop({ ...idea, status: "draft" });
      await sendTelegramMessage(`🗑️ Parked ${b(idea.title)} to drafts.`, { chatId });
      return;
    }

    const updated = await upsertIdeaDrop({
      ...idea,
      status: "published",
      publishedAt: new Date().toISOString(),
      ...(mode === "f" ? { featured: true } : {}),
    });

    if (updated.status !== "published") {
      await sendTelegramMessage(
        `⚠️ Evidence gate held ${b(updated.title)} as ${code(updated.status)}. Review in /admin/pending.`,
        { chatId },
      );
      return;
    }

    if (mode === "pd") {
      const packs = await getDistributionPacks();
      let pack = packs.find((p) => p.ideaId === updated.id);
      if (!pack) {
        pack = await generateDistributionPack(updated);
        await upsertDistributionPack(pack);
      }
      const distOut = await publishAndRecordChannels({ idea: updated, pack });
      const lines = [
        `✅ ${b("Published & Dispatched:")} ${escapeHtml(updated.title)}`,
        `🔗 https://www.getsourced.dev/feed/${escapeHtml(updated.slug)}`,
        "",
        ...distOut.results.map(formatPublishResultLine),
      ];
      await sendTelegramMessage(lines.join("\n"), { chatId });
      return;
    }

    await sendTelegramMessage(
      `✅ ${b(`Published Live${mode === "f" ? " (Featured)" : ""}:`)} ${escapeHtml(updated.title)}\n🔗 https://www.getsourced.dev/feed/${escapeHtml(updated.slug)}`,
      { chatId },
    );
    return;
  }

  if (action.startsWith("vp:")) {
    const parts = action.split(":");
    const mode = parts[1];
    if (!mode) return;

    if (mode === "pub" || mode === "all") {
      const targetChannel = mode === "pub" ? (parts[2] as PublishChannel) : null;
      const ideaId = mode === "pub" ? parts[3] : parts[2];
      if (!ideaId) return;
      if (targetChannel && !PUBLISH_CHANNELS.includes(targetChannel)) return;

      const [packs, idea] = await Promise.all([getDistributionPacks(), getIdeaById(ideaId)]);
      const pack = packs.find((p) => p.ideaId === ideaId);
      if (!pack || !idea) {
        await sendTelegramMessage(`❌ Drop or launch pack for ${code(ideaId)} not found.`, { chatId });
        return;
      }

      const out = await publishAndRecordChannels({
        idea,
        pack,
        ...(targetChannel ? { channels: [targetChannel], force: true } : {}),
      });
      const lines = [
        `📡 ${b(`Distribution Results (${pack.title}):`)}`,
        ...out.results.map(formatPublishResultLine),
      ];
      await sendTelegramMessage(lines.join("\n"), { chatId });
      return;
    }

    const ideaId = parts[2];
    if (!ideaId) return;
    const packs = await getDistributionPacks();
    const pack = packs.find((p) => p.ideaId === ideaId);
    if (!pack) {
      await sendTelegramMessage(`❌ Launch pack for ${code(ideaId)} not found.`, { chatId });
      return;
    }

    if (mode === "t") {
      const idea = await getIdeaById(ideaId);
      const tgText = idea
        ? buildTelegramChannelPayload(idea).text
        : `${pack.title}\n\n${pack.shortHook}\n\n${pack.url}`;
      await sendTelegramMessage(`📢 ${b(`Tap to Copy Telegram Channel Post (${pack.title}):`)}\n${pre(htmlToPlainText(tgText))}`, {
        chatId,
      });
      return;
    }

    const label = mode === "x" ? "X Thread" : mode === "b" ? "Bluesky Post" : "Newsletter Blurb";
    const body =
      mode === "x" ? pack.xThread.join("\n\n---\n\n") : mode === "b" ? pack.blueskyPost : pack.newsletterBlurb;
    await sendTelegramMessage(`📋 ${b(`Tap to Copy ${label} (${pack.title}):`)}\n${pre(body)}`, { chatId });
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
  } else if (cmd === "/outreach") {
    await handleOutreachCommand(args, chatId);
  } else if (cmd === "/autopilot") {
    if (args.length === 0) {
      const snap = await getTeamSnapshot();
      await sendTelegramMessage(
        `🤖 ${b("Autopilot Config")}\n• Status: ${b(snap.config.autopilotEnabled ? "ON 🟢" : "PAUSED ⏸️")}\n• Quiet Alerts: ${code(snap.config.quietAlerts)}\n• Pulse Interval: ${code(`${snap.config.pulseIntervalHours}h`)}\n\n${i("Usage:")} ${code("/autopilot [on|off|quiet on|quiet off|pulse <1-24>]")}`,
        { chatId },
      );
      return;
    }

    if (args[0] === "on" || args[0] === "off") {
      const enabled = args[0] === "on";
      await updateAgentConfig((prev) => ({ ...prev, autopilotEnabled: enabled }));
      await sendTelegramMessage(`🤖 Autopilot set to ${b(enabled ? "ON 🟢" : "PAUSED ⏸️")}.`, { chatId });
    } else if (args[0] === "quiet" && (args[1] === "on" || args[1] === "off")) {
      const quiet = args[1] === "on";
      await updateAgentConfig((prev) => ({ ...prev, quietAlerts: quiet }));
      await sendTelegramMessage(quiet ? "🔕 Quiet Alerts enabled." : "🔔 Live Alerts enabled.", { chatId });
    } else if (args[0] === "pulse" && args[1] && /^\d+$/.test(args[1])) {
      const hrs = Math.max(1, Math.min(24, Number(args[1])));
      await updateAgentConfig((prev) => ({ ...prev, pulseIntervalHours: hrs }));
      await sendTelegramMessage(`📊 Studio Pulse interval set to ${b(`${hrs}h`)}.`, { chatId });
    } else {
      await sendTelegramMessage(`Usage: ${code("/autopilot [on|off|quiet on|quiet off|pulse <1-24>]")}`, { chatId });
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
        { command: "team", description: "7-Agent crew status & controls" },
        { command: "pulse", description: "Send Studio Pulse digest now" },
        { command: "queue", description: "Review & publish pending drops" },
        { command: "vault", description: "Copy Launch Vault distribution packs" },
        { command: "autopilot", description: "Configure autopilot, quiet mode & pulse" },
        { command: "teamlog", description: "Latest 15 crew activity events" },
        { command: "roi", description: "Source complaint yield & Scout weights" },
        { command: "outreach", description: "Outreach team: status, pause, resume, queue" },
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
