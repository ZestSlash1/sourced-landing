import type { PublishContext, PublishResult } from "./types";

const BSKY_SERVICE_URL = "https://bsky.social";
const MAX_BLUESKY_GRAPHEMES = 300;
const textEncoder = new TextEncoder();

interface BlueskyFacet {
  index: { byteStart: number; byteEnd: number };
  features: Array<{ $type: "app.bsky.richtext.facet#link"; uri: string }>;
}

function truncateGraphemes(text: string, maxGraphemes = MAX_BLUESKY_GRAPHEMES): string {
  const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
  const segments = Array.from(segmenter.segment(text), (s) => s.segment);
  if (segments.length <= maxGraphemes) return text;
  if (maxGraphemes <= 1) return segments.slice(0, Math.max(0, maxGraphemes)).join("");
  return `${segments.slice(0, maxGraphemes - 1).join("").trimEnd()}…`;
}

function extractUrlFacets(text: string): BlueskyFacet[] {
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

/**
 * Direct ATProto poster (`com.atproto.server.createSession` + `app.bsky.feed.post`).
 */
export async function publishToBluesky({ pack }: PublishContext): Promise<PublishResult> {
  const handle = (process.env.BLUESKY_HANDLE || "").trim();
  const password = (process.env.BLUESKY_APP_PASSWORD || "").trim();
  if (!handle || !password) {
    return { channel: "bluesky", status: "skipped", reason: "missing_credentials" };
  }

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
        channel: "bluesky",
        status: "failed",
        reason: `createSession HTTP ${sessionRes.status}`,
      };
    }

    const session = (await sessionRes.json()) as {
      did?: string;
      accessJwt?: string;
      handle?: string;
    };
    if (!session.did || !session.accessJwt) {
      return {
        channel: "bluesky",
        status: "failed",
        reason: "createSession missing did or accessJwt",
      };
    }

    const postText = truncateGraphemes(pack.blueskyPost.trim(), MAX_BLUESKY_GRAPHEMES);
    const facets = extractUrlFacets(postText);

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
          text: postText,
          createdAt: new Date().toISOString(),
          ...(facets.length > 0 ? { facets } : {}),
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!recordRes.ok) {
      return {
        channel: "bluesky",
        status: "failed",
        reason: `createRecord HTTP ${recordRes.status}`,
      };
    }

    const recordData = (await recordRes.json()) as { uri?: string };
    const rkey = recordData.uri?.split("/").pop();
    const resolvedHandle = session.handle || handle;
    const externalUrl = rkey
      ? `https://bsky.app/profile/${resolvedHandle}/post/${rkey}`
      : `https://bsky.app/profile/${resolvedHandle}`;

    return {
      channel: "bluesky",
      status: "published",
      externalUrl,
    };
  } catch (err) {
    return {
      channel: "bluesky",
      status: "failed",
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
