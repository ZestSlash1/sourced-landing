import "server-only";
import { createHash } from "node:crypto";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { DistributionPack } from "@/lib/agents/types";
import type { IdeaDrop } from "@/types/idea-drop";
import {
  publishLaunchPack,
  publishToBluesky,
  publishToDevto,
  publishToPostiz,
  publishToTelegramChannel,
} from "./index";
import { PUBLISH_CHANNELS, type PublishChannel, type PublishContext, type PublishResult } from "./types";

export const SYSTEM_CREW_SESSION_ID = "system:agent-crew";
export const DISTRIBUTION_PUBLISHED_EVENT_TYPE = "distribution_published";

export function deterministicCrewEventId(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export interface DistributionPublishedEntry {
  channels: Set<PublishChannel>;
  externalUrls: Record<string, string>;
  updatedAt?: string;
}

export async function readDistributionPublishedMap(): Promise<Map<string, DistributionPublishedEntry>> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("events")
    .select("metadata")
    .eq("session_id", SYSTEM_CREW_SESSION_ID)
    .eq("event_type", DISTRIBUTION_PUBLISHED_EVENT_TYPE)
    .limit(2000);

  if (error) {
    throw new Error(`readDistributionPublishedMap failed: ${error.message}`);
  }

  const map = new Map<string, DistributionPublishedEntry>();
  const validChannels = new Set<string>(PUBLISH_CHANNELS);

  for (const row of data ?? []) {
    const meta = (row as { metadata?: Record<string, unknown> | null }).metadata;
    if (!meta || typeof meta !== "object") continue;
    const slug = typeof meta.slug === "string" ? meta.slug.trim() : "";
    if (!slug) continue;

    const entry = map.get(slug) ?? { channels: new Set<PublishChannel>(), externalUrls: {} };
    if (Array.isArray(meta.channels)) {
      for (const ch of meta.channels) {
        if (typeof ch === "string" && validChannels.has(ch)) {
          entry.channels.add(ch as PublishChannel);
        }
      }
    }
    if (meta.externalUrls && typeof meta.externalUrls === "object") {
      for (const [k, v] of Object.entries(meta.externalUrls as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) {
          entry.externalUrls[k] = v.trim();
        }
      }
    }
    if (typeof meta.updatedAt === "string") {
      entry.updatedAt = meta.updatedAt;
    }
    map.set(slug, entry);
  }

  return map;
}

const SINGLE_CHANNEL_RUNNERS: Record<PublishChannel, (ctx: PublishContext) => Promise<PublishResult>> = {
  bluesky: publishToBluesky,
  devto: publishToDevto,
  postiz: publishToPostiz,
  telegram: publishToTelegramChannel,
};

export async function publishAndRecordChannels(params: {
  idea: IdeaDrop;
  pack: DistributionPack;
  channels?: PublishChannel[];
  customTelegramText?: string;
  force?: boolean;
}): Promise<{
  results: PublishResult[];
  newlyPublishedChannels: PublishChannel[];
  allPublishedChannels: PublishChannel[];
  externalUrls: Record<string, string>;
}> {
  const { idea, pack, channels, customTelegramText, force = false } = params;
  const slug = idea.slug.trim();
  const existingMap = await readDistributionPublishedMap();
  const existing = existingMap.get(slug) ?? { channels: new Set<PublishChannel>(), externalUrls: {} };

  let results: PublishResult[];
  if (channels && channels.length > 0) {
    results = await Promise.all(
      channels.map(async (ch): Promise<PublishResult> => {
        if (!force && existing.channels.has(ch)) {
          return { channel: ch, status: "skipped", reason: "already_published" };
        }
        return SINGLE_CHANNEL_RUNNERS[ch]({
          idea,
          pack,
          ...(ch === "telegram" && customTelegramText ? { customText: customTelegramText } : {}),
        });
      }),
    );
  } else {
    const out = await publishLaunchPack({
      idea,
      pack,
      alreadyPublishedChannels: force ? [] : existing.channels,
    });
    results = out.results;
  }

  const newlyPublishedChannels = results
    .filter((r) => r.status === "published")
    .map((r) => r.channel);

  const mergedChannels = new Set<PublishChannel>([
    ...Array.from(existing.channels),
    ...newlyPublishedChannels,
  ]);
  const mergedUrls: Record<string, string> = { ...existing.externalUrls };
  for (const r of results) {
    if (r.status === "published" && r.externalUrl) {
      mergedUrls[r.channel] = r.externalUrl;
    }
  }

  if (newlyPublishedChannels.length > 0) {
    const supabase = getSupabaseServerClient();
    const { error } = await supabase.from("events").upsert(
      {
        id: deterministicCrewEventId(`${DISTRIBUTION_PUBLISHED_EVENT_TYPE}:${slug}`),
        event_type: DISTRIBUTION_PUBLISHED_EVENT_TYPE,
        session_id: SYSTEM_CREW_SESSION_ID,
        metadata: {
          slug,
          ideaId: idea.id,
          channels: Array.from(mergedChannels),
          externalUrls: mergedUrls,
          updatedAt: new Date().toISOString(),
        },
      },
      { onConflict: "id" },
    );
    if (error) {
      throw new Error(`publishAndRecordChannels events write failed: ${error.message}`);
    }
  }

  return {
    results,
    newlyPublishedChannels,
    allPublishedChannels: Array.from(mergedChannels),
    externalUrls: mergedUrls,
  };
}
