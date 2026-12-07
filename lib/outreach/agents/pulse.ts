/**
 * Outreach Pulse (spec §3.4): once a day, turns the last 48h of undrafted
 * complaint signals into short "pain pulse" posts that link to the public feed.
 *
 * Like the Strategist it only plans; the Dispatcher decides when and whether
 * each row actually goes out.
 */
import "server-only";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getOutreachConfig, getOutreachWeights } from "../config";
import { defaultCopyLlm, generatePainPulsePost, hasCopyLlm, type CopyDeps, type PulseTheme } from "../copy-generator";
import { utcDateKey } from "../policy";
import { enqueueOutreach, findExistingDedupeKeys, listQueuedSlots } from "../queue-repository";
import { pickHookStyle, pickSlot, type TakenSlot } from "../scheduling";
import {
  SOCIAL_CHANNELS,
  type NewOutreachItem,
  type OutreachChannel,
  type OutreachConfig,
  type OutreachQueueItem,
  type OutreachWeights,
} from "../types";

export const PULSE_WINDOW_HOURS = 48;
/** A theme needs at least this many fresh complaints to be worth a post. */
export const PULSE_MIN_COMPLAINTS = 3;

export interface PulseSignal {
  id: string;
  source: string;
  title: string | null;
  problemStatement: string | null;
  domain: string | null;
}

export function pulseDedupeKey(dateKey: string, channel: OutreachChannel, index: number): string {
  return index <= 1 ? `pain_pulse:${dateKey}:${channel}` : `pain_pulse:${dateKey}:${channel}:${index}`;
}

function normalize(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** Groups complaints by domain (falling back to source) and ranks themes by volume. */
export function rankPulseThemes(signals: PulseSignal[], minComplaints = PULSE_MIN_COMPLAINTS): PulseTheme[] {
  const groups = new Map<string, PulseSignal[]>();
  for (const s of signals) {
    const key = normalize(s.domain).toLowerCase() || normalize(s.source).toLowerCase();
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }

  const themes: PulseTheme[] = [];
  groups.forEach((members, key) => {
    if (members.length < minComplaints) return;

    // Most repeated normalized problem statement wins; ties go to the earliest.
    const counts = new Map<string, number>();
    for (const m of members) {
      const stmt = normalize(m.problemStatement);
      if (stmt) counts.set(stmt.toLowerCase(), (counts.get(stmt.toLowerCase()) ?? 0) + 1);
    }
    let theme = `recurring ${key} problems`;
    let best = 0;
    for (const m of members) {
      const stmt = normalize(m.problemStatement);
      const n = stmt ? (counts.get(stmt.toLowerCase()) ?? 0) : 0;
      if (stmt && n > best) {
        best = n;
        theme = stmt;
      }
    }

    themes.push({
      theme: theme.length > 140 ? `${theme.slice(0, 139).trimEnd()}…` : theme,
      complaintCount: members.length,
      sources: Array.from(new Set(members.map((m) => normalize(m.source)).filter(Boolean))).slice(0, 4),
      examples: members
        .map((m) => normalize(m.title))
        .filter(Boolean)
        .slice(0, 2),
    });
  });

  return themes.sort((a, b) => b.complaintCount - a.complaintCount || a.theme.localeCompare(b.theme));
}

export interface PulseDeps {
  now?: Date;
  rng?: () => number;
  config?: OutreachConfig;
  weights?: OutreachWeights;
  listSignals?: (sinceIso: string) => Promise<PulseSignal[]>;
  listQueuedSlots?: () => Promise<TakenSlot[]>;
  findExistingDedupeKeys?: (keys: string[]) => Promise<Set<string>>;
  enqueue?: (items: NewOutreachItem[]) => Promise<OutreachQueueItem[]>;
  copy?: CopyDeps;
}

export interface PulseResult {
  themes: number;
  itemsEnqueued: number;
  summary: string;
}

async function defaultListSignals(sinceIso: string): Promise<PulseSignal[]> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("raw_signals")
    .select("id, source, title, problem_statement, domain")
    .eq("classified_as_complaint", true)
    .is("drafted_idea_id", null)
    .gte("fetched_at", sinceIso)
    .limit(1000);
  if (error) throw new Error(`pulse raw_signals read failed: ${error.message}`);
  return ((data ?? []) as { id: string; source: string; title: string | null; problem_statement: string | null; domain: string | null }[]).map(
    (r) => ({ id: r.id, source: r.source, title: r.title, problemStatement: r.problem_statement, domain: r.domain }),
  );
}

export async function runPulse(deps: PulseDeps = {}): Promise<PulseResult> {
  const now = deps.now ?? new Date();
  const rng = deps.rng ?? Math.random;
  const [config, weights] = await Promise.all([
    deps.config ?? getOutreachConfig(),
    deps.weights ?? getOutreachWeights(),
  ]);
  const copy: CopyDeps = deps.copy ?? { llm: hasCopyLlm() ? defaultCopyLlm : undefined };
  const channels = SOCIAL_CHANNELS.filter((c) => config.enabledChannels.includes(c));
  const postsPerDay = Math.max(0, Math.floor(config.pulsePostsPerDay));
  if (channels.length === 0 || postsPerDay === 0) {
    return { themes: 0, itemsEnqueued: 0, summary: "Pulse disabled (no social channels or 0 posts/day)" };
  }

  const dateKey = utcDateKey(now);
  const since = new Date(now.getTime() - PULSE_WINDOW_HOURS * 3_600_000).toISOString();
  const themes = rankPulseThemes(await (deps.listSignals ?? defaultListSignals)(since)).slice(0, postsPerDay);
  if (themes.length === 0) {
    return { themes: 0, itemsEnqueued: 0, summary: "No theme reached the complaint threshold" };
  }

  const wanted = themes.flatMap((_, i) => channels.map((c) => pulseDedupeKey(dateKey, c, i + 1)));
  const existing = await (deps.findExistingDedupeKeys ?? findExistingDedupeKeys)(wanted);
  const taken: TakenSlot[] = await (deps.listQueuedSlots ?? listQueuedSlots)();

  const items: NewOutreachItem[] = [];
  for (let i = 0; i < themes.length; i++) {
    // One hook per theme, shared across channels, so channel results stay comparable.
    const hook = pickHookStyle(weights, rng);
    for (const channel of channels) {
      const dedupeKey = pulseDedupeKey(dateKey, channel, i + 1);
      if (existing.has(dedupeKey)) continue;
      const out = await generatePainPulsePost(themes[i], hook, channel, dateKey, copy);
      items.push({
        ideaDropId: null,
        campaignType: "pain_pulse",
        channel,
        format: "single",
        hookStyle: hook,
        scheduledAt: pickSlot({ channel, dayOffset: 0, now, config, weights, taken }),
        dedupeKey,
        payload: { text: out.text, utmUrl: out.utmUrl, label: themes[i].theme },
      });
    }
  }

  const created = items.length > 0 ? await (deps.enqueue ?? enqueueOutreach)(items) : [];
  return {
    themes: themes.length,
    itemsEnqueued: created.length,
    summary: created.length === 0 ? "Pulse already planned for today" : `Planned ${created.length} pain-pulse post(s) from ${themes.length} theme(s)`,
  };
}
