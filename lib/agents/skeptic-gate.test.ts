import { afterEach, describe, expect, it, vi } from "vitest";
import type { SignalCluster } from "@/lib/ingest/clustering";
import type { RawSignal } from "@/lib/ingest/types";
import {
  computeBuildabilityScore,
  evaluateClusterDeterministically,
  evaluateClusterWithSkeptic,
} from "./skeptic-gate";

function sig(overrides: Partial<RawSignal> & { id: string }): RawSignal {
  return {
    source: "appstore",
    url: `https://example.com/${overrides.id}`,
    title: "Default detailed complaint title",
    text: "Default detailed complaint text describing a specific workflow issue.",
    author: "user",
    engagementMetric: 1,
    postedAt: "2026-10-01T00:00:00Z",
    fetchedAt: "2026-10-01T00:00:00Z",
    clusterKey: null,
    draftedIdeaId: null,
    embedding: null,
    classifiedAsComplaint: true,
    problemStatement: "Users struggle to reconcile recurring Stripe payouts with QuickBooks invoices automatically.",
    domain: "fintech",
    classificationConfidence: 0.9,
    ...overrides,
  };
}

function makeCluster(signals: RawSignal[], crossPlatform = false): SignalCluster {
  return {
    key: signals[0]?.id ?? "k",
    signals,
    passesBar: true,
    platformCount: crossPlatform ? 2 : 1,
    crossPlatform,
  };
}

describe("skeptic-gate", () => {
  const origOllama = process.env.OLLAMA_URL;

  afterEach(() => {
    vi.restoreAllMocks();
    if (origOllama === undefined) delete process.env.OLLAMA_URL;
    else process.env.OLLAMA_URL = origOllama;
  });

  it("rejects CVE / security release note clusters deterministically", () => {
    const cluster = makeCluster(
      [
        sig({
          id: "1",
          source: "discourse",
          title: "Elasticsearch 8.19.23 Security Update (ESA-2026-198)",
          problemStatement: "Security update advisory ESA-2026-198 released for Elasticsearch.",
        }),
        sig({
          id: "2",
          source: "discourse",
          title: "Elasticsearch 9.4.8 Security Update (ESA-2026-199)",
          problemStatement: "Security advisory CVE-2026-1234 patch release.",
        }),
        sig({
          id: "3",
          source: "mastodon",
          title: "Cache TTL incident postmortem",
          problemStatement: "High API token burn under concurrent traffic.",
        }),
      ],
      true,
    );

    const det = evaluateClusterDeterministically(cluster);
    expect(det.reject).toBe(true);
    expect(det.reason).toMatch(/CVE|release notes/i);
  });

  it("rejects generic multi-app App Store rants deterministically", () => {
    const cluster = makeCluster([
      sig({ id: "1", title: "Airtable: Good", problemStatement: "App is good" }),
      sig({ id: "2", title: "Asana: Nightmare", problemStatement: "App is a nightmare" }),
      sig({ id: "3", title: "Slack: Hate this app", problemStatement: "Hate this app" }),
    ]);

    const det = evaluateClusterDeterministically(cluster);
    expect(det.reject).toBe(true);
    expect(det.reason).toMatch(/vague|generic/i);
  });

  it("approves coherent multi-platform workflow complaints via Ollama verdict", async () => {
    process.env.OLLAMA_URL = "http://localhost:11434";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          response: JSON.stringify({
            approved: true,
            purity_score: 88,
            shared_problem: "Automated Stripe payout to QuickBooks invoice reconciliation",
            reason: "Clear recurring B2B accounting pain point.",
          }),
        }),
        { status: 200 },
      ),
    );

    const cluster = makeCluster(
      [
        sig({ id: "1", source: "hackernews" }),
        sig({ id: "2", source: "github" }),
        sig({ id: "3", source: "appstore" }),
      ],
      true,
    );

    const verdict = await evaluateClusterWithSkeptic(cluster);
    expect(verdict.approved).toBe(true);
    expect(verdict.purityScore).toBe(88);
    expect(verdict.sharedProblem).toContain("Stripe");
  });

  it("falls back cleanly to heuristic scoring when Ollama fails", async () => {
    process.env.OLLAMA_URL = "http://localhost:11434";
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("connect ECONNREFUSED"));

    const cluster = makeCluster(
      [
        sig({ id: "1", source: "hackernews" }),
        sig({ id: "2", source: "github" }),
        sig({ id: "3", source: "stackexchange" }),
      ],
      true,
    );

    const verdict = await evaluateClusterWithSkeptic(cluster);
    expect(verdict.approved).toBe(true);
    expect(verdict.purityScore).toBeGreaterThanOrEqual(60);
    expect(verdict.reason).toMatch(/Heuristic fallback/i);
  });

  it("clamps computeBuildabilityScore to 1..100", () => {
    expect(
      computeBuildabilityScore({
        purityScore: 100,
        signalCount: 10,
        crossPlatform: true,
        verdict: "no_direct_competitor",
      }),
    ).toBeLessThanOrEqual(100);
    expect(
      computeBuildabilityScore({
        purityScore: 0,
        signalCount: 0,
        crossPlatform: false,
        verdict: "close_competitor_exists",
      }),
    ).toBeGreaterThanOrEqual(1);
  });
});
