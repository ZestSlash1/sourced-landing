/**
 * Pure planning helpers shared by the Strategist and Pulse agents:
 * hook-style sampling (exploit/explore) and collision-free schedule slots.
 */
import { isQuietHour } from "./policy";
import {
  HOOK_STYLES,
  type HookStyle,
  type OutreachChannel,
  type OutreachConfig,
  type OutreachWeights,
} from "./types";

/** Share of picks that ignore the learned weights so every hook keeps getting fresh data. */
export const EXPLORE_RATE = 0.2;

/** Minimum spacing between two posts on the same channel. */
export const MIN_SLOT_GAP_MS = 45 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;

/**
 * 80% weighted by learned hook weights (exploit), 20% uniform (explore).
 * `rng` returns [0, 1) and is injectable for deterministic tests.
 */
export function pickHookStyle(weights: OutreachWeights, rng: () => number = Math.random): HookStyle {
  if (rng() < EXPLORE_RATE) {
    return HOOK_STYLES[Math.min(HOOK_STYLES.length - 1, Math.floor(rng() * HOOK_STYLES.length))];
  }
  const total = HOOK_STYLES.reduce((sum, h) => sum + Math.max(0, weights.hookStyleWeights[h] ?? 0), 0);
  if (total <= 0) return HOOK_STYLES[Math.min(HOOK_STYLES.length - 1, Math.floor(rng() * HOOK_STYLES.length))];
  let roll = rng() * total;
  for (const hook of HOOK_STYLES) {
    roll -= Math.max(0, weights.hookStyleWeights[hook] ?? 0);
    if (roll < 0) return hook;
  }
  return HOOK_STYLES[HOOK_STYLES.length - 1];
}

export interface TakenSlot {
  channel: OutreachChannel;
  scheduledAt: string;
}

function collides(channel: OutreachChannel, at: Date, taken: TakenSlot[]): boolean {
  return taken.some(
    (t) => t.channel === channel && Math.abs(new Date(t.scheduledAt).getTime() - at.getTime()) < MIN_SLOT_GAP_MS,
  );
}

/** First non-quiet moment at or after `at` (hour-granular). */
function pushOutOfQuiet(at: Date, config: Pick<OutreachConfig, "quietHoursUtc">): Date {
  let t = at;
  for (let i = 0; i < 24 && isQuietHour(t.getUTCHours(), config.quietHoursUtc); i++) {
    t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours() + 1, 0, 0));
  }
  return t;
}

export interface PickSlotInput {
  channel: OutreachChannel;
  /** Whole days after today (UTC) the post should land; 0 = today. */
  dayOffset: number;
  now: Date;
  config: Pick<OutreachConfig, "quietHoursUtc">;
  weights: Pick<OutreachWeights, "bestHoursUtcByChannel">;
  /** Slots already queued or just planned; the picked slot is appended to this array. */
  taken: TakenSlot[];
}

/**
 * Chooses an ISO timestamp: the channel's best UTC hours first (outside quiet
 * hours, in the future, >=45 min from other posts on that channel). If every
 * best hour for the day is gone or taken, falls forward in 50-minute steps.
 */
export function pickSlot({ channel, dayOffset, now, config, weights, taken }: PickSlotInput): string {
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + dayOffset);
  const earliest = now.getTime() + 2 * 60 * 1000;
  const hours = (weights.bestHoursUtcByChannel[channel] ?? [])
    .filter((h) => h >= 0 && h <= 23 && !isQuietHour(h, config.quietHoursUtc))
    .sort((a, b) => a - b);

  let chosen: Date | null = null;
  for (const hour of hours) {
    const candidate = new Date(dayStart + hour * HOUR_MS);
    if (candidate.getTime() >= earliest && !collides(channel, candidate, taken)) {
      chosen = candidate;
      break;
    }
  }

  if (!chosen) {
    let candidate = pushOutOfQuiet(new Date(Math.max(dayStart + (hours[0] ?? 12) * HOUR_MS, earliest)), config);
    for (let i = 0; i < 24 && collides(channel, candidate, taken); i++) {
      candidate = pushOutOfQuiet(new Date(candidate.getTime() + 50 * 60 * 1000), config);
    }
    chosen = candidate;
  }

  const iso = chosen.toISOString();
  taken.push({ channel, scheduledAt: iso });
  return iso;
}
