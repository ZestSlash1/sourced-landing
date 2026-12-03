import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { CandidatePair } from "./group-candidates";
import type { RawSignal } from "./types";

interface NativeTieredPairs {
  autoPairs: number[];
  candidateA: number[];
  candidateB: number[];
  candidateScores: number[];
}

interface NativeClusteringAddon {
  findClusterRoots(flat: Float64Array, n: number, dims: number, threshold: number): number[];
  findSimilarPairs(flat: Float64Array, n: number, dims: number, threshold: number): number[];
  findTieredPairs(
    flat: Float64Array,
    n: number,
    dims: number,
    autoThreshold: number,
    candidateFloor: number,
  ): NativeTieredPairs;
}

let cachedAddon: NativeClusteringAddon | null | undefined;

function getAddonFilename(): string {
  if (process.platform === "win32") return `index.win32-${process.arch}-msvc.node`;
  return `index.${process.platform}-${process.arch}.node`;
}

/**
 * Loads the optional Rust N-API clustering addon when available on disk and not
 * disabled via `FAST_ANYTHING_DISABLE=1`. Returns `null` on unsupported
 * platforms (e.g. Vercel Linux without a prebuilt binary) so callers fall back
 * cleanly to pure TypeScript.
 */
export function loadNativeClustering(): NativeClusteringAddon | null {
  if (process.env.FAST_ANYTHING_DISABLE === "1") return null;
  if (cachedAddon !== undefined) return cachedAddon;

  try {
    const dir = path.join(process.cwd(), "native", "clustering-rs");
    const candidates = [path.join(dir, getAddonFilename()), path.join(dir, "index.node")];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      cachedAddon = null;
      return null;
    }

    const req = createRequire(import.meta.url);
    cachedAddon = req(found) as NativeClusteringAddon;
    return cachedAddon;
  } catch {
    cachedAddon = null;
    return null;
  }
}

/**
 * Packs `signals` embeddings into a contiguous `Float64Array` of `n * dims`.
 * Returns `null` if there are fewer than 2 embedded signals or if signals have
 * mixed embedding dimensions (in which case callers fall back to JS).
 */
function packEmbeddings(signals: RawSignal[]): { flat: Float64Array; dims: number } | null {
  let dims = 0;
  let embeddedCount = 0;

  for (const s of signals) {
    if (!s.embedding || s.embedding.length === 0) continue;
    if (dims === 0) dims = s.embedding.length;
    else if (s.embedding.length !== dims) return null;
    embeddedCount++;
  }

  if (embeddedCount < 2 || dims === 0) return null;

  const flat = new Float64Array(signals.length * dims);
  for (let i = 0; i < signals.length; i++) {
    const emb = signals[i].embedding;
    if (!emb || emb.length !== dims) continue;
    flat.set(emb, i * dims);
  }
  return { flat, dims };
}

export function findClusterRootsNative(signals: RawSignal[], threshold: number): number[] | null {
  const addon = loadNativeClustering();
  if (!addon) return null;

  const packed = packEmbeddings(signals);
  if (!packed) return null;

  return addon.findClusterRoots(packed.flat, signals.length, packed.dims, threshold);
}

export function findSimilarPairsNative(signals: RawSignal[], threshold: number): [number, number][] | null {
  const addon = loadNativeClustering();
  if (!addon) return null;

  const packed = packEmbeddings(signals);
  if (!packed) return null;

  const raw = addon.findSimilarPairs(packed.flat, signals.length, packed.dims, threshold);
  const pairs: [number, number][] = [];
  for (let i = 0; i < raw.length; i += 2) {
    pairs.push([raw[i], raw[i + 1]]);
  }
  return pairs;
}

export function findTieredPairsNative(
  signals: RawSignal[],
  autoThreshold: number,
  candidateFloor: number,
): { autoPairs: [number, number][]; candidatePairs: CandidatePair[] } | null {
  const addon = loadNativeClustering();
  if (!addon) return null;

  const packed = packEmbeddings(signals);
  if (!packed) return null;

  const res = addon.findTieredPairs(packed.flat, signals.length, packed.dims, autoThreshold, candidateFloor);
  const autoPairs: [number, number][] = [];
  for (let i = 0; i < res.autoPairs.length; i += 2) {
    autoPairs.push([res.autoPairs[i], res.autoPairs[i + 1]]);
  }

  const candidatePairs: CandidatePair[] = [];
  for (let i = 0; i < res.candidateA.length; i++) {
    candidatePairs.push({
      signalAId: signals[res.candidateA[i]].id,
      signalBId: signals[res.candidateB[i]].id,
      score: res.candidateScores[i],
    });
  }

  return { autoPairs, candidatePairs };
}
