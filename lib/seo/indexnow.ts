import "server-only";
import { createHash } from "node:crypto";
import { absoluteUrl, SITE_URL } from "@/lib/seo";

const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
const INDEXNOW_KEY_PATTERN = /^[a-zA-Z0-9-]{8,128}$/;
const MAX_URLS_PER_BATCH = 10_000;

export interface IndexNowSubmitResult {
  ok: boolean;
  status: number;
  submitted: number;
  urls: string[];
  skipped?: boolean;
  error?: string;
}

/**
 * Returns the configured INDEXNOW_KEY or a deterministic 32-char hex fallback
 * derived from the canonical host so `/api/indexnow-key` always serves a valid key.
 */
export function getIndexNowKey(): string {
  const configured = (process.env.INDEXNOW_KEY || "").trim();
  if (configured && INDEXNOW_KEY_PATTERN.test(configured)) {
    return configured;
  }
  return createHash("sha256").update(`sourced:indexnow:${SITE_URL}`).digest("hex").slice(0, 32);
}

export function getIndexNowKeyLocation(): string {
  return absoluteUrl("/api/indexnow-key");
}

function normalizeTargetUrls(urls: string[], expectedHost: string): string[] {
  const deduped = new Set<string>();
  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const resolved = trimmed.startsWith("http://") || trimmed.startsWith("https://")
        ? new URL(trimmed)
        : new URL(absoluteUrl(trimmed.startsWith("/") ? trimmed : `/${trimmed}`));
      if (resolved.host === expectedHost) {
        deduped.add(resolved.toString());
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return Array.from(deduped);
}

export async function submitUrlsToIndexNow(
  urls: string[],
  options?: {
    fetchImpl?: typeof fetch;
    key?: string;
    keyLocation?: string;
  },
): Promise<IndexNowSubmitResult> {
  const siteHost = new URL(SITE_URL).host;
  const normalized = normalizeTargetUrls(urls, siteHost);

  if (normalized.length === 0) {
    return {
      ok: true,
      status: 204,
      submitted: 0,
      urls: [],
      skipped: true,
    };
  }

  const key = options?.key ?? getIndexNowKey();
  const keyLocation = options?.keyLocation ?? getIndexNowKeyLocation();
  const fetchImpl = options?.fetchImpl ?? fetch;

  let lastStatus = 200;
  let totalSubmitted = 0;

  for (let i = 0; i < normalized.length; i += MAX_URLS_PER_BATCH) {
    const batch = normalized.slice(i, i + MAX_URLS_PER_BATCH);
    try {
      const res = await fetchImpl(INDEXNOW_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          host: siteHost,
          key,
          keyLocation,
          urlList: batch,
        }),
        signal: AbortSignal.timeout(15_000),
      });

      lastStatus = res.status;
      if (!res.ok && res.status !== 202) {
        const bodyText = await res.text().catch(() => "");
        return {
          ok: false,
          status: res.status,
          submitted: totalSubmitted,
          urls: normalized,
          error: bodyText ? `HTTP ${res.status}: ${bodyText.slice(0, 200)}` : `HTTP ${res.status}`,
        };
      }
      totalSubmitted += batch.length;
    } catch (err) {
      return {
        ok: false,
        status: 0,
        submitted: totalSubmitted,
        urls: normalized,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    ok: true,
    status: lastStatus,
    submitted: totalSubmitted,
    urls: normalized,
  };
}
