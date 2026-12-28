import type { PublishContext, PublishResult } from "./types";

/** Which Postiz integration(s) a post goes to. `all` = every configured integration (legacy launch-pack behavior). */
export type PostizTarget = "x" | "linkedin" | "all";

export interface PostizPostInput {
  target: PostizTarget;
  /** One entry = single post; several = a thread (X) rendered as ordered `value` items. */
  parts: string[];
  /** Future ISO timestamp => `type: "schedule"`; omitted / not in the future => `type: "now"`. */
  scheduledAt?: string;
}

export interface PostizPostResult {
  status: "published" | "skipped" | "failed";
  externalPostId?: string;
  externalUrl?: string;
  reason?: string;
  /** Only meaningful for `failed`: false for permanent client errors (bad key, bad payload). */
  retryable?: boolean;
}

const SCHEDULE_THRESHOLD_MS = 30_000;

function postizApiBase(): { apiUrl: string; apiKey: string } | null {
  const apiUrl = (process.env.POSTIZ_API_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.POSTIZ_API_KEY || "").trim();
  if (!apiUrl || !apiKey) return null;
  return { apiUrl, apiKey };
}

/** True when the shared Postiz connection (URL + key) is configured. Per-channel IDs are resolved at post time. */
export function hasPostizCredentials(): boolean {
  return postizApiBase() !== null;
}

function splitIds(raw: string | undefined): string[] {
  return (raw || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

interface PostizIntegration {
  id?: string;
  identifier?: string;
  disabled?: boolean;
}

async function listIntegrations(baseUrl: string, apiKey: string): Promise<PostizIntegration[] | null> {
  const res = await fetch(`${baseUrl}/public/v1/integrations`, {
    method: "GET",
    headers: { Authorization: apiKey },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const list = (await res.json()) as unknown;
  return Array.isArray(list) ? (list as PostizIntegration[]) : [];
}

function identifierMatches(target: "x" | "linkedin", identifier: string | undefined): boolean {
  const id = (identifier || "").toLowerCase();
  return target === "x" ? id === "x" : id.startsWith("linkedin");
}

/**
 * Resolves integration IDs for a target.
 *  1. `POSTIZ_X_INTEGRATION_ID` / `POSTIZ_LINKEDIN_INTEGRATION_ID` for an explicit target.
 *  2. `all`: the legacy `POSTIZ_INTEGRATION_IDS` list, else every integration Postiz reports.
 *  3. Explicit target without its own env var: discover by Postiz provider identifier
 *     (`x` / `linkedin*`); if Postiz cannot be listed, fall back to the legacy list.
 * Returns null when Postiz could not be queried and nothing is configured.
 */
export async function resolvePostizIntegrationIds(
  target: PostizTarget,
  baseUrl: string,
  apiKey: string,
): Promise<string[] | null> {
  const legacyIds = splitIds(process.env.POSTIZ_INTEGRATION_IDS);

  if (target === "x" || target === "linkedin") {
    const explicit = (
      target === "x" ? process.env.POSTIZ_X_INTEGRATION_ID : process.env.POSTIZ_LINKEDIN_INTEGRATION_ID
    )?.trim();
    if (explicit) return [explicit];

    const list = await listIntegrations(baseUrl, apiKey);
    if (list === null) return legacyIds.length > 0 ? legacyIds : null;
    return list
      .filter((item) => !item.disabled && identifierMatches(target, item.identifier))
      .map((item) => (typeof item.id === "string" ? item.id.trim() : ""))
      .filter(Boolean);
  }

  if (legacyIds.length > 0) return legacyIds;
  const list = await listIntegrations(baseUrl, apiKey);
  if (list === null) return null;
  return list.map((item) => (typeof item?.id === "string" ? item.id.trim() : "")).filter(Boolean);
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * Self-hosted Postiz Public API client (`POST ${POSTIZ_API_URL}/public/v1/posts`).
 * Supports X vs LinkedIn targeting, multi-part threads and optional scheduling.
 */
export async function publishPostizPost(input: PostizPostInput, now = new Date()): Promise<PostizPostResult> {
  const base = postizApiBase();
  if (!base) return { status: "skipped", reason: "missing_credentials" };

  const parts = input.parts.map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return { status: "failed", reason: "empty_post", retryable: false };

  try {
    const integrationIds = await resolvePostizIntegrationIds(input.target, base.apiUrl, base.apiKey);
    if (integrationIds === null) {
      return { status: "failed", reason: "failed_to_list_integrations", retryable: true };
    }
    if (integrationIds.length === 0) {
      return {
        status: "skipped",
        reason: input.target === "all" ? "no_integrations" : `no_integration_for_${input.target}`,
      };
    }

    const scheduledMs = input.scheduledAt ? Date.parse(input.scheduledAt) : Number.NaN;
    const schedule = Number.isFinite(scheduledMs) && scheduledMs - now.getTime() > SCHEDULE_THRESHOLD_MS;

    const res = await fetch(`${base.apiUrl}/public/v1/posts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: base.apiKey,
      },
      body: JSON.stringify({
        type: schedule ? "schedule" : "now",
        date: schedule ? new Date(scheduledMs).toISOString() : now.toISOString(),
        shortLink: false,
        tags: [],
        posts: integrationIds.map((id) => ({
          integration: { id },
          value: parts.map((content) => ({ content, image: [] })),
          settings: {},
        })),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      return { status: "failed", reason: `HTTP ${res.status}`, retryable: isRetryableStatus(res.status) };
    }

    const data = (await res.json().catch(() => null)) as
      | Array<{ url?: string; postId?: string }>
      | { url?: string; id?: string; postId?: string }
      | null;
    const first = Array.isArray(data)
      ? data.find((d) => typeof d?.url === "string" || typeof d?.postId === "string")
      : data;
    const externalUrl = first && typeof first.url === "string" ? first.url : undefined;
    const rawId = first ? (first as { postId?: string; id?: string }).postId ?? (first as { id?: string }).id : undefined;

    return {
      status: "published",
      ...(typeof rawId === "string" ? { externalPostId: rawId } : {}),
      ...(externalUrl ? { externalUrl } : {}),
    };
  } catch (err) {
    return {
      status: "failed",
      reason: err instanceof Error ? err.message : String(err),
      retryable: true,
    };
  }
}

/**
 * Launch-pack publisher: posts the X thread to every configured Postiz integration.
 * Kept for the existing Distributor / Telegram Studio flows.
 */
export async function publishToPostiz({ pack }: PublishContext): Promise<PublishResult> {
  const segments = pack.xThread.length > 0 ? pack.xThread : [pack.shortHook];
  const out = await publishPostizPost({ target: "all", parts: segments });
  return {
    channel: "postiz",
    status: out.status,
    ...(out.reason ? { reason: out.reason } : {}),
    ...(out.externalUrl ? { externalUrl: out.externalUrl } : {}),
  };
}
