import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agents/telegram-reporter", () => ({ sendTelegramMessage: vi.fn() }));
vi.mock("../config", () => ({
  getOutreachConfig: vi.fn(),
  getOutreachRuntime: vi.fn(),
  logOutreachActivity: vi.fn(),
  updateOutreachRuntime: vi.fn(),
}));
vi.mock("../queue-repository", () => ({ failStuckPublishing: vi.fn() }));
vi.mock("../agents/analyst", () => ({ runAnalyst: vi.fn() }));
vi.mock("../agents/dispatcher", () => ({ runDispatcher: vi.fn() }));
vi.mock("../agents/pulse", () => ({ runPulse: vi.fn() }));
vi.mock("../agents/strategist", () => ({ runStrategist: vi.fn() }));

import type { OutreachActivityInput, OutreachRuntime } from "../config";
import { AGENT_CADENCE_MS, isAgentDue, runOutreachTick, type OrchestratorDeps } from "../orchestrator";
import { DEFAULT_OUTREACH_CONFIG, type OutreachAgentId } from "../types";

const NOW = new Date("2026-12-08T10:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

function emptyRuntime(over: Partial<OutreachRuntime> = {}): OutreachRuntime {
  return { workerHost: null, workerHeartbeatAt: null, lastRunAt: {}, lastSummary: {}, lastError: {}, runNowRequests: {}, ...over };
}

function harness(runtime: OutreachRuntime, overrides: Partial<OrchestratorDeps> = {}, paused = false) {
  const ranAgents: OutreachAgentId[] = [];
  const logs: OutreachActivityInput[] = [];
  const notifications: string[] = [];
  let stored = runtime;
  const agent = (id: OutreachAgentId, extra = {}) => async () => {
    ranAgents.push(id);
    return { summary: `${id} ok`, ...extra };
  };
  const deps: OrchestratorDeps = {
    now: NOW,
    host: "falcon",
    getConfig: async () => ({ ...DEFAULT_OUTREACH_CONFIG, paused }),
    getRuntime: async () => stored,
    updateRuntime: async (mutator) => (stored = mutator(stored)),
    log: async (e) => void logs.push(e),
    failStuck: async () => 0,
    notify: async (html) => {
      notifications.push(html);
      return true;
    },
    agents: {
      outreach_strategist: agent("outreach_strategist"),
      outreach_pulse: agent("outreach_pulse"),
      outreach_dispatcher: agent("outreach_dispatcher", { quiet: true }),
      outreach_analyst: agent("outreach_analyst"),
    },
    ...overrides,
  };
  return { deps, ranAgents, logs, notifications, runtime: () => stored };
}

describe("isAgentDue", () => {
  it("runs the dispatcher every tick and everything else on its cadence", () => {
    const rt = emptyRuntime({ lastRunAt: { outreach_strategist: ago(10 * 60_000), outreach_dispatcher: ago(1000), outreach_pulse: ago(25 * 3_600_000) } });
    expect(isAgentDue("outreach_dispatcher", rt, NOW)).toBe(true);
    expect(isAgentDue("outreach_strategist", rt, NOW)).toBe(false);
    expect(isAgentDue("outreach_pulse", rt, NOW)).toBe(true);
    expect(isAgentDue("outreach_analyst", rt, NOW)).toBe(true); // never run
    expect(AGENT_CADENCE_MS.outreach_strategist).toBe(15 * 60_000);
  });

  it("treats a run-now request as due regardless of cadence", () => {
    const rt = emptyRuntime({ lastRunAt: { outreach_analyst: ago(1000) }, runNowRequests: { outreach_analyst: ago(500) } });
    expect(isAgentDue("outreach_analyst", rt, NOW)).toBe(true);
  });
});

describe("runOutreachTick", () => {
  it("runs due agents in order and records heartbeat, summaries and last-run times", async () => {
    const h = harness(emptyRuntime());
    const out = await runOutreachTick(h.deps);
    expect(h.ranAgents).toEqual(["outreach_strategist", "outreach_pulse", "outreach_dispatcher", "outreach_analyst"]);
    expect(out.paused).toBe(false);
    const rt = h.runtime();
    expect(rt.workerHost).toBe("falcon");
    expect(rt.workerHeartbeatAt).toBe(NOW.toISOString());
    expect(rt.lastRunAt.outreach_strategist).toBe(NOW.toISOString());
    expect(rt.lastSummary.outreach_pulse).toBe("outreach_pulse ok");
    expect(h.logs.some((l) => l.agentId === "outreach_dispatcher")).toBe(false); // quiet idle tick
    expect(h.logs.filter((l) => l.level === "info")).toHaveLength(3);
  });

  it("only runs agents that are due", async () => {
    const h = harness(
      emptyRuntime({
        lastRunAt: { outreach_strategist: ago(60_000), outreach_pulse: ago(3_600_000), outreach_analyst: ago(3_600_000) },
      }),
    );
    await runOutreachTick(h.deps);
    expect(h.ranAgents).toEqual(["outreach_dispatcher"]);
  });

  it("does nothing but heartbeat while paused", async () => {
    const h = harness(emptyRuntime({ runNowRequests: { outreach_pulse: ago(1000) } }), {}, true);
    const out = await runOutreachTick(h.deps);
    expect(out.paused).toBe(true);
    expect(h.ranAgents).toEqual([]);
    expect(h.runtime().workerHeartbeatAt).toBe(NOW.toISOString());
    expect(h.runtime().runNowRequests.outreach_pulse).toBeDefined(); // preserved for after resume
  });

  it("consumes run-now requests only for agents that ran", async () => {
    const h = harness(
      emptyRuntime({
        lastRunAt: { outreach_strategist: ago(1000), outreach_pulse: ago(1000), outreach_analyst: ago(1000) },
        runNowRequests: { outreach_pulse: ago(500) },
      }),
    );
    await runOutreachTick(h.deps);
    expect(h.ranAgents).toContain("outreach_pulse");
    expect(h.runtime().runNowRequests.outreach_pulse).toBeUndefined();
  });

  it("keeps a run-now request that arrived while the tick was running", async () => {
    const seen = ago(500);
    const h = harness(emptyRuntime({ lastRunAt: { outreach_strategist: ago(1000), outreach_pulse: ago(1000), outreach_analyst: ago(1000) }, runNowRequests: { outreach_pulse: seen } }));
    const original = h.deps.agents!.outreach_pulse!;
    h.deps.agents!.outreach_pulse = async () => {
      const out = await original();
      // admin clicks "Run now" again mid-run: a newer timestamp replaces the one we read
      h.runtime().runNowRequests.outreach_pulse = new Date(NOW.getTime() + 1000).toISOString();
      return out;
    };
    await runOutreachTick(h.deps);
    expect(h.runtime().runNowRequests.outreach_pulse).toBe(new Date(NOW.getTime() + 1000).toISOString());
  });

  it("isolates a failing agent: logs the error, keeps going, records lastError", async () => {
    const h = harness(emptyRuntime());
    h.deps.agents!.outreach_strategist = async () => {
      throw new Error("supabase down");
    };
    const out = await runOutreachTick(h.deps);
    expect(out.ran.find((r) => r.agent === "outreach_strategist")?.error).toBe("supabase down");
    expect(h.ranAgents).toContain("outreach_dispatcher");
    expect(h.runtime().lastError.outreach_strategist).toBe("supabase down");
    expect(h.logs.some((l) => l.level === "error" && l.summary.includes("supabase down"))).toBe(true);
  });

  it("alerts on permanently failed posts and propagates hasMore", async () => {
    const h = harness(emptyRuntime(), {});
    h.deps.agents!.outreach_dispatcher = async () => ({
      summary: "1 failed",
      hasMore: true,
      failures: [{ id: "q1", channel: "bluesky", error: "invalid_credentials & <b>" }],
    });
    const out = await runOutreachTick(h.deps);
    expect(out.hasMore).toBe(true);
    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0]).toContain("Bluesky");
    expect(h.notifications[0]).toContain("&amp;");
    expect(h.notifications[0]).not.toContain("<b>invalid");
    expect(h.logs.some((l) => l.level === "error" && l.summary.includes("failed permanently"))).toBe(true);
  });

  it("logs a warning when the stuck-publishing sweep finds orphans", async () => {
    const h = harness(emptyRuntime(), { failStuck: async () => 2 });
    await runOutreachTick(h.deps);
    expect(h.logs[0]).toMatchObject({ level: "warn", agentId: "outreach_dispatcher" });
  });
});
