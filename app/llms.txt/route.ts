import { listPublishedIdeas } from "@/lib/idea-drops/repository";
import { SITE_URL, truncate } from "@/lib/seo";
import type { IdeaDrop } from "@/types/idea-drop";

export const revalidate = 3600;

function formatSummaryLine(text: string): string {
  return truncate(text.replace(/\s+/g, " ").trim(), 220);
}

export async function GET() {
  let ideas: IdeaDrop[] = [];
  try {
    ideas = await listPublishedIdeas();
  } catch {
    // Graceful fallback when Supabase is unreachable or unconfigured during static builds.
  }

  const lines: string[] = [
    "# Sourced",
    "",
    "> Real complaints, triangulated across platforms into evidence-backed build briefs for Claude Code, Cursor, Windsurf, v0, and Bolt.",
    "",
    "Sourced ingests real complaints from Hacker News, StackExchange, GitHub Issues, Dev.to, Lobsters, Bluesky, DevRant, and Discourse, clusters them by semantic similarity, and only surfaces a problem once 3+ independent people describe the same pain — no generated ideas, no vibes.",
    "",
    "## Key pages",
    "",
    `- [Home](${SITE_URL}/): product overview, pricing, and how the pipeline works.`,
    `- [Feed](${SITE_URL}/feed): the current set of validated startup ideas.`,
    `- [Build with Cursor](${SITE_URL}/build-with/cursor): validated micro-SaaS drops paired with Cursor Composer prompts.`,
    `- [Build with Claude Code](${SITE_URL}/build-with/claude-code): validated micro-SaaS drops paired with Claude Code prompts.`,
    `- [Build with Windsurf](${SITE_URL}/build-with/windsurf): validated micro-SaaS drops paired with Windsurf Cascade prompts.`,
    `- [Build with v0](${SITE_URL}/build-with/v0): validated micro-SaaS drops paired with v0 UI specs.`,
    `- [Build with Bolt](${SITE_URL}/build-with/bolt): validated micro-SaaS drops paired with Bolt.new fullstack prompts.`,
    `- [Methodology](${SITE_URL}/methodology): sources, filtering bar, and live pipeline numbers.`,
    `- [Rejected clusters](${SITE_URL}/rejected): every cluster that didn't clear the bar, shown in full for transparency.`,
  ];

  if (ideas.length > 0) {
    lines.push("", `## Published build briefs (${ideas.length})`, "");
    for (const idea of ideas) {
      const summary = formatSummaryLine(idea.problem?.summary ?? "");
      lines.push(
        `- [${idea.title}](${SITE_URL}/feed/${idea.slug}) (${idea.category}, Demand ${idea.demandScore}/100): ${summary}`,
      );
    }
  }

  lines.push(
    "",
    "## Notes for agents",
    "",
    "- Each idea in the feed links to a full build brief page at /feed/{slug} with problem summary, evidence, matched APIs, and an MVP scope.",
    "- Content is server-rendered; no JavaScript execution is required to read problem/evidence text.",
    "",
  );

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
