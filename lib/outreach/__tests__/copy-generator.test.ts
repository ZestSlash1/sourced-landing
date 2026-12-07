import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { IdeaDrop } from "@/types/idea-drop";
import { graphemeCount } from "@/lib/agents/publishers/bluesky";
import {
  buildWeeklyDigest,
  containsHype,
  generateDevtoArticle,
  generateDropSingle,
  generateDropThread,
  generatePainPulsePost,
  stripEmoji,
} from "../copy-generator";
import { HOOK_STYLES } from "../types";
import { buildDropUtmUrl, buildPulseUtmUrl, canonicalDropUrl } from "../utm";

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

describe("utm builders", () => {
  it("stamps source, medium, campaign and utm_content=<hook_style>", () => {
    const url = buildDropUtmUrl("invoice-chaser", "postiz_x", "pain_stat");
    expect(url).toBe(
      "https://www.getsourced.dev/feed/invoice-chaser?utm_source=x&utm_medium=social&utm_campaign=drop-invoice-chaser&utm_content=pain_stat",
    );
  });

  it("maps each channel to its utm_source and uses email medium for email", () => {
    expect(buildDropUtmUrl("s", "postiz_linkedin", "story")).toContain("utm_source=linkedin");
    expect(buildDropUtmUrl("s", "bluesky", "story")).toContain("utm_source=bluesky");
    expect(buildDropUtmUrl("s", "devto", "story")).toContain("utm_source=devto");
    expect(buildDropUtmUrl("s", "email", "story")).toContain("utm_medium=email");
  });

  it("builds pulse links against /feed with a pulse-<date> campaign", () => {
    expect(buildPulseUtmUrl("2026-12-08", "bluesky", "contrarian")).toBe(
      "https://www.getsourced.dev/feed?utm_source=bluesky&utm_medium=social&utm_campaign=pulse-2026-12-08&utm_content=contrarian",
    );
  });

  it("keeps the canonical URL clean", () => {
    expect(canonicalDropUrl("invoice-chaser")).toBe("https://www.getsourced.dev/feed/invoice-chaser");
  });
});

describe("prose hygiene", () => {
  it("strips emojis and flags hype words", () => {
    expect(stripEmoji("ship it 🚀 now")).toBe("ship it  now");
    expect(containsHype("a game-changer for devs")).toBe(true);
    expect(containsHype("a plain sentence about invoices")).toBe(false);
  });
});

describe("generateDropSingle", () => {
  it.each(HOOK_STYLES)("deterministic fallback for %s ends with the stamped URL within limits", async (hook) => {
    const idea = makeIdea();
    const x = await generateDropSingle(idea, hook, "postiz_x");
    expect(x.text.endsWith(x.utmUrl)).toBe(true);
    expect(x.utmUrl).toContain(`utm_content=${hook}`);
    expect(graphemeCount(x.text)).toBeLessThanOrEqual(275);

    const bsky = await generateDropSingle(idea, hook, "bluesky");
    expect(bsky.text.endsWith(bsky.utmUrl)).toBe(true);
    expect(graphemeCount(bsky.text)).toBeLessThanOrEqual(295);
  });

  it("uses LLM prose but stamps the URL in code", async () => {
    const llm = vi.fn(async () => ({ text: "Freelancers burn Fridays chasing invoices that should chase themselves." }));
    const out = await generateDropSingle(makeIdea(), "story", "postiz_x", { llm });
    expect(out.text.startsWith("Freelancers burn Fridays")).toBe(true);
    expect(out.text.endsWith(out.utmUrl)).toBe(true);
  });

  it("rejects hype, emoji-only, or URL-bearing LLM output and falls back", async () => {
    for (const bad of [
      "This game-changer revolutionizes invoicing for everyone today",
      "Check https://evil.example/x for invoicing help right now",
      "short",
    ]) {
      const out = await generateDropSingle(makeIdea(), "pain_stat", "postiz_x", { llm: async () => ({ text: bad }) });
      expect(out.text).not.toContain("evil.example");
      expect(out.text).not.toContain("game-changer");
      expect(out.text).toContain("3 separate complaints");
    }
  });

  it("falls back when the LLM returns null or throws", async () => {
    const a = await generateDropSingle(makeIdea(), "pain_stat", "bluesky", { llm: async () => null });
    const b = await generateDropSingle(makeIdea(), "pain_stat", "bluesky", {
      llm: async () => {
        throw new Error("down");
      },
    });
    expect(a.text).toContain("3 separate complaints");
    expect(b.text).toBe(a.text);
  });

  it("shrinks overlong prose, never the URL", async () => {
    const idea = makeIdea({ title: "T".repeat(300) });
    const out = await generateDropSingle(idea, "pain_stat", "bluesky");
    expect(out.text.endsWith(out.utmUrl)).toBe(true);
    expect(graphemeCount(out.text)).toBeLessThanOrEqual(295);
  });
});

describe("generateDropThread", () => {
  it("returns 3 parts with the URL only on the last", async () => {
    const out = await generateDropThread(makeIdea(), "builder_prompt", "postiz_x");
    expect(out.threadParts).toHaveLength(3);
    expect(out.threadParts[0]).not.toContain("https://");
    expect(out.threadParts[2].endsWith(out.utmUrl)).toBe(true);
    for (const p of out.threadParts) expect(graphemeCount(p)).toBeLessThanOrEqual(275);
  });

  it("accepts a valid 3-part LLM thread", async () => {
    const llm = async () => ({
      parts: [
        "Three people asked the same question about late invoices.",
        "The weekend scope is CSV import and an overdue detector.",
        "The full brief and agent prompts are linked here.",
      ],
    });
    const out = await generateDropThread(makeIdea(), "story", "bluesky", { llm });
    expect(out.threadParts[0]).toBe("Three people asked the same question about late invoices.");
    expect(out.threadParts[2].endsWith(out.utmUrl)).toBe(true);
    for (const p of out.threadParts) expect(graphemeCount(p)).toBeLessThanOrEqual(295);
  });

  it("falls back when the LLM returns the wrong number of parts", async () => {
    const out = await generateDropThread(makeIdea(), "story", "postiz_x", { llm: async () => ({ parts: ["only one part here, long enough"] }) });
    expect(out.threadParts).toHaveLength(3);
  });
});

describe("generateDevtoArticle", () => {
  it("builds title, <=4 clean tags and an article linking back with devto UTMs", async () => {
    const out = await generateDevtoArticle(makeIdea(), "pain_stat");
    expect(out.title).toContain("Invoice Chaser");
    expect(out.tags.length).toBeLessThanOrEqual(4);
    for (const t of out.tags) expect(t).toMatch(/^[a-z0-9]+$/);
    expect(out.markdownBody).toContain("utm_source=devto");
    expect(out.markdownBody).toContain("utm_content=pain_stat");
    expect(out.markdownBody).toContain("## Weekend MVP scope");
  });
});

describe("generatePainPulsePost", () => {
  const theme = {
    theme: "CI pipelines that fail silently",
    complaintCount: 7,
    sources: ["reddit", "hackernews"],
    examples: ["my pipeline passed but nothing deployed"],
  };

  it("links to /feed with a pulse campaign and stays within limits", async () => {
    for (const hook of HOOK_STYLES) {
      const out = await generatePainPulsePost(theme, hook, "postiz_x", "2026-12-08");
      expect(out.utmUrl).toContain("utm_campaign=pulse-2026-12-08");
      expect(out.text.endsWith(out.utmUrl)).toBe(true);
      expect(graphemeCount(out.text)).toBeLessThanOrEqual(275);
    }
  });

  it("uses the real complaint count in the pain_stat hook", async () => {
    const out = await generatePainPulsePost(theme, "pain_stat", "bluesky", "2026-12-08");
    expect(out.text).toContain("7 new complaints");
  });
});

describe("buildWeeklyDigest", () => {
  it("renders subject, text and escaped html with per-drop email UTMs", () => {
    const d = makeIdea({ title: "A & B <script>" });
    const out = buildWeeklyDigest([d, makeIdea({ slug: "two", title: "Two" })], "2026-W50");
    expect(out.subject).toBe("Sourced weekly: 2 validated ideas worth building");
    expect(out.text).toContain("utm_campaign=digest-2026-W50");
    expect(out.html).toContain("A &amp; B &lt;script&gt;");
    expect(out.html).not.toContain("<script>");
    expect(out.text).toContain("utm_medium=email");
    expect(out.html).toContain("opt-out");
  });
});
