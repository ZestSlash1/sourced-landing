import { describe, expect, it } from "vitest";
import type { IdeaDrop } from "@/types/idea-drop";
import { compileSquadBundle } from "../compiler";
import { matchSquadForIdea } from "../matcher";

const sampleIdea: IdeaDrop = {
  id: "sourced-2026-12-03-002",
  slug: "invoice-dunning-bot",
  title: "Invoice Dunning Bot",
  category: "Billing & Finance",
  demandScore: 85,
  tags: ["billing", "saas"],
  publishedAt: "2026-12-03T00:00:00.000Z",
  tier: "builder",
  problem: {
    summary: "Freelancers lose 8% of revenue to silent failed card renewals.",
    whoFeelsIt: "Solo SaaS founders and agencies",
  },
  evidence: [
    { platform: "hackernews", quote: "Dunning emails go to spam", url: "https://news.ycombinator.com/item?id=2", date: "2026-12-01" },
    { platform: "github", quote: "Need webhook retry for failed invoices", url: "https://github.com/ex/2", date: "2026-12-01" },
    { platform: "devto", quote: "Stripe dunning customization is rigid", url: "https://dev.to/ex/2", date: "2026-12-01" },
  ],
  whyNow: "Subscription churn spikes when card-expiry notifications look automated.",
  buildBrief: {
    coreLoop: ["Ingest failed invoice webhook", "Queue personalized 3-step follow-up", "Mark recovered"],
    mvpScope: ["Webhook listener", "Plain-text email sequence", "Recovery dashboard"],
    explicitlyCut: ["Multi-currency tax engine", "Native iOS app"],
    dataModel: [{ name: "DunningCase", fields: "id, customer_email, amount_cents, status" }],
  },
  matchedApis: [
    { name: "Resend", purpose: "Send plain-text recovery emails", freeTierLimit: "3,000/mo", sourceUrl: "https://resend.com" },
  ],
  launchStack: [
    { layer: "hosting", tool: "Vercel", freeTierNote: "Hobby free" },
    { layer: "payments", tool: "Razorpay", freeTierNote: "2% fee" },
  ],
  agentPrompts: {
    claudeCode: "Build Invoice Dunning Bot",
    cursorWindsurf: "Build Invoice Dunning Bot",
    v0Bolt: "Build Invoice Dunning Bot",
  },
  difficulty: {
    soloWeekendProject: true,
    estimatedHours: 12,
    skillFloor: "intermediate",
  },
  status: "published",
};

describe("compileSquadBundle", () => {
  it("compiles Claude Code .claude/agents/*.md files plus CLAUDE-SQUAD.md with explicitlyCut constraints", () => {
    const squad = matchSquadForIdea(sampleIdea);
    const bundle = compileSquadBundle(sampleIdea, squad, "claude");

    expect(bundle.format).toBe("claude");
    expect(bundle.files.length).toBe(squad.length + 1);
    expect(bundle.files.some((f) => f.path === "CLAUDE-SQUAD.md")).toBe(true);

    const agentFiles = bundle.files.filter((f) => f.path.startsWith(".claude/agents/"));
    expect(agentFiles.length).toBe(squad.length);
    for (const file of agentFiles) {
      expect(file.content).toContain("---");
      expect(file.content).toContain("Invoice Dunning Bot");
      expect(file.content).toContain("Multi-currency tax engine");
    }

    expect(bundle.installSh).toContain("mkdir -p");
    expect(bundle.installSh).toContain(".claude/agents/");
    expect(bundle.installPs1).toContain("New-Item -ItemType Directory -Force");
  });

  it("compiles Antigravity .agents/skills/sourced-*/SKILL.md files with valid frontmatter", () => {
    const squad = matchSquadForIdea(sampleIdea);
    const bundle = compileSquadBundle(sampleIdea, squad, "antigravity");

    expect(bundle.format).toBe("antigravity");
    expect(bundle.files.length).toBe(squad.length);
    for (const file of bundle.files) {
      expect(file.path).toMatch(/^\.agents\/skills\/sourced-[a-z0-9-]+\/SKILL\.md$/);
      expect(file.content).toMatch(/^---\nname: sourced-[a-z0-9-]+\ndescription:/);
      expect(file.content).toContain("Native iOS app");
    }
  });
});
