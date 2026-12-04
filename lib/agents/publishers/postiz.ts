import type { PublishContext, PublishResult } from "./types";

async function resolveIntegrationIds(baseUrl: string, apiKey: string): Promise<string[] | null> {
  const rawIds = (process.env.POSTIZ_INTEGRATION_IDS || "").trim();
  if (rawIds) {
    const parsed = rawIds
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    if (parsed.length > 0) return parsed;
  }

  const res = await fetch(`${baseUrl}/public/v1/integrations`, {
    method: "GET",
    headers: {
      Authorization: apiKey,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;

  const list = (await res.json()) as Array<{ id?: string }>;
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => (typeof item?.id === "string" ? item.id.trim() : ""))
    .filter(Boolean);
}

/**
 * Self-hosted Postiz Public API client (`POST ${POSTIZ_API_URL}/public/v1/posts`).
 */
export async function publishToPostiz({ pack }: PublishContext): Promise<PublishResult> {
  const apiUrl = (process.env.POSTIZ_API_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.POSTIZ_API_KEY || "").trim();
  if (!apiUrl || !apiKey) {
    return { channel: "postiz", status: "skipped", reason: "missing_credentials" };
  }

  try {
    const integrationIds = await resolveIntegrationIds(apiUrl, apiKey);
    if (integrationIds === null) {
      return { channel: "postiz", status: "failed", reason: "failed_to_list_integrations" };
    }
    if (integrationIds.length === 0) {
      return { channel: "postiz", status: "skipped", reason: "no_integrations" };
    }

    const segments = pack.xThread.length > 0 ? pack.xThread : [pack.shortHook];
    const nowIso = new Date().toISOString();

    const res = await fetch(`${apiUrl}/public/v1/posts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey,
      },
      body: JSON.stringify({
        type: "now",
        date: nowIso,
        shortLink: false,
        tags: [],
        posts: integrationIds.map((id) => ({
          integration: { id },
          value: segments.map((content) => ({ content, image: [] })),
          settings: {},
        })),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      return {
        channel: "postiz",
        status: "failed",
        reason: `HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as Array<{ url?: string; postId?: string }> | { url?: string; id?: string };
    const firstUrl = Array.isArray(data) ? data.find((d) => typeof d?.url === "string")?.url : data?.url;

    return {
      channel: "postiz",
      status: "published",
      ...(firstUrl ? { externalUrl: firstUrl } : {}),
    };
  } catch (err) {
    return {
      channel: "postiz",
      status: "failed",
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
