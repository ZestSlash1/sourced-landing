import type { IdeaDrop } from "@/types/idea-drop";

export const BUILD_WITH_TOOL_SLUGS = ["cursor", "claude-code", "windsurf", "v0", "bolt"] as const;
export type BuildWithToolSlug = (typeof BUILD_WITH_TOOL_SLUGS)[number];

export type AgentPromptKey = keyof IdeaDrop["agentPrompts"];

export interface BuildWithToolConfig {
  slug: BuildWithToolSlug;
  name: string;
  headline: string;
  description: string;
  promptKey: AgentPromptKey;
  workflowTitle: string;
  workflowSummary: string;
  workflowSteps: string[];
  cliSnippet: string;
}

export const BUILD_WITH_TOOLS: Record<BuildWithToolSlug, BuildWithToolConfig> = {
  cursor: {
    slug: "cursor",
    name: "Cursor",
    headline: "Micro-SaaS Ideas Ready to Build in Cursor",
    description:
      "Evidence-backed micro-SaaS build briefs paired with Cursor Composer prompts, MVP scope cuts, and matched free-tier APIs.",
    promptKey: "cursorWindsurf",
    workflowTitle: "Cursor Composer + .cursorrules Workflow",
    workflowSummary:
      "Feed Sourced's scoped MVP loop and data model straight into Cursor Composer so it ships the core product without scope creep.",
    workflowSteps: [
      "Copy the Cursor/Windsurf prompt and data model from any Sourced brief.",
      "Pin the explicitly-cut list inside .cursorrules so Composer doesn't invent extra auth or dashboard bloat.",
      "Scaffold the matched free-tier APIs and deploy to Vercel in a single weekend sprint.",
    ],
    cliSnippet: "cursor . && # Paste Sourced brief into Composer (Cmd+I) with .cursorrules guardrails",
  },
  "claude-code": {
    slug: "claude-code",
    name: "Claude Code",
    headline: "Micro-SaaS Ideas Ready to Build with Claude Code",
    description:
      "Validated developer-complaint briefs packaged with Claude Code CLI prompts, CLAUDE.md contracts, and tight weekend MVP specs.",
    promptKey: "claudeCode",
    workflowTitle: "Claude Code CLI + CLAUDE.md Spec Loop",
    workflowSummary:
      "Drop Sourced's structured build brief into CLAUDE.md and let Claude Code execute plan -> test -> ship autonomously.",
    workflowSteps: [
      "Save the Sourced build brief and data model into CLAUDE.md at the repo root.",
      "Run Claude Code with the drop's Claude Code prompt to scaffold schema, endpoints, and tests.",
      "Verify each core-loop step against the real user complaints linked in the brief.",
    ],
    cliSnippet: "claude \"Read CLAUDE.md and implement the Sourced MVP core loop with unit tests\"",
  },
  windsurf: {
    slug: "windsurf",
    name: "Windsurf",
    headline: "Micro-SaaS Ideas Ready to Build in Windsurf",
    description:
      "Real-complaint micro-SaaS specs with Windsurf Cascade prompts, API integrations, and strict MVP boundaries.",
    promptKey: "cursorWindsurf",
    workflowTitle: "Windsurf Cascade Multi-File Execution",
    workflowSummary:
      "Pair Windsurf Cascade's multi-file editing with Sourced's explicit MVP scope and free-tier launch stack.",
    workflowSteps: [
      "Open a fresh Next.js or Vite workspace and paste the Sourced prompt into Cascade.",
      "Lock the free-tier stack (Supabase/Vercel/Resend) before Cascade generates migrations.",
      "Ship the single core loop first using the validation criteria in the Sourced dossier.",
    ],
    cliSnippet: "windsurf . && # Trigger Cascade with Sourced MVP prompt + explicit cuts",
  },
  v0: {
    slug: "v0",
    name: "v0",
    headline: "Micro-SaaS Ideas Ready to Prototype in v0",
    description:
      "Validated SaaS concepts with v0 UI generation prompts, clear user workflows, and real evidence quotes.",
    promptKey: "v0Bolt",
    workflowTitle: "v0 UI-First Rapid Validation",
    workflowSummary:
      "Turn Sourced's problem statement and core loop into a clickable v0 interface you can validate with complaining users in hours.",
    workflowSteps: [
      "Paste Sourced's v0/Bolt prompt to generate the primary workflow screen without marketing fluff.",
      "Connect the matched API routes once the core interaction feels crisp.",
      "Share the preview link back into the complaint threads listed in the Sourced evidence section.",
    ],
    cliSnippet: "npx v0@latest add <component> # Or paste Sourced v0 prompt into v0.dev",
  },
  bolt: {
    slug: "bolt",
    name: "Bolt",
    headline: "Micro-SaaS Ideas Ready to Ship in Bolt.new",
    description:
      "Triangulated micro-SaaS build briefs tailored for Bolt.new fullstack sandboxes, complete with data models and free APIs.",
    promptKey: "v0Bolt",
    workflowTitle: "Bolt.new Fullstack Sandbox Sprint",
    workflowSummary:
      "Spin up a live browser-hosted fullstack prototype in Bolt.new straight from Sourced's data model and prompt pack.",
    workflowSteps: [
      "Paste the Sourced v0/Bolt prompt into Bolt.new to scaffold frontend, API routes, and state.",
      "Keep only the 3–5 core-loop steps and defer secondary settings until first user feedback.",
      "Export or deploy directly once the core complaint workflow runs end-to-end.",
    ],
    cliSnippet: "# Paste Sourced v0/Bolt prompt in bolt.new -> deploy live validation prototype",
  },
};

export function isBuildWithToolSlug(value: string): value is BuildWithToolSlug {
  return (BUILD_WITH_TOOL_SLUGS as readonly string[]).includes(value);
}

export function getBuildWithTool(slug: string): BuildWithToolConfig | null {
  return isBuildWithToolSlug(slug) ? BUILD_WITH_TOOLS[slug] : null;
}

export function filterIdeasForBuildTool(ideas: IdeaDrop[], tool: BuildWithToolConfig): IdeaDrop[] {
  const matching = ideas.filter((idea) => {
    const prompt = idea.agentPrompts?.[tool.promptKey];
    return typeof prompt === "string" && prompt.trim().length > 0;
  });
  return matching.length > 0 ? matching : ideas;
}
