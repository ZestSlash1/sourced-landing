/**
 * Shared types for the Autonomous Outreach & Social Media Team
 * (docs/superpowers/specs/2026-12-08-outreach-team-automation-design.md).
 *
 * Pure module: no I/O, no `server-only`, safe to import from client components.
 */

export const OUTREACH_CHANNELS = ["postiz_x", "postiz_linkedin", "bluesky", "devto", "email"] as const;
export type OutreachChannel = (typeof OUTREACH_CHANNELS)[number];

export const CAMPAIGN_TYPES = ["drop_drip", "pain_pulse", "weekly_digest"] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

export const OUTREACH_FORMATS = ["single", "thread", "article", "digest"] as const;
export type OutreachFormat = (typeof OUTREACH_FORMATS)[number];

export const HOOK_STYLES = ["pain_stat", "contrarian", "builder_prompt", "story"] as const;
export type HookStyle = (typeof HOOK_STYLES)[number];

export const OUTREACH_STATUSES = ["queued", "publishing", "published", "failed", "skipped", "cancelled"] as const;
export type OutreachStatus = (typeof OUTREACH_STATUSES)[number];

/** Distinct telemetry identities (spec §3.4). */
export const OUTREACH_AGENT_IDS = [
  "outreach_strategist",
  "outreach_pulse",
  "outreach_dispatcher",
  "outreach_analyst",
] as const;
export type OutreachAgentId = (typeof OUTREACH_AGENT_IDS)[number];

/** Channels that are public social posts (Pulse targets these). */
export const SOCIAL_CHANNELS: readonly OutreachChannel[] = ["postiz_x", "bluesky", "postiz_linkedin"];

export const CHANNEL_LABELS: Record<OutreachChannel, string> = {
  postiz_x: "X (Postiz)",
  postiz_linkedin: "LinkedIn (Postiz)",
  bluesky: "Bluesky",
  devto: "Dev.to",
  email: "Email (Resend)",
};

export const HOOK_STYLE_LABELS: Record<HookStyle, string> = {
  pain_stat: "Pain stat",
  contrarian: "Contrarian",
  builder_prompt: "Builder prompt",
  story: "Story",
};

export function isOutreachChannel(value: unknown): value is OutreachChannel {
  return typeof value === "string" && (OUTREACH_CHANNELS as readonly string[]).includes(value);
}

export function isHookStyle(value: unknown): value is HookStyle {
  return typeof value === "string" && (HOOK_STYLES as readonly string[]).includes(value);
}

export function isOutreachStatus(value: unknown): value is OutreachStatus {
  return typeof value === "string" && (OUTREACH_STATUSES as readonly string[]).includes(value);
}

/** `payload` JSONB contract (spec §3.2). Optional fields beyond the spec are additive. */
export interface OutreachPayload {
  /** Single post body. */
  text?: string;
  /** 2-5 ordered posts for X / Bluesky threads. */
  threadParts?: string[];
  /** Dev.to article title or Email subject. */
  title?: string;
  /** Dev.to article body. */
  markdownBody?: string;
  /** Dev.to / social tags (max 4 for Dev.to). */
  tags?: string[];
  /** Canonical URL stamped with utm_source, utm_medium=social, utm_campaign, utm_content=<hook_style>. */
  utmUrl: string;
  slug?: string;
  /** Rendered HTML body for `email` digests (plain text lives in `text`). */
  html?: string;
  /** Human label shown in the admin queue (drop title / pulse theme). */
  label?: string;
  /** Set by the admin "Publish now" action: bypasses quiet hours and daily caps. */
  urgent?: boolean;
}

export interface OutreachQueueItem {
  id: string;
  ideaDropId: string | null;
  campaignType: CampaignType;
  channel: OutreachChannel;
  format: OutreachFormat;
  hookStyle: HookStyle;
  payload: OutreachPayload;
  scheduledAt: string;
  status: OutreachStatus;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  externalPostId: string | null;
  externalUrl: string | null;
  dedupeKey: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewOutreachItem {
  ideaDropId: string | null;
  campaignType: CampaignType;
  channel: OutreachChannel;
  format: OutreachFormat;
  hookStyle: HookStyle;
  payload: OutreachPayload;
  scheduledAt: string;
  dedupeKey: string;
  maxAttempts?: number;
}

export interface QuietHoursUtc {
  /** Inclusive start hour (0-23, UTC). */
  start: number;
  /** Exclusive end hour (0-23, UTC). start > end wraps midnight. */
  end: number;
}

/** `outreach_config` (spec §3.3). */
export interface OutreachConfig {
  paused: boolean;
  quietHoursUtc: QuietHoursUtc;
  dailyCapsByChannel: Record<OutreachChannel, number>;
  enabledChannels: OutreachChannel[];
  pulsePostsPerDay: number;
  /** UTC weekday (0 = Sunday) the weekly email digest is enqueued on. */
  digestWeekdayUtc: number;
}

/** `outreach_weights` (spec §3.3). */
export interface OutreachWeights {
  hookStyleWeights: Record<HookStyle, number>;
  bestHoursUtcByChannel: Record<OutreachChannel, number[]>;
  sampleSize: number;
  updatedAt: string | null;
}

export const DEFAULT_OUTREACH_CONFIG: OutreachConfig = {
  paused: false,
  quietHoursUtc: { start: 2, end: 7 },
  dailyCapsByChannel: {
    postiz_x: 4,
    postiz_linkedin: 2,
    bluesky: 4,
    devto: 1,
    email: 1,
  },
  enabledChannels: [...OUTREACH_CHANNELS],
  pulsePostsPerDay: 1,
  digestWeekdayUtc: 4,
};

export const DEFAULT_OUTREACH_WEIGHTS: OutreachWeights = {
  hookStyleWeights: {
    pain_stat: 0.25,
    contrarian: 0.25,
    builder_prompt: 0.25,
    story: 0.25,
  },
  bestHoursUtcByChannel: {
    postiz_x: [13, 16, 19],
    postiz_linkedin: [12, 15],
    bluesky: [14, 18, 21],
    devto: [14],
    email: [15],
  },
  sampleSize: 0,
  updatedAt: null,
};

/** Result every channel adapter returns to the Dispatcher. */
export interface AdapterResult {
  status: "published" | "skipped" | "failed";
  externalPostId?: string;
  externalUrl?: string;
  reason?: string;
  /** Failures default to retryable; set false for permanent errors (bad auth, 4xx). */
  retryable?: boolean;
  /** Content went live but something non-fatal happened (e.g. partial thread). */
  warning?: string;
}
