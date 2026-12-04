import type { DistributionPack } from "@/lib/agents/types";
import type { IdeaDrop } from "@/types/idea-drop";

export type PublishChannel = "bluesky" | "devto" | "postiz";

export const PUBLISH_CHANNELS: readonly PublishChannel[] = ["bluesky", "devto", "postiz"];

export interface PublishResult {
  channel: PublishChannel;
  status: "published" | "skipped" | "failed";
  externalUrl?: string;
  reason?: string;
}

export interface PublishContext {
  idea: IdeaDrop;
  pack: DistributionPack;
}
