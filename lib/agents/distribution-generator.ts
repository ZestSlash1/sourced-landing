import type { IdeaDrop } from "@/types/idea-drop";
import type { DistributionPack } from "./types";

const BASE_DROP_URL = "https://www.getsourced.dev/feed";

export function buildUtmUrl(
  slug: string,
  source: string,
  medium: "social" | "email" = "social",
): string {
  const cleanSlug = encodeURIComponent(slug.trim());
  const cleanSource = encodeURIComponent(source.trim());
  return `${BASE_DROP_URL}/${cleanSlug}?utm_source=${cleanSource}&utm_medium=${medium}&utm_campaign=drop-${cleanSlug}`;
}

function clampText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  if (maxLen <= 1) return clean.slice(0, Math.max(0, maxLen));
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function fitWithUrl(prefix: string, url: string, maxLen: number): string {
  const cleanPrefix = prefix.replace(/\s+/g, " ").trim();
  if (!cleanPrefix) return url.slice(0, maxLen);
  const suffix = ` ${url}`;
  if (cleanPrefix.length + suffix.length <= maxLen) return `${cleanPrefix}${suffix}`;
  const available = Math.max(0, maxLen - suffix.length);
  if (available <= 1) return url.slice(0, maxLen);
  return `${clampText(cleanPrefix, available)}${suffix}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stampBareCanonicalUrl(text: string, canonicalUrl: string, utmUrl: string): string {
  const bareUrlPattern = new RegExp(`${escapeRegExp(canonicalUrl)}(?!\\?)`, "g");
  return text.replace(bareUrlPattern, utmUrl);
}

export function buildDeterministicPack(idea: IdeaDrop): DistributionPack {
  const url = `${BASE_DROP_URL}/${idea.slug}`;
  const blueskyUrl = buildUtmUrl(idea.slug, "bluesky", "social");
  const xUrl = buildUtmUrl(idea.slug, "x", "social");
  const newsletterUrl = buildUtmUrl(idea.slug, "newsletter", "email");

  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const platformLabel = platforms.length ? platforms.join(", ") : "developer forums";
  const mvpItems = idea.buildBrief.mvpScope.slice(0, 2);

  const shortHook = fitWithUrl(`${idea.title}: ${idea.problem.summary}`, xUrl, 220);

  const blueskyBase = `${idea.title} — ${idea.evidence.length} user complaints across ${platformLabel}. ${clampText(idea.problem.summary, 110)} Build brief: ${blueskyUrl}`;
  const blueskyPost =
    blueskyBase.length <= 295
      ? blueskyBase
      : fitWithUrl(`${idea.title} (${idea.evidence.length} signals on ${platformLabel}):`, blueskyUrl, 295);

  const tweet1 = clampText(
    `1/3 ${idea.title}\n\nSpotted ${idea.evidence.length} recurring complaints across ${platformLabel}: ${idea.problem.summary}`,
    275,
  );
  const tweet2 = clampText(
    `2/3 Weekend MVP scope:\n${mvpItems.map((m) => `• ${m}`).join("\n") || "• Core problem solver"}`,
    275,
  );
  const tweet3 = fitWithUrl("3/3 Full build brief, evidence links & coding agent prompts:", xUrl, 275);

  const newsletterBlurb = [
    `### ${idea.title}`,
    `${idea.problem.summary}`,
    `- **Evidence:** ${idea.evidence.length} signals (${platformLabel})`,
    mvpItems.length ? `- **MVP Scope:** ${mvpItems.join(" · ")}` : null,
    `- [Read the full build brief](${newsletterUrl})`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    ideaId: idea.id,
    slug: idea.slug,
    title: idea.title,
    url,
    shortHook,
    blueskyPost,
    xThread: [tweet1, tweet2, tweet3],
    newsletterBlurb,
    generatedAt: new Date().toISOString(),
  };
}

interface RawOllamaPack {
  short_hook?: unknown;
  bluesky_post?: unknown;
  x_thread?: unknown;
}

export async function generateDistributionPack(idea: IdeaDrop): Promise<DistributionPack> {
  const fallback = buildDeterministicPack(idea);
  const ollamaUrl = process.env.OLLAMA_URL;
  if (!ollamaUrl) return fallback;

  const blueskyUrl = buildUtmUrl(idea.slug, "bluesky", "social");
  const xUrl = buildUtmUrl(idea.slug, "x", "social");

  const model = process.env.OLLAMA_CLASSIFIER_MODEL ?? "gemma3:4b";
  const prompt = `You are a developer-native Content Creator & Twitter Engager writing crisp, zero-fluff launch copy for a validated micro-SaaS build brief.
Rules:
- Ban hype adjectives ("game-changer", "revolutionary", "10x") and ban emojis.
- short_hook: MUST include this exact UTM URL: ${xUrl}
- Post 1 of x_thread: lead with the concrete workflow pain + ${idea.evidence.length} observed complaints.
- Post 2 of x_thread: show the weekend MVP scope as concrete deliverables.
- Post 3 of x_thread: MUST include this exact UTM URL: ${xUrl}
- bluesky_post: MUST include this exact UTM URL: ${blueskyUrl}

Title: ${idea.title}
Problem: ${idea.problem.summary}
Target user: ${idea.problem.whoFeelsIt}
Evidence count: ${idea.evidence.length}
MVP highlights: ${idea.buildBrief.mvpScope.slice(0, 3).join("; ")}

Return ONLY valid JSON:
{
  "short_hook": string (max 220 chars, must contain ${xUrl}),
  "bluesky_post": string (max 285 chars, must contain ${blueskyUrl}),
  "x_thread": [string, string, string] (each max 270 chars, 3rd item must contain ${xUrl})
}`;

  try {
    const res = await fetch(`${ollamaUrl.replace(/\/+$/, "")}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt,
        format: "json",
        stream: false,
        options: { temperature: 0.2, num_predict: 500 },
      }),
      signal: AbortSignal.timeout(35_000),
    });

    if (!res.ok) return fallback;
    const body = (await res.json()) as { response?: string };
    const text = body.response ?? "";
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end === -1 || end < start) return fallback;

    const parsed = JSON.parse(text.slice(start, end + 1)) as RawOllamaPack;

    let shortHook = fallback.shortHook;
    if (typeof parsed.short_hook === "string" && parsed.short_hook.trim().length > 10) {
      const stampedShort = stampBareCanonicalUrl(parsed.short_hook.trim(), fallback.url, xUrl);
      if (stampedShort.includes(xUrl)) {
        shortHook = stampedShort.length <= 220 ? stampedShort : fallback.shortHook;
      } else {
        shortHook = fitWithUrl(stampedShort, xUrl, 220);
      }
    }

    const blueskyCandidate =
      typeof parsed.bluesky_post === "string"
        ? stampBareCanonicalUrl(parsed.bluesky_post.trim(), fallback.url, blueskyUrl)
        : "";
    const blueskyPost =
      blueskyCandidate.includes(blueskyUrl) && blueskyCandidate.length <= 295
        ? blueskyCandidate
        : fallback.blueskyPost;

    let xThread = fallback.xThread;
    if (
      Array.isArray(parsed.x_thread) &&
      parsed.x_thread.length === 3 &&
      parsed.x_thread.every((t) => typeof t === "string" && t.trim().length > 0)
    ) {
      const stampedThread = parsed.x_thread.map((t, idx) =>
        idx === 2 ? stampBareCanonicalUrl(String(t).trim(), fallback.url, xUrl) : String(t).trim(),
      );
      if (stampedThread.every((t) => t.length <= 275) && stampedThread[2].includes(xUrl)) {
        xThread = stampedThread;
      }
    }

    return {
      ...fallback,
      shortHook,
      blueskyPost,
      xThread,
      generatedAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}
