import type { IdeaDrop } from "@/types/idea-drop";

export function makeIdea(overrides: Partial<IdeaDrop> = {}): IdeaDrop {
  return {
    id: "sourced-2026-12-01-001",
    slug: "invoice-chaser",
    title: "Invoice Chaser",
    category: "finance",
    demandScore: 82,
    tags: ["invoicing", "freelance"],
    publishedAt: "2026-12-01T00:00:00.000Z",
    tier: "free",
    problem: {
      summary: "Freelancers lose hours chasing late invoices by hand.",
      whoFeelsIt: "Solo freelancers",
    },
    evidence: [
      { platform: "reddit", quote: "I spend Fridays writing polite nagging emails", url: "https://r/1", date: "2026-11-30" },
      { platform: "hackernews", quote: "Why is chasing payment still manual", url: "https://hn/2", date: "2026-11-29" },
      { platform: "reddit", quote: "Late payers are the worst part of freelancing", url: "https://r/3", date: "2026-11-28" },
    ],
    whyNow: "now",
    buildBrief: {
      coreLoop: ["Import invoices", "Detect overdue", "Send reminder"],
      mvpScope: ["CSV import", "Overdue detector", "Email reminders"],
      explicitlyCut: ["Payments"],
      dataModel: [],
    },
    matchedApis: [],
    launchStack: [],
    agentPrompts: { claudeCode: "", cursorWindsurf: "", v0Bolt: "" },
    difficulty: { soloWeekendProject: true, estimatedHours: 12, skillFloor: "beginner" },
    status: "published",
    ...overrides,
  } as IdeaDrop;
}
