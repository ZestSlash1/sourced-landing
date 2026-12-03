import { afterEach, describe, expect, it } from "vitest";
import { clusterSignals } from "./clustering";
import { loadNativeClustering } from "./native-clustering";
import { computeTieredPairs } from "./tiered-clustering";
import type { RawSignal } from "./types";

function makeDeterministicSignals(count: number, dims = 768): RawSignal[] {
  const out: RawSignal[] = [];
  for (let i = 0; i < count; i++) {
    let embedding: number[] | null = null;
    if (i % 17 !== 0) {
      // Cluster groups of ~5 signals together plus noise, plus one zero vector
      const group = Math.floor(i / 5);
      embedding = new Array<number>(dims);
      for (let d = 0; d < dims; d++) {
        embedding[d] = i === 7 ? 0 : Math.sin((group + 1) * 0.37 + d * 0.05) + 0.05 * Math.cos(i * 1.1 + d);
      }
    }
    out.push({
      id: `sig-${i}`,
      source: i % 3 === 0 ? "hackernews" : i % 3 === 1 ? "github" : "appstore",
      url: `https://example.com/${i}`,
      title: `Title ${i}`,
      text: `Text ${i}`,
      author: `author-${i}`,
      engagementMetric: i,
      postedAt: "2026-10-01T00:00:00Z",
      fetchedAt: "2026-10-01T00:00:00Z",
      clusterKey: null,
      draftedIdeaId: null,
      embedding,
      classifiedAsComplaint: true,
      problemStatement: `Problem ${i}`,
      domain: "devtools",
      classificationConfidence: 0.9,
    });
  }
  return out;
}

describe("native Rust clustering parity", () => {
  const origDisable = process.env.FAST_ANYTHING_DISABLE;

  afterEach(() => {
    if (origDisable === undefined) delete process.env.FAST_ANYTHING_DISABLE;
    else process.env.FAST_ANYTHING_DISABLE = origDisable;
  });

  it("loads the native addon when enabled on supported platforms", () => {
    delete process.env.FAST_ANYTHING_DISABLE;
    const addon = loadNativeClustering();
    if (process.platform === "win32" && process.arch === "x64") {
      expect(addon).not.toBeNull();
    }
  });

  it("matches JS clusterSignals output exactly across 120 signals (with missing & zero embeddings)", () => {
    const signals = makeDeterministicSignals(120, 768);

    delete process.env.FAST_ANYTHING_DISABLE;
    const nativeRes = clusterSignals(signals, { strategy: "embedding", threshold: 0.74 });

    process.env.FAST_ANYTHING_DISABLE = "1";
    expect(loadNativeClustering()).toBeNull();
    const jsRes = clusterSignals(signals, { strategy: "embedding", threshold: 0.74 });

    expect(nativeRes.stats).toEqual(jsRes.stats);
    expect(nativeRes.clusters.map((c) => c.signals.map((s) => s.id))).toEqual(
      jsRes.clusters.map((c) => c.signals.map((s) => s.id)),
    );
  });

  it("matches JS computeTieredPairs output within floating-point epsilon", () => {
    const signals = makeDeterministicSignals(80, 768);

    delete process.env.FAST_ANYTHING_DISABLE;
    const nativeRes = computeTieredPairs(signals, 0.82, 0.55);

    process.env.FAST_ANYTHING_DISABLE = "1";
    const jsRes = computeTieredPairs(signals, 0.82, 0.55);

    expect(nativeRes.pairsCompared).toBe(jsRes.pairsCompared);
    expect(nativeRes.autoPairs).toEqual(jsRes.autoPairs);
    expect(nativeRes.candidatePairs.length).toBe(jsRes.candidatePairs.length);
    for (let i = 0; i < nativeRes.candidatePairs.length; i++) {
      expect(nativeRes.candidatePairs[i].signalAId).toBe(jsRes.candidatePairs[i].signalAId);
      expect(nativeRes.candidatePairs[i].signalBId).toBe(jsRes.candidatePairs[i].signalBId);
      expect(nativeRes.candidatePairs[i].score).toBeCloseTo(jsRes.candidatePairs[i].score, 12);
    }
  });
});
