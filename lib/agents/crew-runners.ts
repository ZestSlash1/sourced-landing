import "server-only";
import { randomUUID } from "node:crypto";
import { listAllIdeas, listPublishedIdeas, upsertIdeaDrop } from "@/lib/idea-drops/repository";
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
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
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

async function runDistributor(): Promise<CrewRunOutput> {
  const [config, published, existingPacks] = await Promise.all([
    getAgentConfig(),
    listPublishedIdeas(),
    getDistributionPacks(),
  ]);
  const existingIds = new Set(existingPacks.map((p) => p.ideaId));
  const missing = published.filter((idea) => !existingIds.has(idea.id)).slice(0, 3);

  let generated = 0;
  for (const idea of missing) {
    const pack = await generateDistributionPack(idea);
    await upsertDistributionPack(pack);
    await reportNewLaunchPack(pack, config.quietAlerts);
    generated++;
  }

  return {
    summary:
      generated > 0
        ? `Generated ${generated} launch pack(s) in vault (${existingPacks.length + generated} total)`
        : `Launch vault up to date (${existingPacks.length} packs)`,
    metrics: { generated, totalPacks: existingPacks.length + generated },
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
  }
}
