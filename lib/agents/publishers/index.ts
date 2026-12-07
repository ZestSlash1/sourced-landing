import type { DistributionPack } from "@/lib/agents/types";
import type { IdeaDrop } from "@/types/idea-drop";
import { publishToBluesky } from "./bluesky";
import { publishToDevto } from "./devto";
import { publishToPostiz } from "./postiz";
import { publishToTelegramChannel } from "./telegram";
import { PUBLISH_CHANNELS, type PublishChannel, type PublishContext, type PublishResult } from "./types";

export { PUBLISH_CHANNELS, type PublishChannel, type PublishContext, type PublishResult } from "./types";
export { publishToBluesky } from "./bluesky";
export { publishToDevto } from "./devto";
export { publishToPostiz } from "./postiz";
export { buildTelegramChannelPayload, publishToTelegramChannel } from "./telegram";

const CHANNEL_RUNNERS: Record<PublishChannel, (ctx: PublishContext) => Promise<PublishResult>> = {
  bluesky: publishToBluesky,
  devto: publishToDevto,
  postiz: publishToPostiz,
  telegram: publishToTelegramChannel,
};

export interface PublishLaunchPackParams {
  idea: IdeaDrop;
  pack: DistributionPack;
  alreadyPublishedChannels?: Iterable<PublishChannel | string>;
}

export interface PublishLaunchPackOutput {
  results: PublishResult[];
  newlyPublishedChannels: PublishChannel[];
  pendingManualChannels: PublishChannel[];
}

export async function publishLaunchPack({
  idea,
  pack,
  alreadyPublishedChannels = [],
}: PublishLaunchPackParams): Promise<PublishLaunchPackOutput> {
  const alreadySet = new Set(Array.from(alreadyPublishedChannels));

  const results = await Promise.all(
    PUBLISH_CHANNELS.map(async (channel): Promise<PublishResult> => {
      if (alreadySet.has(channel)) {
        return { channel, status: "skipped", reason: "already_published" };
      }
      return CHANNEL_RUNNERS[channel]({ idea, pack });
    }),
  );

  const newlyPublishedChannels = results
    .filter((r) => r.status === "published")
    .map((r) => r.channel);

  const pendingManualChannels = results
    .filter((r) => r.status !== "published" && !alreadySet.has(r.channel))
    .map((r) => r.channel);

  return {
    results,
    newlyPublishedChannels,
    pendingManualChannels,
  };
}
