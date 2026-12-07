# Telegram Bot Review & Publishing Studio Design

**Date:** 2026-12-07
**Status:** Approved

## Goals
1. Enable deep editorial review and 1-tap site + multi-channel publishing directly inside the Sourced Telegram bot (`/queue`, `/vault`, inline dossier inspector).
2. Add a public Telegram Channel publisher (`"telegram"` in `PUBLISH_CHANNELS`) alongside Bluesky, Dev.to, and Postiz.
3. Build an Awwwards-worthy `/admin/telegram` **Telegram Studio** in the Obsidian Precision design system with a live interactive Telegram message simulator, copy editor, quality gate checklist, and 1-click test DM / channel broadcast / full distribution dispatch.

## Architecture
- **Telegram Channel Publisher (`lib/agents/publishers/telegram.ts`)**:
  - Reads `SOURCED_TELEGRAM_BOT_TOKEN` and `SOURCED_TELEGRAM_CHANNEL_ID`. Gracefully returns `skipped` (`missing_credentials`) when unconfigured.
  - Formats a rich Markdown brief card with inline `Read Full Brief →` URL button (`buildUtmUrl(slug, "telegram", "social")`).
  - Registered in `PUBLISH_CHANNELS` (`lib/agents/publishers/types.ts` & `index.ts`) so `runDistributor` and manual Studio dispatches include Telegram automatically and log `distribution_published` events idempotently.
- **Interactive Bot Review & Publishing (`lib/agents/telegram-bot.ts`, `lib/agents/telegram-reporter.ts`)**:
  - Paginated `/queue` (`menu:queue:<page>`) + `Inspect` (`dp:v:<id>`) rendering a full editorial dossier (problem, target buyer, demand score, evidence quotes + source URLs, MVP scope, explicitly cut, competitive verdict) with inline `Publish`, `Feature`, `Publish + Distribute`, and `Park` actions.
  - Enhanced `/vault` (`menu:vault:<page>`) displaying per-channel publish status (`✓` / `○`) from `distribution_published` events, copyable payloads, and 1-tap `Publish Bluesky` / `Dev.to` / `Postiz` / `Telegram Channel` / `Dispatch All` buttons (`vp:pub:<channel>:<ideaId>`, `vp:all:<ideaId>`).
- **Admin Telegram Studio (`app/admin/telegram/*`, `app/api/admin/telegram/route.ts`)**:
  - `GET /api/admin/telegram`: Returns bot/channel readiness, pending + published drops, distribution packs, and `distribution_published` channel map.
  - `POST /api/admin/telegram`: Admin-authenticated actions (`test_dm`, `publish_drop`, `dispatch_channel`, `dispatch_all`) with custom message overrides and idempotent `events` persistence.
  - UI: 3-column Obsidian Precision Studio (Drop & Pack Selector Rail, Interactive Telegram Chat Simulator + Copy Editor, Pre-flight Gate & Multi-Channel Dispatch Dock).
