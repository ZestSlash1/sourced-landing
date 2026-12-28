/**
 * Copy generator for the outreach crew (spec §3.4 / §4).
 *
 * Contract:
 *  - The LLM (Ollama on falcon, else OmniRoute) writes PROSE ONLY. Code stamps
 *    the UTM link, enforces channel length limits, and rejects hype/emoji output.
 *  - Every generator has a deterministic fallback, so a cold LLM never blocks a
 *    campaign and tests never touch the network (inject `deps.llm`).
 */
import "server-only";
import type { IdeaDrop } from "@/types/idea-drop";
import { graphemeCount, truncateGraphemes } from "@/lib/agents/publishers/bluesky";
import { omniRouteHeaders } from "@/lib/llm/providers/omniroute";
import type { HookStyle, OutreachChannel } from "./types";
import {
  buildDropUtmUrl,
  buildOutreachUrl,
  buildPulseUtmUrl,
  digestCampaign,
  SITE_BASE_URL,
} from "./utm";

/** Per-channel hard limits (graphemes). URLs are budgeted at full length to stay safe. */
export const CHANNEL_TEXT_LIMITS: Partial<Record<OutreachChannel, number>> = {
  postiz_x: 275,
  bluesky: 295,
  postiz_linkedin: 1300,
};

const LLM_TIMEOUT_MS = 35_000;

/** Returns parsed JSON from the model, or null when no provider is available / the call fails. */
export type CopyLlm = (prompt: string) => Promise<Record<string, unknown> | null>;

export interface CopyDeps {
  llm?: CopyLlm;
}

/* ------------------------------------------------------------------ */
/* LLM transport                                                       */
/* ------------------------------------------------------------------ */

function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function hasCopyLlm(): boolean {
  return Boolean(process.env.OLLAMA_URL || process.env.OMNIROUTE_URL);
}

async function callOllama(prompt: string): Promise<Record<string, unknown> | null> {
  const ollamaUrl = process.env.OLLAMA_URL;
  if (!ollamaUrl) return null;
  const model = process.env.OLLAMA_CLASSIFIER_MODEL ?? "gemma3:4b";
  const res = await fetch(`${ollamaUrl.replace(/\/+$/, "")}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt,
      format: "json",
      ...(model.startsWith("qwen3") ? { think: false } : {}),
      stream: false,
      options: { temperature: 0.4, num_predict: 700 },
    }),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { response?: string };
  return parseJsonObject(body.response ?? "");
}

async function callOmniRoute(prompt: string): Promise<Record<string, unknown> | null> {
  const url = process.env.OMNIROUTE_URL;
  if (!url) return null;
  const model = process.env.OMNIROUTE_DRAFT_MODEL ?? "gemini/gemini-3-flash-preview";
  const res = await fetch(`${url.replace(/\/+$/, "")}/v1/chat/completions`, {
    method: "POST",
    headers: omniRouteHeaders(),
    body: JSON.stringify({
      model,
      stream: false,
      response_format: { type: "json_object" },
      temperature: 0.4,
      messages: [
        { role: "system", content: "You write developer-native social copy. Output ONLY one valid JSON object." },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return parseJsonObject(body.choices?.[0]?.message?.content ?? "");
}

/** Default transport: Ollama first (falcon), OmniRoute second. Never throws. */
export const defaultCopyLlm: CopyLlm = async (prompt) => {
  for (const attempt of [callOllama, callOmniRoute]) {
    try {
      const out = await attempt(prompt);
      if (out) return out;
    } catch {
      // try the next provider
    }
  }
  return null;
};

/* ------------------------------------------------------------------ */
/* Prose hygiene                                                       */
/* ------------------------------------------------------------------ */

const EMOJI_RE = /[\uD83C-\uD83E][\uDC00-\uDFFF]|[☀-➿️‍]/g;
const HYPE_RE = /game[- ]?chang|revolution|\b10x\b|supercharge|skyrocket|unlock the power|next[- ]level|disrupt|🚀/i;

export function stripEmoji(text: string): string {
  return text.replace(EMOJI_RE, "");
}

export function containsHype(text: string): boolean {
  return HYPE_RE.test(text);
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Prose is acceptable only if non-trivial, hype-free, and URL-free (code adds the link). */
function acceptProse(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const prose = squash(stripEmoji(value));
  if (prose.length < 15 || graphemeCount(prose) > maxLen) return null;
  if (containsHype(prose) || /https?:\/\//i.test(prose)) return null;
  return prose;
}

/** `prose + " " + url` with the prose shortened (never the URL) to respect `maxLen`. */
export function fitProseWithUrl(prose: string, url: string, maxLen: number): string {
  const clean = squash(prose);
  const room = maxLen - graphemeCount(url) - 1;
  if (room < 12) return url;
  return `${truncateGraphemes(clean, room)} ${url}`;
}

/** Hard-limit a part that carries no URL. */
function fitProse(prose: string, maxLen: number): string {
  return truncateGraphemes(squash(prose), maxLen);
}

function clamp(text: string, max: number): string {
  const clean = squash(text);
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/* ------------------------------------------------------------------ */
/* Drop facts                                                          */
/* ------------------------------------------------------------------ */

interface DropFacts {
  title: string;
  summary: string;
  who: string;
  evidenceCount: number;
  platforms: string;
  quote: string | null;
  quotePlatform: string | null;
  mvp: string[];
}

function dropFacts(idea: IdeaDrop): DropFacts {
  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const first = idea.evidence[0];
  return {
    title: idea.title,
    summary: squash(idea.problem.summary),
    who: squash(idea.problem.whoFeelsIt),
    evidenceCount: idea.evidence.length,
    platforms: platforms.length ? platforms.join(", ") : "developer forums",
    quote: first ? clamp(first.quote.replace(/^["“]|["”]$/g, ""), 110) : null,
    quotePlatform: first ? first.platform : null,
    mvp: idea.buildBrief.mvpScope.slice(0, 3),
  };
}

/* ------------------------------------------------------------------ */
/* Drop single post                                                    */
/* ------------------------------------------------------------------ */

export function fallbackDropProse(idea: IdeaDrop, hookStyle: HookStyle): string {
  const f = dropFacts(idea);
  switch (hookStyle) {
    case "pain_stat":
      return `${f.evidenceCount} separate complaints across ${f.platforms} describe the same gap. ${f.title}: ${f.summary}`;
    case "contrarian":
      return `Most weekend projects start from a clever idea. This one starts from a complaint people keep repeating. ${f.title}: ${f.summary}`;
    case "builder_prompt": {
      const scope = f.mvp.slice(0, 2).join("; ") || "the core loop only";
      return `Weekend build: ${f.title}. Scope it to ${scope}. The full brief includes ready agent prompts.`;
    }
    case "story":
    default:
      return f.quote
        ? `Someone on ${f.quotePlatform} wrote: "${f.quote}" ${Math.max(0, f.evidenceCount - 1)} more said something similar. ${f.title}.`
        : `${f.who} keep hitting the same wall. ${f.title}: ${f.summary}`;
  }
}

const HOOK_BRIEFS: Record<HookStyle, string> = {
  pain_stat: "Lead with the concrete number of complaints and the specific workflow pain.",
  contrarian: "Open with a mild contrarian observation about how builders pick ideas, then land on this problem.",
  builder_prompt: "Address a builder directly: what to build this weekend, scoped to the MVP, with a nudge toward the agent prompts.",
  story: "Open with one short quote from a real complaint and the fact that others said the same.",
};

function dropPrompt(idea: IdeaDrop, hookStyle: HookStyle, maxLen: number): string {
  const f = dropFacts(idea);
  return `You write crisp, zero-fluff posts for developers about a validated micro-SaaS idea.
Rules: no emojis, no hype words (game-changer, revolutionary, 10x), no hashtags, NO URLs (a link is appended automatically), plain sentences.
Angle: ${HOOK_BRIEFS[hookStyle]}
Title: ${f.title}
Problem: ${f.summary}
Who feels it: ${f.who}
Complaints observed: ${f.evidenceCount} on ${f.platforms}
${f.quote ? `Example complaint: "${f.quote}"` : ""}
MVP highlights: ${f.mvp.join("; ")}

Return ONLY JSON: {"text": string (max ${maxLen} characters)}`;
}

export async function generateDropSingle(
  idea: IdeaDrop,
  hookStyle: HookStyle,
  channel: OutreachChannel,
  deps: CopyDeps = {},
): Promise<{ text: string; utmUrl: string }> {
  const limit = CHANNEL_TEXT_LIMITS[channel] ?? 275;
  const utmUrl = buildDropUtmUrl(idea.slug, channel, hookStyle);
  const proseBudget = Math.max(40, limit - graphemeCount(utmUrl) - 1);

  let prose: string | null = null;
  if (deps.llm) {
    const out = await deps.llm(dropPrompt(idea, hookStyle, proseBudget)).catch(() => null);
    prose = acceptProse(out?.text, proseBudget);
  }
  return { text: fitProseWithUrl(prose ?? fallbackDropProse(idea, hookStyle), utmUrl, limit), utmUrl };
}

/* ------------------------------------------------------------------ */
/* Drop thread                                                         */
/* ------------------------------------------------------------------ */

export function fallbackDropThread(idea: IdeaDrop, hookStyle: HookStyle): string[] {
  const f = dropFacts(idea);
  const opener = fallbackDropProse(idea, hookStyle);
  const scope = f.mvp.length ? f.mvp.map((m) => `- ${m}`).join("\n") : "- The core problem solver only";
  return [
    opener,
    `The weekend scope:\n${scope}`,
    `Evidence, build brief and agent prompts for ${f.title}:`,
  ];
}

export async function generateDropThread(
  idea: IdeaDrop,
  hookStyle: HookStyle,
  channel: OutreachChannel,
  deps: CopyDeps = {},
): Promise<{ threadParts: string[]; utmUrl: string }> {
  const limit = CHANNEL_TEXT_LIMITS[channel] ?? 275;
  const utmUrl = buildDropUtmUrl(idea.slug, channel, hookStyle);

  let parts: string[] | null = null;
  if (deps.llm) {
    const prompt = `${dropPrompt(idea, hookStyle, limit - 5)}

Instead return a 3-post thread as JSON: {"parts": [string, string, string]}.
Post 1 = the hook. Post 2 = the concrete weekend MVP scope. Post 3 = a one-line pointer to the full brief (do not include a URL).
Each post max ${limit - graphemeCount(utmUrl) - 5} characters.`;
    const out = await deps.llm(prompt).catch(() => null);
    const raw = out?.parts;
    if (Array.isArray(raw) && raw.length === 3) {
      const accepted = raw.map((p) => acceptProse(p, limit - graphemeCount(utmUrl) - 2));
      if (accepted.every((p): p is string => p !== null)) parts = accepted;
    }
  }
  const prose = parts ?? fallbackDropThread(idea, hookStyle);
  const threadParts = prose.map((p, i) =>
    i === prose.length - 1 ? fitProseWithUrl(p, utmUrl, limit) : fitProse(p, limit),
  );
  return { threadParts, utmUrl };
}

/* ------------------------------------------------------------------ */
/* Dev.to article                                                      */
/* ------------------------------------------------------------------ */

function devtoTags(idea: IdeaDrop): string[] {
  const candidates = ["saas", "webdev", ...idea.tags, idea.category];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of candidates) {
    const tag = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (tag.length < 2 || tag.length > 20 || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length === 4) break;
  }
  return tags;
}

export async function generateDevtoArticle(
  idea: IdeaDrop,
  hookStyle: HookStyle,
  deps: CopyDeps = {},
): Promise<{ title: string; markdownBody: string; tags: string[]; utmUrl: string }> {
  const f = dropFacts(idea);
  const utmUrl = buildDropUtmUrl(idea.slug, "devto", hookStyle);

  let intro: string | null = null;
  if (deps.llm) {
    const out = await deps.llm(
      `${dropPrompt(idea, hookStyle, 600)}\nWrite a 2-3 sentence article introduction instead. Return ONLY JSON: {"intro": string}`,
    ).catch(() => null);
    intro = acceptProse(out?.intro, 600);
  }
  intro = intro ?? `${f.summary} ${f.evidenceCount} complaints across ${f.platforms} point at the same gap, which makes it a solid candidate for a solo weekend build.`;

  const evidenceLines = idea.evidence
    .slice(0, 4)
    .map((e) => `- ${e.platform}${e.subforum ? ` (${e.subforum})` : ""}: "${clamp(e.quote, 140)}"`)
    .join("\n");
  const mvpLines = idea.buildBrief.mvpScope.map((m) => `- ${m}`).join("\n");
  const cutLines = idea.buildBrief.explicitlyCut.slice(0, 4).map((m) => `- ${m}`).join("\n");
  const loopLines = idea.buildBrief.coreLoop.map((step, i) => `${i + 1}. ${step}`).join("\n");

  const markdownBody = [
    intro,
    `## Who feels this`,
    f.who,
    `## What people are saying`,
    evidenceLines,
    `## The core loop`,
    loopLines,
    `## Weekend MVP scope`,
    `In:\n${mvpLines}`,
    cutLines ? `Deliberately out:\n${cutLines}` : "",
    `## Build it`,
    `Estimated effort: about ${idea.difficulty.estimatedHours} hours (${idea.difficulty.skillFloor}). The full build brief, matched free-tier APIs and agent prompts are on [Sourced](${utmUrl}).`,
  ]
    .filter((block) => block.length > 0)
    .join("\n\n");

  return { title: clamp(`${idea.title}: a validated weekend build`, 120), markdownBody, tags: devtoTags(idea), utmUrl };
}

/* ------------------------------------------------------------------ */
/* Pain pulse                                                          */
/* ------------------------------------------------------------------ */

export interface PulseTheme {
  /** Normalized problem statement or domain label. */
  theme: string;
  complaintCount: number;
  sources: string[];
  /** Up to 2 short real complaint excerpts. */
  examples: string[];
}

export function fallbackPulseProse(t: PulseTheme, hookStyle: HookStyle): string {
  const sources = t.sources.length ? t.sources.slice(0, 3).join(", ") : "developer forums";
  const example = t.examples[0] ? clamp(t.examples[0], 110) : null;
  switch (hookStyle) {
    case "pain_stat":
      return `${t.complaintCount} new complaints in the last 48 hours on ${sources}: ${t.theme}.`;
    case "contrarian":
      return `Nobody is shipping a fix for this yet, and ${t.complaintCount} people complained about it in 48 hours: ${t.theme}.`;
    case "builder_prompt":
      return `Looking for a weekend project? ${t.complaintCount} people on ${sources} are asking for a fix: ${t.theme}.`;
    case "story":
    default:
      return example
        ? `Overheard on ${sources}: "${example}" It was one of ${t.complaintCount} similar complaints today.`
        : `${t.complaintCount} complaints on ${sources} today, all about ${t.theme}.`;
  }
}

export async function generatePainPulsePost(
  theme: PulseTheme,
  hookStyle: HookStyle,
  channel: OutreachChannel,
  dateKey: string,
  deps: CopyDeps = {},
): Promise<{ text: string; utmUrl: string }> {
  const limit = CHANNEL_TEXT_LIMITS[channel] ?? 275;
  const utmUrl = buildPulseUtmUrl(dateKey, channel, hookStyle);
  const budget = Math.max(40, limit - graphemeCount(utmUrl) - 1);

  let prose: string | null = null;
  if (deps.llm) {
    const out = await deps.llm(
      `You write crisp, zero-fluff posts for developers. Rules: no emojis, no hype words, no hashtags, NO URLs.
Angle: ${HOOK_BRIEFS[hookStyle]}
Today's recurring complaint theme: ${theme.theme}
Complaints in the last 48h: ${theme.complaintCount} on ${theme.sources.join(", ")}
${theme.examples.map((e) => `Example: "${clamp(e, 110)}"`).join("\n")}

Return ONLY JSON: {"text": string (max ${budget} characters)}`,
    ).catch(() => null);
    prose = acceptProse(out?.text, budget);
  }
  return { text: fitProseWithUrl(prose ?? fallbackPulseProse(theme, hookStyle), utmUrl, limit), utmUrl };
}

/* ------------------------------------------------------------------ */
/* Weekly digest (deterministic: email must be reliable and auditable) */
/* ------------------------------------------------------------------ */

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export interface WeeklyDigest {
  subject: string;
  text: string;
  html: string;
  label: string;
  utmUrl: string;
}

export function buildWeeklyDigest(drops: IdeaDrop[], weekKey: string, hookStyle: HookStyle = "story"): WeeklyDigest {
  const campaign = digestCampaign(weekKey);
  const feedUrl = buildOutreachUrl({ path: "/feed", channel: "email", campaign, hookStyle });
  const entries = drops.map((d) => ({
    title: d.title,
    summary: clamp(d.problem.summary, 160),
    score: d.demandScore,
    signals: d.evidence.length,
    url: buildOutreachUrl({
      path: `/feed/${encodeURIComponent(d.slug)}`,
      channel: "email",
      campaign,
      hookStyle,
    }),
  }));

  const subject = `Sourced weekly: ${entries.length} validated idea${entries.length === 1 ? "" : "s"} worth building`;
  const text = [
    "The strongest demand signals Sourced found this week:",
    "",
    ...entries.map((e, i) => `${i + 1}. ${e.title} (${e.score}% demand, ${e.signals} signals)\n   ${e.summary}\n   ${e.url}`),
    "",
    `Browse every drop: ${feedUrl}`,
    "",
    `Unsubscribe: ${SITE_BASE_URL}/api/track/opt-out`,
  ].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#0b0b0f;color:#e4e4e7;font-family:Arial,Helvetica,sans-serif;">
<div style="max-width:560px;margin:0 auto;padding:32px 24px;">
<p style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#a78bfa;margin:0 0 12px;">Sourced weekly</p>
<h1 style="font-size:22px;line-height:1.3;margin:0 0 24px;color:#fafafa;">The strongest demand signals this week</h1>
${entries
  .map(
    (e) => `<div style="border:1px solid #27272a;border-radius:12px;padding:16px;margin:0 0 12px;background:#111116;">
<a href="${escapeHtml(e.url)}" style="color:#fafafa;font-size:16px;font-weight:bold;text-decoration:none;">${escapeHtml(e.title)}</a>
<p style="margin:6px 0 8px;font-size:14px;line-height:1.5;color:#a1a1aa;">${escapeHtml(e.summary)}</p>
<span style="font-size:12px;color:#a78bfa;">${e.score}% demand &middot; ${e.signals} signals</span>
</div>`,
  )
  .join("\n")}
<p style="margin:24px 0 0;"><a href="${escapeHtml(feedUrl)}" style="color:#a78bfa;">Browse every drop</a></p>
<p style="margin:24px 0 0;font-size:12px;color:#71717a;"><a href="${SITE_BASE_URL}/api/track/opt-out" style="color:#71717a;">Unsubscribe</a></p>
</div></body></html>`;

  return { subject, text, html, label: `Weekly digest ${weekKey}`, utmUrl: feedUrl };
}
