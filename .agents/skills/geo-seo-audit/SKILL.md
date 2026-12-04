---
name: geo-seo-audit
description: Sourced Technical SEO & GEO audit playbook adapted from AgriciDaniel/claude-seo. Use when auditing robots.txt AI-crawler access, /llms.txt, IndexNow submission, programmatic /build-with/* pages, canonical URLs, or JSON-LD structured data.
metadata:
  author: sourced
  adapted_from: AgriciDaniel/claude-seo
  version: "1.0"
---

# GEO & Technical SEO Audit — Sourced Playbook

Audit and maintenance procedures for Generative Engine Optimization (GEO) and classic search crawlability on `https://www.getsourced.dev`.

## 1. Canonical Host & Indexation Rules

- **Always use `https://www.getsourced.dev`** (`SITE_URL` in `lib/seo.ts`). Never emit apex `getsourced.dev` URLs in canonicals, `sitemap.xml`, `robots.txt`, `/llms.txt`, or JSON-LD (apex is reserved for an unrelated Supabase tunnel).
- **Keep private routes blocked**: `/admin/`, `/admin/*`, `/api/`, `/api/*`, `/account/*` must stay disallowed in `app/robots.ts`.

## 2. AI-Search & GEO Readiness

- **Search & AI-citation bots MUST be explicitly allowed on `/`**:
  `Googlebot`, `Bingbot`, `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`, `Claude-User`.
- **Keep `/llms.txt` live and fresh**:
  `app/llms.txt/route.ts` uses `revalidate = 3600`, lists `/build-with/*` playbooks, and enumerates every published `/feed/<slug>` brief with title, category, demand score, and 1-line summary.
- **SSR & no-JS readability**: Brief summaries, evidence quotes, and `/build-with/[tool]` lists must render in server HTML without requiring client hydration.

## 3. IndexNow Instant Notification

- **Key endpoint**: `GET /api/indexnow-key` serves `getIndexNowKey()` (`INDEXNOW_KEY` env or deterministic SHA-256 fallback) as `text/plain`.
- **Submission**: `submitUrlsToIndexNow(urls)` in `lib/seo/indexnow.ts` POSTs same-host URLs to `https://api.indexnow.org/indexnow`.
- **Autonomous `seo` worker**: Runs every 6 hours (`21600s`), checks `events` (`event_type = "seo_indexnow_ping"`, `session_id = "system:agent-crew"`), submits unpinged `/feed/<slug>` URLs + `/sitemap.xml` + `/llms.txt`, and audits published drops for missing titles, summaries, slugs, or stale metadata.

## 4. Programmatic SEO & JSON-LD Validation

- **Programmatic routes**: `/build-with/[tool]` (`cursor`, `claude-code`, `windsurf`, `v0`, `bolt`), `/category/[category]`, `/platform/[platform]`, `/stack/[technology]`, `/tools/[matched-api]`.
- **Every programmatic collection page must include**:
  1. Self-referencing `alternates.canonical` via `absoluteUrl(...)`.
  2. Visible `<Breadcrumbs />` paired with `BreadcrumbList` JSON-LD.
  3. `CollectionPage` + `ItemList` JSON-LD linking each listed drop to `https://www.getsourced.dev/feed/<slug>`.
  4. Registration in `app/sitemap.ts`.
- **Paywall safety**: Never leak full `builder` or `studio` `agentPrompts` on public programmatic pages—only preview free-tier snippets or teaser summaries.
