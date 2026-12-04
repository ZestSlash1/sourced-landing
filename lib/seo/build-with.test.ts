import { describe, expect, it } from "vitest";
import {
  BUILD_WITH_TOOL_SLUGS,
  filterIdeasForBuildTool,
  getBuildWithTool,
} from "./build-with";
import type { IdeaDrop } from "@/types/idea-drop";

function makeIdea(overrides: Partial<IdeaDrop> = {}): IdeaDrop {
  return {
    id: "idea-1",
    slug: "sample-drop",
    title: "Sample Drop",
    category: "DevTools",
    demandScore: 84,
    tags: [],
    publishedAt: "2026-12-01T00:00:00.000Z",
    tier: "free",
    problem: { summary: "Developers waste hours debugging webhook retries.", whoFeelsIt: "Indie hackers" },
    evidence: [],
    whyNow: "Webhook volume grew.",
    buildBrief: { coreLoop: [], mvpScope: [], explicitlyCut: [], dataModel: [] },
    matchedApis: [],
    launchStack: [],
    agentPrompts: { claudeCode: "", cursorWindsurf: "", v0Bolt: "" },
    difficulty: { soloWeekendProject: true, estimatedHours: 12, skillFloor: "beginner" },
    status: "published",
    ...overrides,
  };
}

describe("build-with tools", () => {
  it("supports all 5 target AI coding tools", () => {
    expect(BUILD_WITH_TOOL_SLUGS).toEqual(["cursor", "claude-code", "windsurf", "v0", "bolt"]);
    for (const slug of BUILD_WITH_TOOL_SLUGS) {
      const cfg = getBuildWithTool(slug);
      expect(cfg).not.toBeNull();
      expect(cfg?.workflowSteps.length).toBeGreaterThanOrEqual(3);
    }
    expect(getBuildWithTool("unknown-ide")).toBeNull();
  });

  it("filters published drops by matching tool prompt and falls back cleanly", () => {
    const withClaude = makeIdea({
      id: "c1",
      agentPrompts: { claudeCode: "Build X", cursorWindsurf: "", v0Bolt: "" },
    });
    const withCursor = makeIdea({
      id: "c2",
      agentPrompts: { claudeCode: "", cursorWindsurf: "Compose Y", v0Bolt: "" },
    });

    const claudeCfg = getBuildWithTool("claude-code")!;
    expect(filterIdeasForBuildTool([withClaude, withCursor], claudeCfg).map((i) => i.id)).toEqual(["c1"]);

    const v0Cfg = getBuildWithTool("v0")!;
    expect(filterIdeasForBuildTool([withClaude, withCursor], v0Cfg).map((i) => i.id)).toEqual(["c1", "c2"]);
  });
});
