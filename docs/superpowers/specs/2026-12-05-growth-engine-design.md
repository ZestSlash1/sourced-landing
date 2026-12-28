# Sourced Growth Engine — Design Specification

**Date:** 2026-12-05  
**Scope:** Reach, Technical SEO/GEO, Autonomous Marketing Workers, and Conversion/Referral Loop for `www.getsourced.dev`.  
**Constraints:** Zero new Supabase tables (reuse `events`, `idea_drops`, `sourced_subscribers`, `sourced_newsletter_signups`); zero Mettel table modifications; zero clustering threshold changes; Space Grotesk / JetBrains Mono / Dark Obsidian violet palette.

---

## Track A — Revenue, Conversion & Viral Referral Loop

1. **Inline Paywall Upgrade (`components/paywall-upgrade-card.tsx`, `app/feed/[slug]/page.tsx`)**
   - Replace bare `/login?next=...` and `/#pricing` links on `signed-out`, `tier-locked`, and `quota-locked` states with an inline Dark Obsidian upgrade card.
   - Displays Builder (`₹399/mo`) & Studio (`₹999/mo`) tiers with 1-click Razorpay subscription initiation (`/api/razorpay/create-subscription`) for signed-in users, or sign-in with `?next=/feed/<slug>?upgrade=builder` for signed-out visitors.
2. **Unified Lead Capture & Automated Resend Lifecycle Drips (`lib/email/dispatcher.ts`, `lib/email/lifecycle.ts`, `app/api/newsletter/route.ts`, `app/api/signup/route.ts`)**
   - Unify `getBroadcastRecipients()` to merge and deduplicate emails from `sourced_subscribers`, `sourced_newsletter_signups`, and `slatebase` (best-effort fallback if unconfigured).
   - Add `sendWelcomeEmail(email)` triggered non-blockingly on free signup (delivers best current free drop + prompt pack preview).
   - Add `sendQuotaExhaustedEmail(email, slug)` triggered when a free user hits monthly unlock limit, throttled via `events` (`event_type = "quota_email_sent"`) to at most once per 14 days per email.
3. **Share-to-Unlock Referral Loop (`lib/referrals/store.ts`, `app/api/referrals/claim/route.ts`, `components/share-unlock-bar.tsx`, `lib/idea-drops/resolve-access.ts`)**
   - Deterministic referral code per subscriber (`ref_<code>` derived via SHA-256 HMAC/hash of normalized email).
   - `?ref=<code>` captured on landing/signup and recorded in `events` (`event_type = "referral_converted"`, `metadata: { referrerCode, referredEmail }`, deduplicated per referred email).
   - `getReferralBonusUnlocks(email)` counts unique `referral_converted` events for that referrer's code and adds them to the free monthly unlock allowance in `resolveAccess`.
   - `<ShareUnlockBar />` mounted on `/feed/[slug]` and `/account` with 1-click Copy Link, Share on X, and Share on Bluesky (all UTM-tagged).

---

## Track B — Technical SEO, GEO & Autonomous `seo` Worker

1. **Crawl & AI-Search Readiness**
   - `app/robots.ts`: Explicitly allow `Googlebot`, `Bingbot`, `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`, `Claude-User` on `/`, while disallowing `/admin/` and `/api/`.
   - `app/llms.txt/route.ts`: Change from `force-static` to dynamic with `revalidate = 3600`, listing all published `/feed/<slug>` briefs with title, demand score, category, and 1-line summary.
   - `lib/seo/indexnow.ts` + `app/api/indexnow-key/route.ts` (or `app/[key]/` / `public/`): Instant IndexNow ping helper (`https://api.indexnow.org/indexnow`) using `INDEXNOW_KEY` (with safe default deterministic key served at `/<key>.txt` or route).
2. **Programmatic SEO Landing Pages (`app/build-with/[tool]/page.tsx`, `app/sitemap.ts`)**
   - Static-param routes for `cursor`, `claude-code`, `windsurf`, `v0`, `bolt`.
   - Lists published drops with matching agent prompts, tool-specific workflow copy, JSON-LD `CollectionPage` + `ItemList`, and canonical metadata.
   - Registered in `app/sitemap.ts`.
3. **GitHub Trending Skills Installed (`.agents/skills/`)**
   - Install concise Sourced-adapted playbooks inspired by `coreyhaines31/marketingskills` (`.agents/skills/marketing-cro/SKILL.md`) and `AgriciDaniel/claude-seo` (`.agents/skills/geo-seo-audit/SKILL.md`).
4. **7th Autonomous Worker — `seo` (`lib/agents/types.ts`, `lib/agents/crew-runners.ts`, `lib/agents/orchestrator.ts`, `app/admin/team/team-console.tsx`)**
   - Added to `AgentId` (`"seo"`), default schedule every 6 hours (`21_600_000ms`).
   - Checks published drops not yet submitted to IndexNow (tracked in `events` with `event_type = "seo_indexnow_ping"`), pings IndexNow, audits sitemap/llms.txt/robots integrity, and logs telemetry to `activityLog` (alerting Telegram only on failures or new batches pinged).

---

## Track C — Autonomous Viral Distribution Engine

1. **UTM Attribution (`lib/agents/distribution-generator.ts`)**
   - All URLs emitted in `blueskyPost`, `xThread`, `shortHook`, `newsletterBlurb`, and Dev.to articles include `utm_source=<channel>&utm_medium=social|email&utm_campaign=drop-<slug>`.
2. **Modular Auto-Publishers (`lib/agents/publishers/`)**
   - `bluesky.ts`: Direct ATProto `com.atproto.server.createSession` + `com.atproto.repo.createRecord` using `BLUESKY_HANDLE` + `BLUESKY_APP_PASSWORD`.
   - `devto.ts`: Direct Dev.to `POST https://dev.to/api/articles` using `DEVTO_API_KEY`, publishing structured teardown with `canonical_url` pointing back to `https://www.getsourced.dev/feed/<slug>`.
   - `postiz.ts`: Self-hosted `gitroomhq/postiz-app` Public API client (`POSTIZ_API_URL`, `POSTIZ_API_KEY`) for scheduling/posting to X, LinkedIn, Threads, Discord.
   - `deploy/postiz/docker-compose.yml`: Ready-to-run Docker Compose file for the worker host.
3. **Idempotent `distributor` Execution (`lib/agents/crew-runners.ts`)**
   - For each newly generated or unposted launch pack, attempts auto-publishing to all configured channels (`bluesky`, `devto`, `postiz`).
   - Records `published_channels` per drop in `events` (`event_type = "distribution_published"`) to guarantee idempotency.
   - Any unconfigured channel gracefully falls back to a Telegram 1-tap copy/approval notification.

---

## Verification Plan
- Unit tests (`vitest`) for every new module: referral store & bonus calculation, email unification & welcome/quota drips, IndexNow client, `seo` worker runner, UTM helper, and Bluesky/Dev.to/Postiz publishers (mocked `fetch`).
- Full `npm run typecheck` (0 errors) and `npm test` (all suites passing).
- Update `docs/handoff.md` with exact files, env vars, and the worker host Postiz setup steps.
