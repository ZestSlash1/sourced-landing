import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

describe("uipeak.io & BoardUI component primitives and integrations", () => {
  it("exports all uipeak tactile controls", async () => {
    const mod = await import("@/components/uipeak/tactile-controls");
    expect(typeof mod.TactileSwitch).toBe("function");
    expect(typeof mod.TactileSegmented).toBe("function");
    expect(typeof mod.TactileSlider).toBe("function");
    expect(typeof mod.TactileButton).toBe("function");
  });

  it("exports all BoardUI dashboard and agent components", async () => {
    const radial = await import("@/components/boardui/radial-rings-chart");
    const pill = await import("@/components/boardui/pill-bar-chart");
    const picker = await import("@/components/boardui/date-range-picker");
    const composer = await import("@/components/boardui/agent-prompt-composer");

    expect(typeof radial.RadialRingsChart).toBe("function");
    expect(typeof pill.PillBarChart).toBe("function");
    expect(typeof picker.DateRangePicker).toBe("function");
    expect(typeof composer.AgentPromptComposer).toBe("function");
  });

  it("wires BoardAnalyticsOverview into /admin/analytics", () => {
    const pageSrc = fs.readFileSync(
      path.join(ROOT, "app/admin/analytics/page.tsx"),
      "utf8"
    );
    expect(pageSrc).toContain("BoardAnalyticsOverview");
  });

  it("wires TactileSwitch and AgentPromptComposer into /admin/team", () => {
    const teamSrc = fs.readFileSync(
      path.join(ROOT, "app/admin/team/team-console.tsx"),
      "utf8"
    );
    expect(teamSrc).toContain("TactileSwitch");
    expect(teamSrc).toContain("AgentPromptComposer");
  });

  it("wires uipeak tactile controls into /feed and BoardUI workbench into homepage", () => {
    const feedSrc = fs.readFileSync(
      path.join(ROOT, "components/feed-browser.tsx"),
      "utf8"
    );
    const homeSrc = fs.readFileSync(
      path.join(ROOT, "app/home-client.tsx"),
      "utf8"
    );
    expect(feedSrc).toContain("TactileSegmented");
    expect(feedSrc).toContain("TactileSwitch");
    expect(feedSrc).toContain("TactileSlider");
    expect(homeSrc).toContain("RadialRingsChart");
    expect(homeSrc).toContain("AgentPromptComposer");
  });
});
