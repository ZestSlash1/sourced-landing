import "server-only";
import { listPendingReviewIdeas, listPublishedIdeas } from "@/lib/idea-drops/repository";
import { readDistributionPublishedMap } from "./publishers/events";
import type { PublishChannel } from "./publishers/types";
import { getDistributionPacks, getTeamSnapshot } from "./state-store";
import { getTelegramCredentials } from "./telegram-reporter";
import type { DistributionPack } from "./types";
import type { IdeaDrop } from "@/types/idea-drop";

export interface TelegramStudioChannelStatus {
  telegram: boolean;
  bluesky: boolean;
  devto: boolean;
  postiz: boolean;
}

export interface TelegramStudioPublishedRecord {
  channels: PublishChannel[];
  externalUrls: Record<string, string>;
  updatedAt?: string;
}

export interface TelegramStudioState {
  botConfigured: boolean;
  channelConfigured: boolean;
  channelLabel: string | null;
  workerOnline: boolean;
  channelsReady: TelegramStudioChannelStatus;
  pendingDrops: IdeaDrop[];
  publishedDrops: IdeaDrop[];
  packs: DistributionPack[];
  publishedMap: Record<string, TelegramStudioPublishedRecord>;
}

function maskChannelId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("@")) return trimmed;
  if (trimmed.length <= 6) return trimmed;
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function getTelegramStudioReadiness(): {
  botConfigured: boolean;
  channelConfigured: boolean;
  channelLabel: string | null;
  channelsReady: TelegramStudioChannelStatus;
} {
  const creds = getTelegramCredentials();
  const token = (process.env.SOURCED_TELEGRAM_BOT_TOKEN || "").trim();
  const channelId = (process.env.SOURCED_TELEGRAM_CHANNEL_ID || "").trim();

  const bluesky = Boolean(
    (process.env.BLUESKY_HANDLE || "").trim() && (process.env.BLUESKY_APP_PASSWORD || "").trim(),
  );
  const devto = Boolean((process.env.DEVTO_API_KEY || "").trim());
  const postiz = Boolean(
    (process.env.POSTIZ_API_URL || "").trim() &&
      (process.env.POSTIZ_API_KEY || "").trim() &&
      (process.env.POSTIZ_INTEGRATION_IDS || "").trim(),
  );
  const telegram = Boolean(token && channelId);

  return {
    botConfigured: Boolean(creds),
    channelConfigured: telegram,
    channelLabel: maskChannelId(channelId),
    channelsReady: { telegram, bluesky, devto, postiz },
  };
}

export async function getTelegramStudioState(): Promise<TelegramStudioState> {
  const readiness = getTelegramStudioReadiness();
  const [snap, pendingDrops, publishedDrops, packs, distMap] = await Promise.all([
    getTeamSnapshot(),
    listPendingReviewIdeas(),
    listPublishedIdeas(),
    getDistributionPacks(),
    readDistributionPublishedMap().catch(() => new Map()),
  ]);

  const publishedMap: Record<string, TelegramStudioPublishedRecord> = {};
  for (const [slug, entry] of Array.from(distMap.entries())) {
    publishedMap[slug] = {
      channels: Array.from(entry.channels),
      externalUrls: entry.externalUrls,
      ...(entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
    };
  }

  return {
    ...readiness,
    workerOnline: snap.workerOnline,
    pendingDrops: pendingDrops.slice(0, 20),
    publishedDrops: publishedDrops.slice(0, 20),
    packs,
    publishedMap,
  };
}
