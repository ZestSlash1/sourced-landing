/**
 * Pure scheduling/throttling policy for the outreach Dispatcher. No I/O so the
 * rules (quiet hours, daily caps, retry backoff) are unit-testable in isolation.
 */
import type { OutreachAgentId, OutreachChannel, OutreachConfig, QuietHoursUtc } from "./types";

/** Minimum gap between runs per agent (spec §3.4); 0 = every worker tick. */
export const AGENT_CADENCE_MS: Record<OutreachAgentId, number> = {
  outreach_strategist: 15 * 60_000,
  outreach_pulse: 24 * 60 * 60_000,
  outreach_dispatcher: 0,
  outreach_analyst: 24 * 60 * 60_000,
};

/** Base retry delay: attempt 1 -> 15m, attempt 2 -> 30m, attempt 3 -> 60m ... */
export const BACKOFF_BASE_MS = 15 * 60 * 1000;

/**
 * Exponential backoff after a failed attempt. `attempts` is the number of
 * attempts already made (the claim increments it before publishing), so the
 * first failure (attempts = 1) waits 15m, the second 30m, the third 60m.
 */
export function computeBackoffMs(attempts: number): number {
  const exponent = Math.max(0, Math.floor(attempts) - 1);
  return BACKOFF_BASE_MS * 2 ** exponent;
}

export function nextRetryAt(attempts: number, now: Date): string {
  return new Date(now.getTime() + computeBackoffMs(attempts)).toISOString();
}

/** True when `now` falls in [start, end) UTC. start === end disables quiet hours; start > end wraps midnight. */
export function isInQuietHours(now: Date, quiet: QuietHoursUtc): boolean {
  const { start, end } = quiet;
  if (start === end) return false;
  const hour = now.getUTCHours();
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** Same rule for a bare UTC hour; used when picking schedule slots. */
export function isQuietHour(hour: number, quiet: QuietHoursUtc): boolean {
  const { start, end } = quiet;
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** Start of the current UTC day; the daily-cap window. */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Slots left today for a channel (never negative). A cap <= 0 disables the channel. */
export function capRemaining(
  channel: OutreachChannel,
  publishedToday: Partial<Record<OutreachChannel, number>>,
  config: Pick<OutreachConfig, "dailyCapsByChannel">,
): number {
  const cap = config.dailyCapsByChannel[channel] ?? 0;
  const used = publishedToday[channel] ?? 0;
  return Math.max(0, cap - used);
}

/** ISO year-week key (e.g. "2026-W50") used to dedupe the weekly digest. */
export function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function utcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}
