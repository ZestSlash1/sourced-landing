import type { PublishContext, PublishResult } from "./types";

const BSKY_SERVICE_URL = "https://bsky.social";
export const MAX_BLUESKY_GRAPHEMES = 300;
const textEncoder = new TextEncoder();
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

interface BlueskyFacet {
  index: { byteStart: number; byteEnd: number };
  features: Array<{ $type: "app.bsky.richtext.facet#link"; uri: string }>;
}

interface StrongRef {
  uri: string;
  cid: string;
}

/** Number of user-perceived characters (what Bluesky's 300 limit counts). */
export function graphemeCount(text: string): number {
  return Array.from(segmenter.segment(text)).length;
}

export function truncateGraphemes(text: string, maxGraphemes = MAX_BLUESKY_GRAPHEMES): string {
  const segments = Array.from(segmenter.segment(text), (s) => s.segment);
  if (segments.length <= maxGraphemes) return text;
  if (maxGraphemes <= 1) return segments.slice(0, Math.max(0, maxGraphemes)).join("");
  return `${segments.slice(0, maxGraphemes - 1).join("").trimEnd()}…`;
}

/**
 * Enforces the grapheme limit while keeping a trailing URL intact. The campaign
 * link (with its UTM tags) is the whole point of the post, so when text must be
 * cut we shorten the prose in front of it instead of chopping the URL in half.
 */
export function fitBlueskyText(raw: string, maxGraphemes = MAX_BLUESKY_GRAPHEMES): string {
  const text = raw.trim();
  if (graphemeCount(text) <= maxGraphemes) return text;

  const trailing = text.match(/(https?:\/\/\S+)$/);
  if (trailing && trailing.index !== undefined) {
    const url = trailing[1];
    const room = maxGraphemes - graphemeCount(url) - 1;
    if (room >= 20) {
      const head = text.slice(0, trailing.index).trimEnd();
      return `${truncateGraphemes(head, room)} ${url}`;
    }
  }
  return truncateGraphemes(text, maxGraphemes);
}

export function extractUrlFacets(text: string): BlueskyFacet[] {
  const facets: BlueskyFacet[] = [];
  const urlRegex = /https?:\/\/[^\s)\]]+/g;
  let match: RegExpExecArray | null;
  while ((match = urlRegex.exec(text)) !== null) {
    const raw = match[0];
    const clean = raw.replace(/[.,;!?]+$/, "");
    const idx = match.index;
    if (!clean) continue;

    const byteStart = textEncoder.encode(text.slice(0, idx)).byteLength;
    const byteEnd = byteStart + textEncoder.encode(clean).byteLength;
    facets.push({
      index: { byteStart, byteEnd },
      features: [{ $type: "app.bsky.richtext.facet#link", uri: clean }],
    });
  }
  return facets;
}

export interface BlueskyThreadInput {
  /** Ordered posts. One entry = a single post; several = a reply-chained thread. */
  parts: string[];
}

export interface BlueskyThreadResult {
  status: "published" | "skipped" | "failed";
  /** Public URL of the root post. */
  externalUrl?: string;
  /** AT-URI of the root post. */
  externalPostId?: string;
  postedParts?: number;
  totalParts?: number;
  reason?: string;
  /** Set when the root is live but a later part failed; the caller must NOT retry (it would repost the root). */
  warning?: string;
  retryable?: boolean;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * Direct ATProto poster. Part 0 becomes the thread root; every later part replies
 * to the previous one with `reply: { root, parent }` so Bluesky renders one thread.
 * Each part is clamped to 300 graphemes and gets its own link facets.
 */
export async function publishBlueskyThread({ parts }: BlueskyThreadInput): Promise<BlueskyThreadResult> {
  const handle = (process.env.BLUESKY_HANDLE || "").trim();
  const password = (process.env.BLUESKY_APP_PASSWORD || "").trim();
  if (!handle || !password) {
    return { status: "skipped", reason: "missing_credentials" };
  }

  const texts = parts.map((p) => fitBlueskyText(p)).filter((p) => p.length > 0);
  if (texts.length === 0) return { status: "failed", reason: "empty_thread", retryable: false };

  const serviceUrl = (process.env.BLUESKY_SERVICE_URL || BSKY_SERVICE_URL).trim().replace(/\/+$/, "");

  try {
    const sessionRes = await fetch(`${serviceUrl}/xrpc/com.atproto.server.createSession`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: handle, password }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!sessionRes.ok) {
      return {
        status: "failed",
        reason: `createSession HTTP ${sessionRes.status}`,
        retryable: isRetryableStatus(sessionRes.status),
      };
    }

    const session = (await sessionRes.json()) as {
      did?: string;
      accessJwt?: string;
      handle?: string;
    };
    if (!session.did || !session.accessJwt) {
      return { status: "failed", reason: "createSession missing did or accessJwt", retryable: false };
    }

    let root: StrongRef | null = null;
    let parent: StrongRef | null = null;
    let rootUri: string | undefined;
    let posted = 0;

    for (let index = 0; index < texts.length; index++) {
      const text = texts[index];
      const facets = extractUrlFacets(text);
      const recordRes = await fetch(`${serviceUrl}/xrpc/com.atproto.repo.createRecord`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessJwt}`,
        },
        body: JSON.stringify({
          repo: session.did,
          collection: "app.bsky.feed.post",
          record: {
            $type: "app.bsky.feed.post",
            text,
            createdAt: new Date().toISOString(),
            ...(facets.length > 0 ? { facets } : {}),
            ...(root && parent ? { reply: { root, parent } } : {}),
          },
        }),
        signal: AbortSignal.timeout(15_000),
      }).catch((err: unknown) => err as Error);

      if (recordRes instanceof Error || !recordRes.ok) {
        const reason =
          recordRes instanceof Error ? recordRes.message : `createRecord HTTP ${recordRes.status}`;
        if (posted === 0) {
          return {
            status: "failed",
            reason,
            retryable: recordRes instanceof Error ? true : isRetryableStatus(recordRes.status),
          };
        }
        return partialThread(session, handle, rootUri, posted, texts.length, `${reason} at part ${index + 1}/${texts.length}`);
      }

      const created = (await recordRes.json().catch(() => ({}))) as { uri?: string; cid?: string };
      if (index === 0) {
        rootUri = created.uri;
      }
      posted++;

      if (index < texts.length - 1) {
        if (!created.uri || !created.cid) {
          return partialThread(
            session,
            handle,
            rootUri,
            posted,
            texts.length,
            `createRecord returned no uri/cid, cannot chain part ${index + 2}/${texts.length}`,
          );
        }
        const ref: StrongRef = { uri: created.uri, cid: created.cid };
        if (!root) root = ref;
        parent = ref;
      }
    }

    return {
      status: "published",
      ...publicRefs(session, handle, rootUri),
      postedParts: posted,
      totalParts: texts.length,
    };
  } catch (err) {
    return {
      status: "failed",
      reason: err instanceof Error ? err.message : String(err),
      retryable: true,
    };
  }
}

function publicRefs(
  session: { handle?: string },
  fallbackHandle: string,
  rootUri: string | undefined,
): { externalUrl: string; externalPostId?: string } {
  const rkey = rootUri?.split("/").pop();
  const resolvedHandle = session.handle || fallbackHandle;
  return {
    externalUrl: rkey ? `https://bsky.app/profile/${resolvedHandle}/post/${rkey}` : `https://bsky.app/profile/${resolvedHandle}`,
    ...(rootUri ? { externalPostId: rootUri } : {}),
  };
}

/** Root is live but the chain broke. Report published-with-warning so the caller never reposts the root. */
function partialThread(
  session: { handle?: string },
  handle: string,
  rootUri: string | undefined,
  posted: number,
  total: number,
  warning: string,
): BlueskyThreadResult {
  return {
    status: "published",
    ...publicRefs(session, handle, rootUri),
    postedParts: posted,
    totalParts: total,
    warning: `partial_thread ${posted}/${total}: ${warning}`,
  };
}

/** Launch-pack publisher: posts `pack.blueskyPost` as a single post. */
export async function publishToBluesky({ pack }: PublishContext): Promise<PublishResult> {
  const out = await publishBlueskyThread({ parts: [pack.blueskyPost] });
  return {
    channel: "bluesky",
    status: out.status,
    ...(out.reason ? { reason: out.reason } : {}),
    ...(out.status === "published" && out.externalUrl ? { externalUrl: out.externalUrl } : {}),
  };
}
