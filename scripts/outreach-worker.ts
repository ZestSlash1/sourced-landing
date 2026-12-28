/**
 * Falcon-side Autonomous Outreach & Social Media Team worker.
 *
 * Runs the Strategist / Pulse / Dispatcher / Analyst crew (lib/outreach) in its
 * own process so a slow LLM call or a hung social API can never stall the
 * Scout/Triage/Architect pipeline worker.
 *
 *   npm run outreach:worker
 *   npm run outreach:daemon   (PM2 background daemon via ecosystem.config.cjs)
 *
 * Telegram note: this process never long-polls getUpdates (the main worker owns
 * that loop; two pollers get 409 Conflict). The `/outreach` Telegram controls
 * are served by that bot and only touch shared DB state.
 *
 * Ctrl+C once finishes the current tick then exits; twice exits immediately.
 */
import os from "node:os";
import { config } from "dotenv";
config({ path: ".env.local", override: true });

// Bypass "server-only" for standalone tsx execution
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
} as any;

/** Normal cadence: the Dispatcher is due every tick, so this is its polling interval. */
const TICK_INTERVAL_MS = 60_000;
/** Used while the Dispatcher still has eligible rows waiting behind its 3-per-tick budget. */
const BUSY_INTERVAL_MS = 5_000;
/** How often an idle wait peeks at the DB for an admin "Run now" request. */
const WAKE_POLL_MS = 10_000;

let busy = false;
let stopping = false;

process.on("SIGINT", () => {
  if (!busy || stopping) process.exit(0);
  stopping = true;
  console.log("\n[outreach] finishing current tick, then exiting (Ctrl+C again to abort now)");
});
process.on("SIGTERM", () => {
  // PM2 sends SIGTERM on stop/restart: finish the tick we are in, never abort mid-publish.
  if (!busy) process.exit(0);
  stopping = true;
  console.log("[outreach] SIGTERM received, finishing current tick");
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const { runOutreachTick } = await import("../lib/outreach/orchestrator");
  const { getOutreachRuntime } = await import("../lib/outreach/config");
  const { getAllChannelCredentialStatus } = await import("../lib/outreach/adapters");
  const { hasCopyLlm } = await import("../lib/outreach/copy-generator");

  const host = os.hostname();
  console.log(`[outreach] Autonomous Outreach Team starting on ${host}...`);

  if (!hasCopyLlm()) {
    console.warn("[outreach] OLLAMA_URL / OMNIROUTE_URL not set: copy falls back to deterministic templates");
  }
  const creds = getAllChannelCredentialStatus();
  for (const [channel, status] of Object.entries(creds)) {
    console.log(
      `[outreach] ${channel}: ${status.configured ? "credentials configured" : `missing ${status.missing.join(", ")} (rows will be skipped)`}`,
    );
  }

  /** Waits up to `ms`, returning early when the admin console asks an agent to run now. */
  async function waitForNextTick(ms: number): Promise<void> {
    let waited = 0;
    while (!stopping && waited < ms) {
      const slice = Math.min(WAKE_POLL_MS, ms - waited);
      await sleep(slice);
      waited += slice;
      if (waited >= ms) break;
      try {
        const runtime = await getOutreachRuntime();
        if (Object.keys(runtime.runNowRequests).length > 0) return;
      } catch {
        // a transient read failure just means we wait out the interval
      }
    }
  }

  while (!stopping) {
    busy = true;
    let hasMore = false;
    try {
      const res = await runOutreachTick();
      hasMore = res.hasMore;
      if (res.ran.length > 0) {
        console.log(
          `[outreach] tick: ${res.ran.map((r) => `${r.agent.replace("outreach_", "")}=${r.error ? `ERR(${r.error})` : "ok"}`).join(" ")}`,
        );
      }
    } catch (err) {
      console.error("[outreach] tick failed:", err instanceof Error ? err.message : err);
    } finally {
      busy = false;
    }

    if (stopping) break;
    await waitForNextTick(hasMore ? BUSY_INTERVAL_MS : TICK_INTERVAL_MS);
  }
  console.log("[outreach] stopped");
}

main().catch((err) => {
  console.error("[outreach] fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
