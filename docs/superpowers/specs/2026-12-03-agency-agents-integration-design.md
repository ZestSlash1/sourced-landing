# Agency-Agents 3-Layer Integration Design

**Date:** 2026-12-03
**Status:** Approved for planning
**Source:** [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) (MIT License)

---

## Overview

Integrate `msitarzewski/agency-agents` into Sourced (`sourced-nextjs`) across three complementary layers without modifying any Supabase/Mettel tables or clustering thresholds (`0.74` normal / `0.82` tiered):

1. **Layer 1 — Subscriber Product Feature (`/feed/[slug]` + `lib/agency-agents/`)**: A deterministic, drop-matched **Specialist Agent Squad** previewed on all drops and downloadable by unlocked/Builder+ subscribers in both **Claude Code (`.claude/agents/`)** and **Antigravity (`.agents/skills/`)** formats.
2. **Layer 2 — Autonomous Backend Crew (`lib/agents/*` & `lib/ingest/draft-model.ts`)**: Prompt and rubric upgrades for `Arbiter` (Reality Checker), `Architect` (Software Architect + Sprint Prioritizer), and `Distributor` (Twitter Engager + Content Creator).
3. **Layer 3 — Workspace Dev Roster (`.agents/skills/agency-*` & `.claude/agents/`)**: A curated 12-agent Sourced-tuned development roster pre-wired with Sourced's codebase conventions and guardrails.

---

## Layer 1: Subscriber Product — Specialist Agent Squad

### Architecture & Data Flow (Zero-DB)

- **`lib/agency-agents/catalog.ts`**
  - Typed, MIT-attributed registry of 16 curated `agency-agents` personas across four tracks:
    - **Build**: `backend-architect`, `frontend-developer`, `ux-architect`, `rapid-prototyper`
    - **Quality & Security**: `reality-checker`, `evidence-collector`, `api-tester`, `security-appsec-engineer`
    - **AI & Data**: `ai-engineer`, `rag-pipeline-engineer`, `database-optimizer`, `payments-billing-engineer`
    - **Launch**: `growth-hacker`, `content-creator`, `seo-specialist`, `feedback-synthesizer`
  - Each entry defines `id`, `name`, `track`, `tagline`, `mission`, `rules`, `deliverables`, and `matchSignals`.

- **`lib/agency-agents/matcher.ts`**
  - `matchSquadForIdea(idea: IdeaDrop): MatchedSpecialist[]`
  - Deterministically selects 4–5 specialists based on `idea.category`, `idea.topicTags`, `idea.launchStack` (e.g., `payments` layer selects `payments-billing-engineer`), `idea.matchedApis` (2+ APIs selects `api-tester`), `idea.buildBrief.dataModel` (3+ entities selects `database-optimizer`), and AI/LLM keywords (selects `ai-engineer` / `rag-pipeline-engineer`).
  - Always includes `reality-checker` (guards MVP scope) and `growth-hacker` (post-launch distribution), falling back to a 4-agent default MVP squad (`backend-architect`, `frontend-developer`, `reality-checker`, `growth-hacker`) when metadata is sparse.
  - Each matched specialist carries a human-readable `matchReason` explaining *why* it was picked for this specific drop.

- **`lib/agency-agents/compiler.ts`**
  - `compileSquadBundle(idea: IdeaDrop, squad: MatchedSpecialist[], format: "claude" | "antigravity"): CompiledSquadBundle`
  - Injects the drop's `title`, `slug`, `problem.summary`, `problem.whoFeelsIt`, `buildBrief.coreLoop`, `buildBrief.mvpScope`, `buildBrief.explicitlyCut` (as hard prohibitions), `buildBrief.dataModel`, `matchedApis`, and `launchStack` into each persona template.
  - Produces:
    - **Claude Code / Cursor (`format: "claude"`)**: `.claude/agents/<id>.md` files + `CLAUDE.md` squad roster addendum.
    - **Antigravity (`format: "antigravity"`)**: `.agents/skills/sourced-<id>/SKILL.md` files with valid YAML frontmatter (`name`, `description`).
    - **Installers**: Zero-dependency `install-squad.sh` (POSIX) and `install-squad.ps1` (PowerShell) scripts that write all generated files into the user's project directory.

### UI & Gating (`app/feed/[slug]/page.tsx` + `app/feed/[slug]/squad-panel.tsx`)

- **All Drops (Preview Mode)**: Renders the 4–5 matched specialist cards (name, track badge, `matchReason`, primary deliverable) so free/logged-out visitors see the concrete agent team tailored to the idea.
- **Locked Drops (`access.kind !== "full"`)**: Download/copy controls are replaced with a lock CTA linking to `#unlock` / `/account` ("Unlock this drop to download the tailored `.claude/agents/` & `.agents/skills/` squad").
- **Unlocked Drops (`access.kind === "full"`)**: Renders alongside `BuilderExportPanel` with a format toggle (`Claude Code` / `Antigravity`), expandable file preview + 1-click copy, and `Download install-squad.sh` / `Download install-squad.ps1` buttons.

### Testing (Layer 1)

- `lib/agency-agents/__tests__/matcher.test.ts`: Verifies deterministic selection, 4–5 agent bounds, presence of `reality-checker` and `growth-hacker`, and domain-specific triggers (payments, AI, APIs).
- `lib/agency-agents/__tests__/compiler.test.ts`: Verifies valid frontmatter for both `claude` and `antigravity` formats, injection of `explicitlyCut` constraints, and valid non-empty installer script output.

---

## Layer 2: Autonomous Backend Crew Upgrades

All upgrades preserve existing function signatures, deterministic fallbacks, and Supabase `events` persistence (`session_id = "system:agent-crew"`).

1. **Arbiter (`lib/agents/skeptic-gate.ts`) — Reality Checker + Feedback Synthesizer**
   - Upgrade `evaluateClusterWithSkeptic` prompt to adopt **Reality Checker**'s default-skeptical stance ("default to `approved: false` unless the signals prove a specific, recurring, buildable software workflow pain").
   - Add explicit auto-fail criteria in the prompt: multi-app generic rants, release notes/CVEs, vague UX complaints without workflow friction, or non-software issues.
   - Preserve `evaluateClusterDeterministically`, `OLLAMA_URL` fallback, and `computeBuildabilityScore` untouched.

2. **Architect (`lib/ingest/draft-model.ts`) — Software Architect + Sprint Prioritizer**
   - Upgrade `buildPrompt` in `draftIdeaFromCluster` with **Sprint Prioritizer** MoSCoW discipline: `mvpScope` must map 1:1 to `coreLoop` and be shippable in a solo weekend; `explicitlyCut` must name tempting scope-creep traps (team RBAC, native mobile apps, custom admin billing portals).
   - Reinforce **Software Architect** discipline on `dataModel` (minimal relational entities, no invented third-party services).
   - Preserve `clusterToEvidence` and `resolveMatchedApis` untouched so no URLs or APIs can be fabricated.

3. **Distributor (`lib/agents/distribution-generator.ts`) — Twitter Engager + Content Creator**
   - Upgrade `generateDistributionPack` prompt with **Twitter Engager / Content Creator** structure: lead with concrete workflow pain + signal count, show weekend MVP scope in post 2, close with the exact `https://www.getsourced.dev/feed/<slug>` URL, zero hype words/emojis, strict character limits (`<= 285` Bluesky, `<= 270` per X post), keeping `buildDeterministicPack` as the guaranteed fallback.

### Testing (Layer 2)

- Existing `lib/agents/skeptic-gate.test.ts` and `lib/agents/distribution-generator.test.ts` continue to pass, plus new test assertions covering the upgraded prompt invariants and deterministic fallbacks.

---

## Layer 3: Curated Workspace Dev Roster

Rather than installing all 140+ raw `agency-agents` personas (which would bloat context and dilute Sourced's project rules), install **12 curated, Sourced-tuned skills** into `.agents/skills/agency-<slug>/SKILL.md` and mirror them into `.claude/agents/<slug>.md`:

- **Engineering (5)**: `backend-architect`, `frontend-developer`, `database-optimizer`, `rust-refactoring-specialist`, `code-reviewer`
- **Design (2)**: `ui-designer`, `ux-architect`
- **Testing & QA (3)**: `reality-checker`, `evidence-collector`, `api-tester`
- **Product & Growth (2)**: `feedback-synthesizer`, `growth-hacker`

Every installed skill embeds Sourced's non-negotiable guardrails:
- Supabase is shared with Mettel — only touch Sourced-owned tables.
- Never alter clustering thresholds (`0.74` / `0.82`) without explicit discussion.
- Match the Dark Obsidian design system (Space Grotesk / JetBrains Mono, `#08090E` / `#10121A` surfaces, Violet accent).
- Run `npm run typecheck` and `npm test` before claiming completion.
