import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { listAllIdeas, listPublishedIdeas, upsertIdeaDrop } from "@/lib/idea-drops/repository";
import { absoluteUrl } from "@/lib/seo";
import { submitUrlsToIndexNow } from "@/lib/seo/indexnow";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { CLASSIFICATION_CONFIDENCE_FLOOR, classifySignals } from "@/lib/ingest/classification";
import { clusterSignals, MIN_CLUSTER_PLATFORMS, MIN_CLUSTER_SIZE } from "@/lib/ingest/clustering";
import { checkCompetitiveLandscape } from "@/lib/ingest/competitive-landscape";
import { DAILY_DRAFT_CAP, draftsCreatedToday } from "@/lib/ingest/daily-cap";
import { draftIdeaFromCluster } from "@/lib/ingest/draft-model";
import { generateMissingEmbeddings } from "@/lib/ingest/embeddings";
import {
  expireStaleQueuedJobs,
  finishJob,
  listRunningJobs,
  requeueJob,
} from "@/lib/ingest/pipeline-jobs-repository";
import { POLLER_LIST, type PollerId } from "@/lib/ingest/poller-ids";
import { runPoller } from "@/lib/ingest/poller-registry";
import {
  listComplaintSignalsForClustering,
  listSignalsByIds,
  listSignalSourceOutcomes,
  listUnclassifiedSignals,
  markSignalsDrafted,
  persistClusterKeys,
  saveClassifications,
  saveEmbeddings,
} from "@/lib/ingest/raw-signals-repository";
import { generateDistributionPack } from "./distribution-generator";
import { omniRouteHeaders } from "@/lib/llm/providers/omniroute";
import { PUBLISH_CHANNELS, publishLaunchPack, type PublishChannel } from "./publishers";
import { computeBuildabilityScore, evaluateClusterWithSkeptic } from "./skeptic-gate";
import {
  getAgentConfig,
  getAgentRuntime,
  getDistributionPacks,
  getTeamSnapshot,
  updateAgentRuntime,
  upsertDistributionPack,
} from "./state-store";
import {
  formatPulseMessage,
  reportNewDraftReady,
  reportNewLaunchPack,
  sendTelegramMessage,
} from "./telegram-reporter";
import type { AgentId, ApprovedClusterItem, SourceRoiEntry } from "./types";

export interface CrewRunOutput {
  summary: string;
  metrics: Record<string, number | string>;
}

const ORPHAN_EXPIRE_MS = 6 * 60 * 60 * 1000;
const STALE_QUEUED_EXPIRE_MS = 24 * 60 * 60 * 1000;

async function probeEndpoint(url: string, headers?: Record<string, string>): Promise<boolean> {
  const normalizedUrl = url.replace("://localhost", "://127.0.0.1");
  try {
    const res = await fetch(normalizedUrl, { headers, signal: AbortSignal.timeout(12_000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function runScout(): Promise<CrewRunOutput> {
  const runtime = await getAgentRuntime();
  const prevMetrics = runtime.agents.scout.metrics ?? {};
  const roiMap = new Map(runtime.sourceRoi.map((r) => [r.source, r.priorityWeight]));
  const now = Date.now();

  const ranked = POLLER_LIST.map(({ id }) => {
    const lastIso = prevMetrics[`last_${id}`];
    const lastMs = typeof lastIso === "string" ? Date.parse(lastIso) : 0;
    const elapsedSec = Number.isFinite(lastMs) && lastMs > 0 ? Math.max(60, (now - lastMs) / 1000) : 86_400;
    const weight = roiMap.get(id) ?? 1.0;
    return { id, score: elapsedSec * weight };
  })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  let totalFetched = 0;
  let totalInserted = 0;
  let failures = 0;
  const nextMetrics: Record<string, number | string> = { ...prevMetrics };
  const polledNames: string[] = [];

  for (const { id } of ranked) {
    try {
      const res = await runPoller(id);
      totalFetched += res.fetched;
      totalInserted += res.inserted;
      nextMetrics[`last_${id}`] = new Date().toISOString();
      polledNames.push(`${id}(+${res.inserted})`);
    } catch {
      failures++;
      polledNames.push(`${id}(err)`);
    }
  }

  nextMetrics.lastFetched = totalFetched;
  nextMetrics.lastInserted = totalInserted;

  return {
    summary: `Polled ${polledNames.join(", ")} · +${totalInserted} new / ${totalFetched} fetched${failures ? ` (${failures} failed)` : ""}`,
    metrics: nextMetrics,
  };
}

async function runTriage(): Promise<CrewRunOutput> {
  const batch = await listUnclassifiedSignals(30);
  let classifiedCount = 0;
  let complaintsFound = 0;

  if (batch.length > 0) {
    const { results } = await classifySignals(batch, { cap: 30 });
    classifiedCount = results.length;
    complaintsFound = results.filter((r) => r.result.isComplaint).length;
    if (results.length > 0) {
      await saveClassifications(
        results.map((r) => ({
          signalId: r.signalId,
          isComplaint: r.result.isComplaint,
          problemStatement: r.result.problemStatement,
          domain: r.result.domain,
          confidence: r.result.confidence,
        })),
      );
    }
  }

  const complaintPool = await listComplaintSignalsForClustering(CLASSIFICATION_CONFIDENCE_FLOOR);
  const missingEmbed = complaintPool.filter((s) => !s.embedding).slice(0, 40);
  let embeddedCount = 0;
  if (missingEmbed.length > 0) {
    const { results } = await generateMissingEmbeddings(missingEmbed);
    if (results.length > 0) {
      await saveEmbeddings(results);
      embeddedCount = results.length;
    }
  }

  return {
    summary: `Classified ${classifiedCount} (${complaintsFound} complaints) · Embedded ${embeddedCount} signals`,
    metrics: {
      classified: classifiedCount,
      complaintsFound,
      embedded: embeddedCount,
      complaintPoolSize: complaintPool.length,
    },
  };
}

async function runArbiter(): Promise<CrewRunOutput> {
  const signals = await listComplaintSignalsForClustering(CLASSIFICATION_CONFIDENCE_FLOOR);
  const { clusters, stats } = clusterSignals(signals);

  const assignments = clusters
    .filter((c) => c.signals.length > 1)
    .flatMap((c) => c.signals.map((s) => ({ signalId: s.id, clusterKey: c.key })));
  if (assignments.length > 0) {
    await persistClusterKeys(assignments);
  }

  const runtime = await getAgentRuntime();
  const knownApproved = new Set(runtime.approvedClusters.map((c) => c.fingerprint));
  const knownRejected = runtime.rejectedClusterKeys ?? {};

  const candidates = clusters
    .filter((c) => c.passesBar)
    .filter((c) => {
      const fp = `${c.key}:${c.signals.length}`;
      return !knownApproved.has(fp) && !knownRejected[fp];
    })
    .slice(0, 6);

  const newlyApproved: ApprovedClusterItem[] = [];
  const newlyRejected: { fp: string; reason: string }[] = [];

  for (const cluster of candidates) {
    const fp = `${cluster.key}:${cluster.signals.length}`;
    const verdict = await evaluateClusterWithSkeptic(cluster);
    if (verdict.approved) {
      newlyApproved.push({
        clusterKey: cluster.key,
        fingerprint: fp,
        signalIds: cluster.signals.map((s) => s.id),
        signalCount: cluster.signals.length,
        platformCount: cluster.platformCount,
        crossPlatform: cluster.crossPlatform,
        purityScore: verdict.purityScore,
        sharedProblem: verdict.sharedProblem,
        reason: verdict.reason,
        approvedAt: new Date().toISOString(),
      });
    } else {
      newlyRejected.push({ fp, reason: verdict.reason });
    }
  }

  if (newlyApproved.length > 0 || newlyRejected.length > 0) {
    await updateAgentRuntime((prev) => {
      const mergedApproved = [...prev.approvedClusters, ...newlyApproved].sort(
        (a, b) => b.purityScore - a.purityScore,
      );
      const mergedRejected = { ...prev.rejectedClusterKeys };
      for (const r of newlyRejected) mergedRejected[r.fp] = r.reason;

      const rejLogs = newlyRejected.map((r) => ({
        id: randomUUID(),
        ts: new Date().toISOString(),
        agentId: "arbiter" as const,
        level: "warn" as const,
        summary: `Filtered cluster ${r.fp.slice(0, 8)}: ${r.reason}`,
      }));

      return {
        ...prev,
        approvedClusters: mergedApproved,
        rejectedClusterKeys: mergedRejected,
        activityLog: [...rejLogs, ...prev.activityLog],
      };
    });
  }

  return {
    summary: `Clustered ${stats.signalsConsidered} signals (${stats.clustersPassingBar} passed bar) · Skeptic +${newlyApproved.length} approved / -${newlyRejected.length} rejected`,
    metrics: {
      signalsConsidered: stats.signalsConsidered,
      clustersPassingBar: stats.clustersPassingBar,
      approvedAdded: newlyApproved.length,
      rejectedAdded: newlyRejected.length,
    },
  };
}

async function runArchitect(): Promise<CrewRunOutput> {
  const alreadyToday = await draftsCreatedToday();
  const remaining = Math.max(0, DAILY_DRAFT_CAP - alreadyToday);
  if (remaining === 0) {
    return {
      summary: "Daily draft cap reached — standing by",
      metrics: { drafted: 0, alreadyToday },
    };
  }

  const [config, runtime] = await Promise.all([getAgentConfig(), getAgentRuntime()]);
  if (runtime.approvedClusters.length === 0) {
    return {
      summary: "No approved clusters queued — waiting on Arbiter",
      metrics: { drafted: 0, queuedClusters: 0 },
    };
  }

  const batch = runtime.approvedClusters.slice(0, Math.min(2, remaining));
  const consumedFingerprints = new Set(batch.map((b) => b.fingerprint));

  let drafted = 0;
  let skipped = 0;

  for (const item of batch) {
    const liveSignals = await listSignalsByIds(item.signalIds);
    const undrafted = liveSignals.filter((s) => s.draftedIdeaId === null);
    const platformCount = new Set(undrafted.map((s) => s.source)).size;
    if (undrafted.length < MIN_CLUSTER_SIZE || platformCount < MIN_CLUSTER_PLATFORMS) {
      skipped++;
      continue;
    }

    const { idea } = await draftIdeaFromCluster({
      key: item.clusterKey,
      signals: undrafted,
      passesBar: true,
      platformCount,
      crossPlatform: platformCount >= 2,
    });

    try {
      const { result } = await checkCompetitiveLandscape(idea.problem.summary);
      idea.competitiveLandscape = result;
    } catch {
      // Leave competitiveLandscape null on search failure, matching runDraftPass.
    }

    idea.demandScore = computeBuildabilityScore({
      purityScore: item.purityScore,
      signalCount: undrafted.length,
      crossPlatform: item.crossPlatform,
      verdict: idea.competitiveLandscape?.verdict ?? null,
    });
    idea.status = item.purityScore >= 60 ? "pending_review" : "draft";

    const saved = await upsertIdeaDrop(idea);
    await markSignalsDrafted(
      undrafted.map((s) => s.id),
      saved.id,
    );
    await reportNewDraftReady(
      {
        id: saved.id,
        title: saved.title,
        slug: saved.slug,
        category: saved.category,
        demandScore: saved.demandScore,
        evidenceCount: saved.evidence.length,
        platformCount: saved.platformCount ?? platformCount,
        problemSummary: saved.problem.summary,
        status: saved.status,
      },
      config.quietAlerts,
    );
    drafted++;
  }

  await updateAgentRuntime((prev) => ({
    ...prev,
    approvedClusters: prev.approvedClusters.filter((c) => !consumedFingerprints.has(c.fingerprint)),
  }));

  return {
    summary: `Drafted ${drafted} brief(s) with competitor check & purity score${skipped ? ` (${skipped} skipped)` : ""}`,
    metrics: { drafted, skipped, remainingAfter: Math.max(0, remaining - drafted) },
  };
}

const SYSTEM_CREW_SESSION_ID = "system:agent-crew";
const DISTRIBUTION_PUBLISHED_EVENT_TYPE = "distribution_published";
const MAX_AUTO_PUBLISH_DROPS_PER_RUN = 5;

function deterministicCrewEventId(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export async function runDistributor(): Promise<CrewRunOutput> {
  const supabase = getSupabaseServerClient();
  const [config, published, existingPacks, distEventsRes] = await Promise.all([
    getAgentConfig(),
    listPublishedIdeas(),
    getDistributionPacks(),
    supabase
      .from("events")
      .select("metadata")
      .eq("session_id", SYSTEM_CREW_SESSION_ID)
      .eq("event_type", DISTRIBUTION_PUBLISHED_EVENT_TYPE)
      .limit(2000),
  ]);

  if (distEventsRes.error) {
    throw new Error(`runDistributor events read failed: ${distEventsRes.error.message}`);
  }

  const publishedChannelsBySlug = new Map<string, Set<PublishChannel>>();
  const externalUrlsBySlug = new Map<string, Record<string, string>>();
  const validChannelSet = new Set<string>(PUBLISH_CHANNELS);

  for (const row of distEventsRes.data ?? []) {
    const meta = (row as { metadata?: Record<string, unknown> | null }).metadata;
    if (!meta || typeof meta !== "object") continue;
    const slug = typeof meta.slug === "string" ? meta.slug.trim() : "";
    if (!slug) continue;

    const channelSet = publishedChannelsBySlug.get(slug) ?? new Set<PublishChannel>();
    if (Array.isArray(meta.channels)) {
      for (const ch of meta.channels) {
        if (typeof ch === "string" && validChannelSet.has(ch)) {
          channelSet.add(ch as PublishChannel);
        }
      }
    }
    publishedChannelsBySlug.set(slug, channelSet);

    const urls = externalUrlsBySlug.get(slug) ?? {};
    if (meta.externalUrls && typeof meta.externalUrls === "object") {
      for (const [k, v] of Object.entries(meta.externalUrls as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) {
          urls[k] = v.trim();
        }
      }
    }
    externalUrlsBySlug.set(slug, urls);
  }

  const packByIdeaId = new Map(existingPacks.map((p) => [p.ideaId, p]));
  const missing = published.filter((idea) => !packByIdeaId.has(idea.id)).slice(0, 3);

  let generated = 0;
  const newlyGeneratedIds = new Set<string>();
  for (const idea of missing) {
    const pack = await generateDistributionPack(idea);
    await upsertDistributionPack(pack);
    packByIdeaId.set(idea.id, pack);
    newlyGeneratedIds.add(idea.id);
    generated++;
  }

  let autoPublishedCount = 0;
  let manualFallbackCount = 0;
  let dropsProcessed = 0;

  for (const idea of published) {
    const pack = packByIdeaId.get(idea.id);
    if (!pack) continue;

    const slug = idea.slug.trim();
    const alreadyChannels = publishedChannelsBySlug.get(slug) ?? new Set<PublishChannel>();
    let publishedForDrop: string[] = [];
    let pendingForDrop: string[] = [];

    if (alreadyChannels.size < PUBLISH_CHANNELS.length && dropsProcessed < MAX_AUTO_PUBLISH_DROPS_PER_RUN) {
      dropsProcessed++;
      const pubOut = await publishLaunchPack({
        idea,
        pack,
        alreadyPublishedChannels: alreadyChannels,
      });

      autoPublishedCount += pubOut.newlyPublishedChannels.length;
      manualFallbackCount += pubOut.pendingManualChannels.length;
      publishedForDrop = pubOut.newlyPublishedChannels;
      pendingForDrop = pubOut.pendingManualChannels;

      if (pubOut.newlyPublishedChannels.length > 0) {
        const mergedChannels = new Set<PublishChannel>([
          ...Array.from(alreadyChannels),
          ...pubOut.newlyPublishedChannels,
        ]);
        const mergedUrls: Record<string, string> = {
          ...(externalUrlsBySlug.get(slug) ?? {}),
        };
        for (const res of pubOut.results) {
          if (res.status === "published" && res.externalUrl) {
            mergedUrls[res.channel] = res.externalUrl;
          }
        }

        const { error: upsertErr } = await supabase.from("events").upsert(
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

        if (upsertErr) {
          throw new Error(`runDistributor events write failed: ${upsertErr.message}`);
        }

        publishedChannelsBySlug.set(slug, mergedChannels);
        externalUrlsBySlug.set(slug, mergedUrls);
      }
    }

    if (newlyGeneratedIds.has(idea.id)) {
      await reportNewLaunchPack(pack, config.quietAlerts, {
        publishedChannels: publishedForDrop,
        pendingManualChannels: pendingForDrop,
      });
    }
  }

  const totalPacks = existingPacks.length + generated;
  const summary =
    generated > 0 || autoPublishedCount > 0
      ? `Launch vault: +${generated} pack(s) (${totalPacks} total) · Auto-posted ${autoPublishedCount} channel(s), ${manualFallbackCount} manual fallback`
      : `Launch vault up to date (${totalPacks} packs · ${manualFallbackCount} manual fallback)`;

  return {
    summary,
    metrics: {
      generated,
      totalPacks,
      autoPublished: autoPublishedCount,
      manualFallback: manualFallbackCount,
    },
  };
}

export async function buildStudioPulseMessage(): Promise<{ text: string; quietAlerts: boolean }> {
  const [snap, ideas] = await Promise.all([getTeamSnapshot(), listAllIdeas()]);
  const counts = {
    published: ideas.filter((i) => i.status === "published").length,
    pendingReview: ideas.filter((i) => i.status === "pending_review").length,
    drafts: ideas.filter((i) => i.status === "draft" || i.status === "needs_evidence").length,
  };
  return {
    text: formatPulseMessage({ snap, counts }),
    quietAlerts: snap.config.quietAlerts,
  };
}

export async function sendStudioPulseNow(chatId?: number): Promise<boolean> {
  const { text, quietAlerts } = await buildStudioPulseMessage();
  return sendTelegramMessage(text, { disableNotification: chatId ? false : quietAlerts, chatId });
}

async function runGuardian(): Promise<CrewRunOutput> {
  const runningOrphans = await listRunningJobs();
  const now = Date.now();
  let requeued = 0;
  let expiredOrphans = 0;

  for (const job of runningOrphans) {
    const ageMs = now - Date.parse(job.startedAt ?? job.createdAt);
    if (ageMs > ORPHAN_EXPIRE_MS) {
      await finishJob(job.id, { error: "Expired orphaned running job by Guardian" });
      expiredOrphans++;
    } else {
      await requeueJob(job.id);
      requeued++;
    }
  }

  const expiredQueued = await expireStaleQueuedJobs(STALE_QUEUED_EXPIRE_MS);

  const ollamaUrl = process.env.OLLAMA_URL;
  const omnirouteUrl = process.env.OMNIROUTE_URL ?? "http://localhost:20128";
  const [config, prevRuntime, ollamaOk, omnirouteOk, outcomes, published] = await Promise.all([
    getAgentConfig(),
    getAgentRuntime(),
    ollamaUrl ? probeEndpoint(`${ollamaUrl.replace(/\/+$/, "")}/api/tags`) : Promise.resolve(false),
    probeEndpoint(`${omnirouteUrl.replace(/\/+$/, "")}/v1/models`, omniRouteHeaders()),
    listSignalSourceOutcomes(),
    listPublishedIdeas(),
  ]);

  const bySource = new Map<PollerId, { raw: number; complaints: number; drafted: number; published: number }>();
  for (const { id } of POLLER_LIST) {
    bySource.set(id, { raw: 0, complaints: 0, drafted: 0, published: 0 });
  }

  for (const row of outcomes) {
    const bucket = bySource.get(row.source as PollerId);
    if (!bucket) continue;
    bucket.raw++;
    if (row.classifiedAsComplaint === true) bucket.complaints++;
    if (row.draftedIdeaId !== null) bucket.drafted++;
  }

  for (const idea of published) {
    const seenPlatforms = new Set(idea.evidence.map((e) => e.platform));
    for (const p of Array.from(seenPlatforms)) {
      const bucket = bySource.get(p as PollerId);
      if (bucket) bucket.published++;
    }
  }

  const sourceRoi: SourceRoiEntry[] = POLLER_LIST.map(({ id }) => {
    const b = bySource.get(id)!;
    const complaintYieldPct = b.raw > 0 ? Math.round((b.complaints / b.raw) * 100) : 0;
    let priorityWeight = 1.0;
    if (b.published > 0 || complaintYieldPct >= 25) priorityWeight = 1.6;
    else if (b.raw >= 20 && complaintYieldPct < 8) priorityWeight = 0.5;
    return {
      source: id,
      rawSignals: b.raw,
      complaints: b.complaints,
      draftedSignals: b.drafted,
      publishedDrops: b.published,
      complaintYieldPct,
      priorityWeight,
    };
  }).sort((a, b) => b.publishedDrops - a.publishedDrops || b.complaintYieldPct - a.complaintYieldPct);

  await updateAgentRuntime((prev) => ({
    ...prev,
    ollamaOk,
    omnirouteOk,
    sourceRoi,
  }));

  const prevPulseIso = prevRuntime.agents.guardian.metrics?.lastPulseSentAt;
  const prevPulseMs = typeof prevPulseIso === "string" ? Date.parse(prevPulseIso) : 0;
  const pulseDue =
    !prevPulseMs || Number.isNaN(prevPulseMs) || now - prevPulseMs >= config.pulseIntervalHours * 3_600_000;
  let lastPulseSentAt = typeof prevPulseIso === "string" ? prevPulseIso : "";
  if (pulseDue) {
    const sent = await sendStudioPulseNow();
    if (sent) lastPulseSentAt = new Date(now).toISOString();
  }

  const healedTotal = requeued + expiredOrphans + expiredQueued;
  return {
    summary: `Ollama=${ollamaOk ? "UP" : "DOWN"} · OmniRoute=${omnirouteOk ? "UP" : "DOWN"} · ROI synced (${sourceRoi.length} sources)${healedTotal ? ` · healed ${healedTotal} job(s)` : ""}`,
    metrics: {
      ollamaUp: ollamaOk ? 1 : 0,
      omnirouteUp: omnirouteOk ? 1 : 0,
      healedJobs: healedTotal,
      outcomesScanned: outcomes.length,
      ...(lastPulseSentAt ? { lastPulseSentAt } : {}),
    },
  };
}

const SEO_STALE_DAYS = 180;
const SEO_SYSTEM_SESSION_ID = "system:agent-crew";
const SEO_PING_EVENT_TYPE = "seo_indexnow_ping";

function seoDeterministicId(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export async function runSeoAgent(): Promise<CrewRunOutput> {
  const supabase = getSupabaseServerClient();
  const [published, pingRes] = await Promise.all([
    listPublishedIdeas(),
    supabase
      .from("events")
      .select("metadata")
      .eq("event_type", SEO_PING_EVENT_TYPE)
      .limit(2000),
  ]);

  if (pingRes.error) {
    throw new Error(`runSeoAgent events read failed: ${pingRes.error.message}`);
  }

  const pingedSlugs = new Set<string>();
  for (const row of pingRes.data ?? []) {
    const meta = (row as { metadata?: Record<string, unknown> | null }).metadata;
    if (!meta || typeof meta !== "object") continue;
    if (typeof meta.slug === "string" && meta.slug.trim()) {
      pingedSlugs.add(meta.slug.trim());
    }
    if (Array.isArray(meta.slugs)) {
      for (const s of meta.slugs) {
        if (typeof s === "string" && s.trim()) pingedSlugs.add(s.trim());
      }
    }
  }

  const unpinged = published.filter(
    (idea) => typeof idea.slug === "string" && idea.slug.trim().length > 0 && !pingedSlugs.has(idea.slug.trim()),
  );

  let pingedCount = 0;
  if (unpinged.length > 0) {
    const urlsToSubmit = [
      ...unpinged.map((idea) => absoluteUrl(`/feed/${idea.slug.trim()}`)),
      absoluteUrl("/sitemap.xml"),
      absoluteUrl("/llms.txt"),
    ];
    const indexResult = await submitUrlsToIndexNow(urlsToSubmit);
    if (!indexResult.ok) {
      throw new Error(`IndexNow submission failed: ${indexResult.error ?? `HTTP ${indexResult.status}`}`);
    }

    const nowIso = new Date().toISOString();
    const rows = unpinged.map((idea) => {
      const slug = idea.slug.trim();
      return {
        id: seoDeterministicId(`${SEO_PING_EVENT_TYPE}:${slug}`),
        event_type: SEO_PING_EVENT_TYPE,
        session_id: SEO_SYSTEM_SESSION_ID,
        metadata: {
          slug,
          ideaId: idea.id,
          url: absoluteUrl(`/feed/${slug}`),
          pingedAt: nowIso,
        },
      };
    });

    const { error: upsertErr } = await supabase
      .from("events")
      .upsert(rows, { onConflict: "id" });
    if (upsertErr) {
      throw new Error(`runSeoAgent events write failed: ${upsertErr.message}`);
    }
    pingedCount = unpinged.length;
  }

  const staleCutoffMs = Date.now() - SEO_STALE_DAYS * 86_400_000;
  let missingTitle = 0;
  let missingSummary = 0;
  let invalidSlug = 0;
  let staleMetadata = 0;

  for (const idea of published) {
    if (!idea.title || idea.title.trim().length < 5) missingTitle++;
    if (!idea.problem?.summary || idea.problem.summary.trim().length < 20) missingSummary++;
    if (!idea.slug || !/^[a-z0-9-]+$/.test(idea.slug.trim())) invalidSlug++;
    const stamp = idea.updatedAt ?? idea.publishedAt;
    const stampMs = stamp ? Date.parse(stamp) : Number.NaN;
    if (Number.isNaN(stampMs) || stampMs < staleCutoffMs) staleMetadata++;
  }

  const auditGaps = missingTitle + missingSummary + invalidSlug + staleMetadata;
  const gapParts: string[] = [];
  if (missingTitle) gapParts.push(`title:${missingTitle}`);
  if (missingSummary) gapParts.push(`summary:${missingSummary}`);
  if (invalidSlug) gapParts.push(`slug:${invalidSlug}`);
  if (staleMetadata) gapParts.push(`stale:${staleMetadata}`);

  const pingLabel =
    pingedCount > 0
      ? `IndexNow pinged ${pingedCount} drop(s) + sitemap/llms.txt`
      : `IndexNow up to date (${published.length}/${published.length} drops)`;
  const auditLabel =
    auditGaps > 0
      ? `SEO audit: ${auditGaps} gap(s) (${gapParts.join(", ")})`
      : "SEO audit: 0 gaps";

  return {
    summary: `${pingLabel} · ${auditLabel}`,
    metrics: {
      publishedCount: published.length,
      pingedCount,
      alreadyPingedCount: Math.max(0, published.length - unpinged.length),
      auditGaps,
      missingTitle,
      missingSummary,
      invalidSlug,
      staleMetadata,
    },
  };
}

export async function executeCrewAgent(agentId: AgentId): Promise<CrewRunOutput> {
  switch (agentId) {
    case "scout":
      return runScout();
    case "triage":
      return runTriage();
    case "arbiter":
      return runArbiter();
    case "architect":
      return runArchitect();
    case "distributor":
      return runDistributor();
    case "guardian":
      return runGuardian();
    case "seo":
      return runSeoAgent();
  }
}
