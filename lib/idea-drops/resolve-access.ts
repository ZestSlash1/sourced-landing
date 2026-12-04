import { getCurrentUser } from "@/lib/auth/current-user";
import { getSubscriberByUserId } from "@/lib/subscriptions/store";
import { track } from "@/lib/track";
import type { IdeaDrop, IdeaDropTeaser } from "@/types/idea-drop";
import { canUnlockIdea, getQuotaStatus, hasUnlockedIdea, recordUnlock, type QuotaStatus } from "./quota";
import { resolveUserTier } from "./resolve-user-tier";
import { scopeToTier, toTeaser, type UserTier } from "./scope-to-tier";

export interface ViewerContext {
  subscriberId: string | null;
  userId: string | null;
  tier: UserTier;
  email?: string | null;
}

/** The signed-in subscriber (if any) and their tier, in one call — both list and detail pages need this pair. */
export async function resolveViewerContext(): Promise<ViewerContext> {
  const tier = await resolveUserTier();
  const user = await getCurrentUser();
  if (!user) return { subscriberId: null, userId: null, tier, email: null };

  const subscriber = await getSubscriberByUserId(user.id);
  return {
    subscriberId: subscriber?.id ?? null,
    userId: user.id,
    tier,
    email: subscriber?.email ?? user.email ?? null,
  };
}

export type IdeaAccess =
  | { kind: "full"; idea: IdeaDrop; freshUnlock?: boolean }
  | { kind: "signed-out"; idea: IdeaDropTeaser }
  | { kind: "tier-locked"; idea: IdeaDropTeaser }
  | { kind: "quota-locked"; idea: IdeaDropTeaser; quota: QuotaStatus };

/**
 * Read-only check for a list view — never records an unlock, so browsing
 * the feed never spends anyone's monthly quota. Pass `alreadyUnlocked` (from
 * `unlockedIdeaIds`) once per request rather than querying per idea.
 */
export async function previewAccess(
  idea: IdeaDrop,
  viewer: ViewerContext,
  alreadyUnlocked: Set<string>,
  bonusUnlocks = 0,
): Promise<IdeaAccess> {
  // Anonymous visitors get full access to free-tier ideas (fulfilling the "This week's free card — One, in full" promise).
  // Paid ideas return signed-out teaser.
  if (!viewer.subscriberId) {
    if (idea.tier === "free") {
      return { kind: "full", idea };
    }
    return { kind: "signed-out", idea: toTeaser(idea) };
  }

  const scoped = scopeToTier(idea, viewer.tier);
  if ("locked" in scoped && scoped.locked) {
    return { kind: "tier-locked", idea: scoped };
  }

  if (alreadyUnlocked.has(idea.id)) {
    return { kind: "full", idea: scoped as IdeaDrop };
  }

  const quota =
    bonusUnlocks > 0
      ? await getQuotaStatus(viewer.subscriberId, viewer.tier, bonusUnlocks)
      : await getQuotaStatus(viewer.subscriberId, viewer.tier);
  if (quota.remaining === null || quota.remaining > 0) {
    return { kind: "full", idea: scoped as IdeaDrop };
  }

  return { kind: "quota-locked", idea: toTeaser(idea), quota };
}

/**
 * Access check for the detail page — the only call site that records an
 * unlock. Grants full access and records it when the subscriber is
 * tier-eligible and (already unlocked or under quota); otherwise returns the
 * teaser without touching the quota.
 */
export async function resolveAndRecordAccess(
  idea: IdeaDrop,
  viewer: ViewerContext,
  bonusUnlocks = 0,
): Promise<IdeaAccess> {
  if (!viewer.subscriberId) {
    if (idea.tier === "free") {
      return { kind: "full", idea, freshUnlock: false };
    }
    return { kind: "signed-out", idea: toTeaser(idea) };
  }

  const scoped = scopeToTier(idea, viewer.tier);
  if ("locked" in scoped && scoped.locked) {
    return { kind: "tier-locked", idea: scoped };
  }

  const { allowed, status } =
    bonusUnlocks > 0
      ? await canUnlockIdea(viewer.subscriberId, idea.id, viewer.tier, bonusUnlocks)
      : await canUnlockIdea(viewer.subscriberId, idea.id, viewer.tier);
  if (!allowed) {
    await track({
      eventType: "quota_exhausted",
      userId: viewer.userId,
      metadata: { tier: viewer.tier },
    });
    return { kind: "quota-locked", idea: toTeaser(idea), quota: status };
  }

  const alreadyUnlocked = await hasUnlockedIdea(viewer.subscriberId, idea.id);
  await recordUnlock(viewer.subscriberId, idea.id);
  if (!alreadyUnlocked) {
    await track({
      eventType: "brief_unlocked",
      userId: viewer.userId,
      metadata: { slug: idea.slug },
    });
  }
  return { kind: "full", idea: scoped as IdeaDrop, freshUnlock: !alreadyUnlocked };
}
