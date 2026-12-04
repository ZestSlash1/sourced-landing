/**
 * Falcon-side 24/7 Autonomous Crew & pipeline_jobs worker.
 *
 * Claims queued manual/cron draft jobs first, then runs enabled autonomous
 * agents (Scout, Triage, Arbiter, Architect, Distributor, Guardian) on their
 * configured cadences with live heartbeats.
 *
 *   npm run worker
 *   npm run worker:daemon   (PM2 background daemon via ecosystem.config.cjs)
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

const IDLE_INTERVAL_MS = 5_000;
const WORK_INTERVAL_MS = 500;

let busy = false;
let stopping = false;

process.on("SIGINT", () => {
  if (!busy || stopping) process.exit(0);
  stopping = true;
  console.log("\n[worker] finishing current tick, then exiting (Ctrl+C again to abort now)");
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const { canRunDraftInline } = await import("../lib/ingest/pipeline-jobs-repository");
  const { runOrchestratorTick } = await import("../lib/agents/orchestrator");
  const { runOracleBridgeTick } = await import("../lib/oracle/collector");
  const { isTelegramConfigured } = await import("../lib/agents/state-store");
  const { startTelegramBotLoop } = await import("../lib/agents/telegram-bot");

  if (!canRunDraftInline()) {
    throw new Error("OLLAMA_URL is not set — the worker has to run where local Ollama is reachable (falcon).");
  }

  const host = os.hostname();
  console.log(`[worker] Sourced 7-Agent Autonomous Crew starting on ${host}...`);
  if (isTelegramConfigured()) {
    console.log("[worker] Telegram reporter & interactive bot listener enabled");
    void startTelegramBotLoop(() => stopping);
  }

  while (!stopping) {
    busy = true;
    let didWork = false;
    try {
      await runOracleBridgeTick(host);
    } catch (err) {
      console.error("[worker] oracle bridge failed:", err instanceof Error ? err.message : err);
    }
    try {
      const res = await runOrchestratorTick(host);
      didWork = res.didWork;
    } catch (err) {
      console.error("[worker] tick failed:", err instanceof Error ? err.message : err);
    } finally {
      busy = false;
    }

    if (stopping) break;
    await sleep(didWork ? WORK_INTERVAL_MS : IDLE_INTERVAL_MS);
  }
}

main().catch((err) => {
  console.error("[worker] fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
