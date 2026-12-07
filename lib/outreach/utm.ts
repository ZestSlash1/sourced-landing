/**
 * Campaign URL builder for the outreach crew (spec §3.2 / §4).
 *
 * Every link the crew publishes is stamped in code, never by the LLM:
 *   ?utm_source=<x|linkedin|bluesky|devto|email>&utm_medium=social
 *    &utm_campaign=<drop-<slug>|pulse-<date>|digest-<week>>&utm_content=<hook_style>
 *
 * `utm_content` carries the hook style so the Analyst can attribute page views
 * (and signups) back to the copy angle that earned them.
 *
 * Pure module: no I/O, safe to import anywhere.
 */
import type { HookStyle, OutreachChannel } from "./types";

export const SITE_BASE_URL = "https://www.getsourced.dev";

export type UtmSource = "x" | "linkedin" | "bluesky" | "devto" | "email";

const SOURCE_BY_CHANNEL: Record<OutreachChannel, UtmSource> = {
  postiz_x: "x",
  postiz_linkedin: "linkedin",
  bluesky: "bluesky",
  devto: "devto",
  email: "email",
};

export function utmSourceForChannel(channel: OutreachChannel): UtmSource {
  return SOURCE_BY_CHANNEL[channel];
}

/** Email links use `utm_medium=email`; every public social/blog channel uses `social`. */
export function utmMediumForChannel(channel: OutreachChannel): "social" | "email" {
  return channel === "email" ? "email" : "social";
}

export function dropCampaign(slug: string): string {
  return `drop-${slug.trim()}`;
}

export function pulseCampaign(dateKey: string): string {
  return `pulse-${dateKey}`;
}

export function digestCampaign(weekKey: string): string {
  return `digest-${weekKey}`;
}

interface BuildUrlInput {
  /** Path under the site root, e.g. `/feed/my-slug` or `/feed`. */
  path: string;
  channel: OutreachChannel;
  campaign: string;
  hookStyle: HookStyle;
}

export function buildOutreachUrl({ path, channel, campaign, hookStyle }: BuildUrlInput): string {
  const params = [
    ["utm_source", utmSourceForChannel(channel)],
    ["utm_medium", utmMediumForChannel(channel)],
    ["utm_campaign", campaign],
    ["utm_content", hookStyle],
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${SITE_BASE_URL}${cleanPath}?${params}`;
}

/** Canonical (untagged) drop URL — used as the Dev.to canonical link. */
export function canonicalDropUrl(slug: string): string {
  return `${SITE_BASE_URL}/feed/${encodeURIComponent(slug.trim())}`;
}

export function buildDropUtmUrl(slug: string, channel: OutreachChannel, hookStyle: HookStyle): string {
  return buildOutreachUrl({
    path: `/feed/${encodeURIComponent(slug.trim())}`,
    channel,
    campaign: dropCampaign(slug),
    hookStyle,
  });
}

export function buildPulseUtmUrl(dateKey: string, channel: OutreachChannel, hookStyle: HookStyle): string {
  return buildOutreachUrl({ path: "/feed", channel, campaign: pulseCampaign(dateKey), hookStyle });
}

export function buildDigestUtmUrl(weekKey: string, hookStyle: HookStyle = "story"): string {
  return buildOutreachUrl({ path: "/feed", channel: "email", campaign: digestCampaign(weekKey), hookStyle });
}
