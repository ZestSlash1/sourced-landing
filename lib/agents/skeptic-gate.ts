import type { SignalCluster } from "@/lib/ingest/clustering";
import { sanitizeForPrompt } from "@/lib/ingest/sanitize-for-prompt";

export interface DeterministicGateResult {
  reject: boolean;
  reason?: string;
  heuristicScore: number;
}

export interface SkepticVerdict {
  approved: boolean;
  purityScore: number;
  sharedProblem: string;
  reason: string;
}

const RELEASE_CVE_RE = /\b(cve-\d{4}-\d+|esa-\d{4}-\d+|security update|security advisory|release notes|changelog)\b/i;
const GENERIC_RANT_RE =
  /^[^:]{1,30}:\s*(good|poor|nightmare|hate this app|clown shoes|this app is horrible|barely functional|app freezing|incredibly buggy|was #1, now crashes)\s*$/i;
const WORKFLOW_NOUN_RE =
  /\b(invoice|invoicing|webhook|export|sync|import|oauth|billing|payroll|analytics|deployment|migration|schema|notification|calendar|booking|search|filter|pdf|csv|audit|backup)\b/i;

export function evaluateClusterDeterministically(cluster: SignalCluster): DeterministicGateResult {
  const signals = cluster.signals;
  if (signals.length === 0) {
    return { reject: true, reason: "Empty cluster", heuristicScore: 0 };
  }

  let releaseMatches = 0;
  let vagueCount = 0;
  let genericRantCount = 0;
  const distinctPrefixes = new Set<string>();
  let hasWorkflowNoun = false;
  let statementLenSum = 0;

  for (const s of signals) {
    const title = (s.title ?? "").trim();
    const statement = (s.problemStatement ?? "").trim();
    const combined = `${title} ${statement}`;
    if (RELEASE_CVE_RE.test(combined)) releaseMatches++;

    const primaryText = (statement || title || s.text).trim();
    statementLenSum += statement.length;
    if (primaryText.length < 32) vagueCount++;

    if (GENERIC_RANT_RE.test(title)) {
      genericRantCount++;
      const prefix = title.split(":")[0]?.trim().toLowerCase();
      if (prefix) distinctPrefixes.add(prefix);
    }

    if (WORKFLOW_NOUN_RE.test(`${title} ${statement} ${s.text.slice(0, 200)}`)) {
      hasWorkflowNoun = true;
    }
  }

  if (releaseMatches / signals.length >= 0.5) {
    return {
      reject: true,
      reason: "Rejected: release notes / CVE security advisory cluster",
      heuristicScore: 15,
    };
  }

  const mostlyVague = vagueCount / signals.length >= 0.6;
  const mixedGenericRants = genericRantCount / signals.length >= 0.6 && distinctPrefixes.size >= 2 && !hasWorkflowNoun;
  if (mostlyVague || mixedGenericRants) {
    return {
      reject: true,
      reason: "Rejected: vague or generic multi-app rants without a specific workflow pain",
      heuristicScore: 15,
    };
  }

  const avgStatementLen = statementLenSum / signals.length;
  let score = 62;
  if (cluster.crossPlatform) score += 12;
  score += Math.min(16, Math.max(0, signals.length - 3) * 4);
  if (avgStatementLen >= 45) score += 10;

  return {
    reject: false,
    heuristicScore: Math.max(0, Math.min(95, score)),
  };
}

interface RawSkepticResponse {
  approved?: unknown;
  purity_score?: unknown;
  shared_problem?: unknown;
  reason?: unknown;
}

function parseSkepticJson(text: string): RawSkepticResponse {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("Skeptic response lacked JSON object");
  }
  return JSON.parse(candidate.slice(start, end + 1)) as RawSkepticResponse;
}

export async function evaluateClusterWithSkeptic(cluster: SignalCluster): Promise<SkepticVerdict> {
  const det = evaluateClusterDeterministically(cluster);
  if (det.reject) {
    return {
      approved: false,
      purityScore: 15,
      sharedProblem: "",
      reason: det.reason ?? "Rejected by deterministic quality gate",
    };
  }

  const fallbackProblem =
    cluster.signals[0]?.problemStatement ?? cluster.signals[0]?.title ?? "Clustered user complaint";

  const ollamaUrl = process.env.OLLAMA_URL;
  if (!ollamaUrl) {
    return {
      approved: det.heuristicScore >= 60,
      purityScore: det.heuristicScore,
      sharedProblem: fallbackProblem,
      reason: "Heuristic approval (OLLAMA_URL not configured)",
    };
  }

  const lines = cluster.signals
    .slice(0, 8)
    .map((s, idx) => {
      const rawSnippet = (s.problemStatement ?? s.title ?? s.text).slice(0, 220);
      const snippet = sanitizeForPrompt(rawSnippet);
      return `${idx + 1}. [${s.source}] ${snippet}`;
    })
    .join("\n");

  const prompt = `You are a Reality Checker & Feedback Synthesizer for a micro-SaaS idea marketplace.
Default verdict is REJECT (approved=false) unless the signals prove ONE specific, recurring, buildable software workflow pain with a clear paid wedge.

Automatic-Fail Triggers (MUST set approved=false and purity_score <= 40):
1. Generic multi-app rants ("app crashes/slow/horrible") with no concrete workflow bottleneck.
2. Release notes, changelogs, CVE/security advisories, or routine maintenance notices.
3. Unrelated complaints stitched together without a single shared software job-to-be-done.
4. Non-software complaints (hardware defects, customer support tone, pricing rants without a buildable tool).

Signals:
${lines}

Return ONLY valid JSON:
{
  "approved": boolean,
  "purity_score": number (0-100; >= 55 only if all automatic-fail triggers are clear),
  "shared_problem": string (one crisp sentence naming the exact workflow bottleneck),
  "reason": string (cite specific signal evidence or automatic-fail trigger)
}`;

  const model = process.env.OLLAMA_ARBITER_MODEL ?? process.env.OLLAMA_CLASSIFIER_MODEL ?? "gemma3:4b";
  try {
    const res = await fetch(`${ollamaUrl.replace(/\/+$/, "")}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt,
        format: "json",
        stream: false,
        options: { temperature: 0, num_predict: 300 },
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { response?: string };
    const parsed = parseSkepticJson(body.response ?? "");

    const purityRaw = typeof parsed.purity_score === "number" ? parsed.purity_score : det.heuristicScore;
    const purityScore = Math.max(0, Math.min(100, Math.round(purityRaw)));
    const approved = parsed.approved === true && purityScore >= 55;
    const sharedProblem =
      typeof parsed.shared_problem === "string" && parsed.shared_problem.trim()
        ? parsed.shared_problem.trim()
        : fallbackProblem;
    const reason =
      typeof parsed.reason === "string" && parsed.reason.trim()
        ? parsed.reason.trim()
        : approved
          ? "Approved by Skeptic gate"
          : "Rejected by Skeptic gate (purity below 55)";

    return { approved, purityScore, sharedProblem, reason };
  } catch {
    return {
      approved: det.heuristicScore >= 60,
      purityScore: det.heuristicScore,
      sharedProblem: fallbackProblem,
      reason: "Heuristic fallback (LLM unavailable)",
    };
  }
}

export function computeBuildabilityScore(params: {
  purityScore: number;
  signalCount: number;
  crossPlatform: boolean;
  verdict?: "no_direct_competitor" | "partial_overlap" | "close_competitor_exists" | null;
}): number {
  const purityPart = params.purityScore * 0.55;
  const volumePart = Math.min(20, params.signalCount * 4);
  const platformPart = params.crossPlatform ? 12 : 4;
  const compPart =
    params.verdict === "no_direct_competitor" ? 13 : params.verdict === "partial_overlap" ? 7 : 2;
  const total = Math.round(purityPart + volumePart + platformPart + compPart);
  return Math.max(1, Math.min(100, total));
}
