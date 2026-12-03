import type { IdeaDrop } from "@/types/idea-drop";
import type { DistributionPack } from "./types";

const BASE_DROP_URL = "https://www.getsourced.dev/feed";

function clampText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function buildDeterministicPack(idea: IdeaDrop): DistributionPack {
  const url = `${BASE_DROP_URL}/${idea.slug}`;
  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const platformLabel = platforms.length ? platforms.join(", ") : "developer forums";
  const mvpItems = idea.buildBrief.mvpScope.slice(0, 2);

  const shortHook = clampText(`${idea.title}: ${idea.problem.summary}`, 220);

  const blueskyBase = `${idea.title} — ${idea.evidence.length} user complaints across ${platformLabel}. ${clampText(idea.problem.summary, 110)} Build brief: ${url}`;
  const blueskyPost =
    blueskyBase.length <= 295
      ? blueskyBase
      : clampText(`${idea.title} (${idea.evidence.length} signals on ${platformLabel}): ${url}`, 295);

  const tweet1 = clampText(
    `1/3 ${idea.title}\n\nSpotted ${idea.evidence.length} recurring complaints across ${platformLabel}: ${idea.problem.summary}`,
    275,
  );
  const tweet2 = clampText(
    `2/3 Weekend MVP scope:\n${mvpItems.map((m) => `• ${m}`).join("\n") || "• Core problem solver"}`,
    275,
  );
  const tweet3 = clampText(`3/3 Full build brief, evidence links & coding agent prompts: ${url}`, 275);

  const newsletterBlurb = [
    `### ${idea.title}`,
    `${idea.problem.summary}`,
    `- **Evidence:** ${idea.evidence.length} signals (${platformLabel})`,
    mvpItems.length ? `- **MVP Scope:** ${mvpItems.join(" · ")}` : null,
    `- [Read the full build brief](${url})`,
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

  const model = process.env.OLLAMA_CLASSIFIER_MODEL ?? "gemma3:4b";
  const prompt = `You are a developer-native Content Creator & Twitter Engager writing crisp, zero-fluff launch copy for a validated micro-SaaS build brief.
Rules:
- Ban hype adjectives ("game-changer", "revolutionary", "10x") and ban emojis.
- Post 1 of x_thread: lead with the concrete workflow pain + ${idea.evidence.length} observed complaints.
- Post 2 of x_thread: show the weekend MVP scope as concrete deliverables.
- Post 3 of x_thread & bluesky_post: MUST include this exact URL: ${fallback.url}

Title: ${idea.title}
Problem: ${idea.problem.summary}
Target user: ${idea.problem.whoFeelsIt}
Evidence count: ${idea.evidence.length}
MVP highlights: ${idea.buildBrief.mvpScope.slice(0, 3).join("; ")}

Return ONLY valid JSON:
{
  "short_hook": string,
  "bluesky_post": string (max 285 chars, must contain ${fallback.url}),
  "x_thread": [string, string, string] (each max 270 chars, 3rd item must contain ${fallback.url})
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

    const shortHook =
      typeof parsed.short_hook === "string" && parsed.short_hook.trim().length > 10
        ? clampText(parsed.short_hook, 220)
        : fallback.shortHook;

    const blueskyCandidate =
      typeof parsed.bluesky_post === "string" && parsed.bluesky_post.includes(fallback.url)
        ? parsed.bluesky_post.trim()
        : fallback.blueskyPost;
    const blueskyPost = blueskyCandidate.length <= 295 ? blueskyCandidate : fallback.blueskyPost;

    let xThread = fallback.xThread;
    if (
      Array.isArray(parsed.x_thread) &&
      parsed.x_thread.length === 3 &&
      parsed.x_thread.every((t) => typeof t === "string" && t.trim().length > 0 && t.trim().length <= 275) &&
      String(parsed.x_thread[2]).includes(fallback.url)
    ) {
      xThread = parsed.x_thread.map((t) => String(t).trim());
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
