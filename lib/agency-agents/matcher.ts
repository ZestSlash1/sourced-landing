import type { IdeaDrop } from "@/types/idea-drop";
import { AGENCY_PERSONA_MAP } from "./catalog";
import type { AgencyPersona, MatchedSpecialist } from "./types";

const AI_KEYWORD_RE = /\b(ai|llm|gpt|claude|gemini|rag|embedding|vector|prompt|agent|copilot|model)\b/i;
const RAG_KEYWORD_RE = /\b(rag|vector|embedding|knowledge base|semantic search|retrieval)\b/i;
const SECURITY_KEYWORD_RE = /\b(auth|oauth|rbac|sso|compliance|audit|security|secret|token|webhook)\b/i;

function getPersona(id: string): AgencyPersona {
  const persona = AGENCY_PERSONA_MAP.get(id);
  if (!persona) {
    throw new Error(`Unknown agency persona id: ${id}`);
  }
  return persona;
}

/**
 * Deterministically selects a 4–5 specialist squad tailored to an IdeaDrop's
 * stack, APIs, data model, and problem domain. Always includes Reality Checker
 * (prevents scope creep) and Growth Hacker (post-MVP launch).
 */
export function matchSquadForIdea(idea: IdeaDrop): MatchedSpecialist[] {
  const selected = new Map<string, MatchedSpecialist>();
  const add = (id: string, matchReason: string) => {
    if (selected.has(id) || selected.size >= 5) return;
    selected.set(id, { persona: getPersona(id), matchReason });
  };

  const corpus = [
    idea.title,
    idea.category,
    idea.tags.join(" "),
    idea.problem.summary,
    idea.problem.whoFeelsIt,
    idea.buildBrief.mvpScope.join(" "),
  ].join(" ");

  const hasPayments = idea.launchStack.some((s) => s.layer === "payments");
  const hasMultipleApis = idea.matchedApis.length >= 2;
  const hasRichDataModel = idea.buildBrief.dataModel.length >= 3;
  const isAiProduct = AI_KEYWORD_RE.test(corpus);
  const isRagProduct = RAG_KEYWORD_RE.test(corpus);
  const isSecurityHeavy = SECURITY_KEYWORD_RE.test(corpus);

  // Reserve slots for the two mandatory anchors at the end, pick up to 3 domain specialists first.
  const pickDomainSpecialists = () => {
    const domainPool: { id: string; reason: string }[] = [];

    if (isRagProduct) {
      domainPool.push({
        id: "rag-pipeline-engineer",
        reason: "Retrieval/vector workflows require grounded citations and clean chunking.",
      });
    } else if (isAiProduct) {
      domainPool.push({
        id: "ai-engineer",
        reason: "AI/LLM core loop needs structured output validation and deterministic fallbacks.",
      });
    }

    if (hasPayments) {
      domainPool.push({
        id: "payments-billing-engineer",
        reason: "Launch stack includes payments — handles webhook verification and idempotency.",
      });
    }

    if (hasMultipleApis) {
      domainPool.push({
        id: "api-tester",
        reason: `Integrates ${idea.matchedApis.length} external APIs — enforces retry, timeout, and contract safety.`,
      });
    }

    if (hasRichDataModel) {
      domainPool.push({
        id: "database-optimizer",
        reason: `Data model has ${idea.buildBrief.dataModel.length} entities — keeps queries and indexes lean.`,
      });
    } else if (isSecurityHeavy) {
      domainPool.push({
        id: "security-appsec-engineer",
        reason: "Handles auth, tokens, or webhooks requiring strict boundary validation.",
      });
    }

    // Core build specialists fill remaining domain slots up to 3.
    if (idea.difficulty.soloWeekendProject && idea.difficulty.estimatedHours <= 12) {
      domainPool.push({
        id: "rapid-prototyper",
        reason: `Scoped as a ${idea.difficulty.estimatedHours}h weekend build — keeps the vertical slice shippable.`,
      });
    }

    domainPool.push({
      id: "backend-architect",
      reason: `Owns the ${idea.buildBrief.dataModel.length || 1}-entity API layer and core loop persistence.`,
    });

    if (idea.difficulty.skillFloor === "beginner") {
      domainPool.push({
        id: "ux-architect",
        reason: "Ensures a friction-free first-run experience for the target user.",
      });
    } else {
      domainPool.push({
        id: "frontend-developer",
        reason: `Ships the ${idea.buildBrief.mvpScope.length || "core"} MVP workflows cleanly.`,
      });
    }

    for (const candidate of domainPool) {
      if (selected.size >= 3) break;
      add(candidate.id, candidate.reason);
    }
  };

  pickDomainSpecialists();

  // Mandatory anchor 1: Reality Checker
  add(
    "reality-checker",
    `Guards MVP scope against ${idea.buildBrief.explicitlyCut.length} explicitly cut features and verifies readiness.`,
  );

  // Mandatory anchor 2: Growth Hacker
  const platformCount = new Set(idea.evidence.map((e) => e.platform)).size;
  add(
    "growth-hacker",
    `Turns ${idea.evidence.length} observed complaints across ${platformCount || 1} platform(s) into launch distribution.`,
  );

  return Array.from(selected.values());
}
