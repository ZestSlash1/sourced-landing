import { buildUtmUrl } from "@/lib/agents/distribution-generator";
import type { IdeaDrop } from "@/types/idea-drop";
import type { PublishContext, PublishResult } from "./types";

const DEVTO_ARTICLES_URL = "https://dev.to/api/articles";
const DEVTO_TAGS = ["webdev", "saas", "ai", "buildinpublic"] as const;

function buildDevtoMarkdown(idea: IdeaDrop): string {
  const canonicalUrl = `https://www.getsourced.dev/feed/${idea.slug}`;
  const utmUrl = buildUtmUrl(idea.slug, "devto", "social");
  const platforms = Array.from(new Set(idea.evidence.map((e) => e.platform)));
  const promptPreviewRaw =
    idea.agentPrompts.claudeCode || idea.agentPrompts.cursorWindsurf || idea.agentPrompts.v0Bolt || "";
  const promptPreview = promptPreviewRaw.trim().slice(0, 360);

  const lines: string[] = [
    `## The Problem`,
    "",
    idea.problem.summary,
    "",
    `**Who feels it:** ${idea.problem.whoFeelsIt}`,
    "",
    `## Why Now`,
    "",
    idea.whyNow,
    "",
    `## Observed Evidence (${idea.evidence.length} signals${platforms.length ? ` across ${platforms.join(", ")}` : ""})`,
    "",
    ...idea.evidence.slice(0, 5).map((e) => `- **${e.platform}**: "${e.quote}" ([source](${e.url}))`),
    "",
    `## Weekend MVP Build Brief`,
    "",
    "### Core Loop",
    ...idea.buildBrief.coreLoop.map((step, i) => `${i + 1}. ${step}`),
    "",
    "### In Scope",
    ...idea.buildBrief.mvpScope.map((item) => `- ${item}`),
  ];

  if (idea.buildBrief.explicitlyCut.length > 0) {
    lines.push("", "### Explicitly Cut", ...idea.buildBrief.explicitlyCut.map((item) => `- ${item}`));
  }

  if (promptPreview) {
    lines.push(
      "",
      "## Coding Agent Prompt Preview",
      "",
      "```text",
      `${promptPreview}${promptPreviewRaw.trim().length > 360 ? "…" : ""}`,
      "```",
    );
  }

  lines.push(
    "",
    "---",
    "",
    `Read the full build brief, matched APIs, and full Cursor / Claude Code / v0 prompts on Sourced: [Open ${idea.title}](${utmUrl}) (canonical: ${canonicalUrl}).`,
  );

  return lines.join("\n");
}

export interface DevtoArticleInput {
  title: string;
  markdownBody: string;
  /** Dev.to allows at most 4 tags. */
  tags: string[];
  canonicalUrl: string;
}

export interface DevtoArticleResult {
  status: "published" | "skipped" | "failed";
  externalPostId?: string;
  externalUrl?: string;
  reason?: string;
  retryable?: boolean;
}

/** Posts one article to Dev.to with a canonical URL back to getsourced.dev. */
export async function postDevtoArticle(input: DevtoArticleInput): Promise<DevtoArticleResult> {
  const apiKey = (process.env.DEVTO_API_KEY || "").trim();
  if (!apiKey) {
    return { status: "skipped", reason: "missing_credentials" };
  }

  try {
    const res = await fetch(DEVTO_ARTICLES_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        article: {
          title: input.title,
          published: true,
          body_markdown: input.markdownBody,
          tags: input.tags.slice(0, 4),
          canonical_url: input.canonicalUrl,
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      return {
        status: "failed",
        reason: `HTTP ${res.status}`,
        retryable: res.status === 408 || res.status === 429 || res.status >= 500,
      };
    }

    const data = (await res.json()) as { url?: string; id?: number | string };
    return {
      status: "published",
      ...(data.id !== undefined ? { externalPostId: String(data.id) } : {}),
      ...(data.url ? { externalUrl: data.url } : {}),
    };
  } catch (err) {
    return {
      status: "failed",
      reason: err instanceof Error ? err.message : String(err),
      retryable: true,
    };
  }
}

/**
 * Direct Dev.to article publisher with canonical_url pointing to getsourced.dev.
 */
export async function publishToDevto({ idea }: PublishContext): Promise<PublishResult> {
  const out = await postDevtoArticle({
    title: idea.title,
    markdownBody: buildDevtoMarkdown(idea),
    tags: [...DEVTO_TAGS],
    canonicalUrl: `https://www.getsourced.dev/feed/${idea.slug}`,
  });
  return {
    channel: "devto",
    status: out.status,
    ...(out.reason ? { reason: out.reason } : {}),
    ...(out.externalUrl ? { externalUrl: out.externalUrl } : {}),
  };
}
