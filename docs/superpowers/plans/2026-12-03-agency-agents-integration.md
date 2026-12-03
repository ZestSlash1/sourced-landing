# Agency-Agents 3-Layer Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrate `msitarzewski/agency-agents` across Sourced's subscriber drop exports (`/feed/[slug]`), autonomous 6-agent backend crew (`lib/agents/*`, `lib/ingest/draft-model.ts`), and workspace dev roster (`.agents/skills/agency-*`, `.claude/agents/`).

**Architecture:** Zero-DB deterministic persona catalog and drop matcher/compiler in `lib/agency-agents/`, server-gated RSC prop passing in `app/feed/[slug]/page.tsx` (never leaking full brief data to locked teasers), prompt/rubric upgrades in `skeptic-gate.ts`, `draft-model.ts`, and `distribution-generator.ts`, and 12 Sourced-tuned local skills.

**Tech Stack:** TypeScript, Next.js 14 App Router, Vitest, Node.js, Markdown/YAML frontmatter.

**Spec:** `docs/superpowers/specs/2026-12-03-agency-agents-integration-design.md`

## Global Constraints
- Never touch Mettel-owned Supabase tables or alter clustering thresholds (`0.74` / `0.82`).
- Never leak `buildBrief`, `matchedApis`, `launchStack`, or `agentPrompts` into RSC props when `access.kind !== "full"`.
- Maintain MIT attribution for adapted `msitarzewski/agency-agents` personas.
- Run `npm run typecheck` and `npm test` before completion.

---

### Task 1: Curated Persona Catalog & Drop Matcher (`lib/agency-agents/`)

**Files:**
- Create: `lib/agency-agents/types.ts`
- Create: `lib/agency-agents/catalog.ts`
- Create: `lib/agency-agents/matcher.ts`
- Test: `lib/agency-agents/__tests__/matcher.test.ts`

- [ ] Write failing unit tests in `lib/agency-agents/__tests__/matcher.test.ts` verifying 4–5 agent selection, guaranteed `reality-checker` + `growth-hacker`, and domain triggers (payments, AI, multi-API).
- [ ] Run `npx vitest run lib/agency-agents/__tests__/matcher.test.ts` and confirm failure.
- [ ] Implement `types.ts`, `catalog.ts` (16 MIT-attributed personas), and `matcher.ts`.
- [ ] Re-run Vitest and confirm pass.

---

### Task 2: Squad Bundle Compiler (`lib/agency-agents/compiler.ts`)

**Files:**
- Create: `lib/agency-agents/compiler.ts`
- Test: `lib/agency-agents/__tests__/compiler.test.ts`

- [ ] Write failing unit tests in `lib/agency-agents/__tests__/compiler.test.ts` verifying `claude` (`.claude/agents/*.md` + `CLAUDE.md` addendum) and `antigravity` (`.agents/skills/sourced-*/SKILL.md`) outputs, `explicitlyCut` injection, and `install-squad.sh` / `install-squad.ps1` generation.
- [ ] Run `npx vitest run lib/agency-agents/__tests__/compiler.test.ts` and confirm failure.
- [ ] Implement `compiler.ts`.
- [ ] Re-run Vitest and confirm pass.

---

### Task 3: `/feed/[slug]` Specialist Agent Squad Panel

**Files:**
- Create: `app/feed/[slug]/squad-panel.tsx`
- Modify: `app/feed/[slug]/page.tsx`

- [ ] Build `SquadPanel` (`"use client"`) showing the 4–5 matched specialist cards on all drops, lock CTA when `unlocked === false`, and format toggle (`Claude Code` / `Antigravity`) + file preview/copy + `install-squad.sh` / `install-squad.ps1` downloads when `unlocked === true`.
- [ ] Wire `matchSquadForIdea(idea)` on the server in `app/feed/[slug]/page.tsx` (passing only `squad` metadata when locked, and `bundle` only when `access.kind === "full"`).
- [ ] Run `npm run typecheck`.

---

### Task 4: Autonomous Backend Crew Rubric Upgrades (`lib/agents/*` & `lib/ingest/draft-model.ts`)

**Files:**
- Modify: `lib/agents/skeptic-gate.ts`
- Modify: `lib/ingest/draft-model.ts`
- Modify: `lib/agents/distribution-generator.ts`
- Modify: `lib/agents/skeptic-gate.test.ts`
- Modify: `lib/agents/distribution-generator.test.ts`

- [ ] Add/update tests verifying Reality Checker rubric & fallback in `skeptic-gate.test.ts` and Twitter Engager/Content Creator bounds in `distribution-generator.test.ts`.
- [ ] Upgrade prompts in `skeptic-gate.ts`, `draft-model.ts`, and `distribution-generator.ts` while preserving all deterministic fallbacks and URL/API anti-hallucination guards.
- [ ] Run `npx vitest run lib/agents/skeptic-gate.test.ts lib/agents/distribution-generator.test.ts`.

---

### Task 5: Curated 12-Agent Workspace Dev Roster (`.agents/skills/agency-*` & `.claude/agents/`)

**Files:**
- Create: `.agents/skills/agency-<slug>/SKILL.md` (12 skills)
- Create: `.claude/agents/<slug>.md` (12 mirrored Claude Code agents)

- [ ] Generate all 12 Sourced-tuned skills and `.claude/agents/` mirrors with MIT attribution and Sourced's `AGENTS.md` guardrails.

---

### Task 6: Full Verification & Handoff

- [ ] Run `npm run typecheck` and `npm test` (full suite).
- [ ] Update `HANDOFF.md` with the completed 3-layer integration and verification results.
