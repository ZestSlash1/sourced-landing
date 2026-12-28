-- outreach_queue: dispatch queue for the autonomous Outreach & Social Media
-- Team (docs/superpowers/specs/2026-12-08-outreach-team-automation-design.md).
-- Written by the Strategist / Pulse agents and drained by the Dispatcher
-- running in the dedicated `sourced-outreach-worker` PM2 process
-- (scripts/outreach-worker.ts). The Vercel admin UI only reads and nudges rows.
--
-- This is the ONLY new table for the outreach crew. Its config, learned
-- weights and telemetry live in the existing `events` table under
-- session_id = 'system:agent-crew' (same pattern as lib/agents/state-store.ts).
-- The Supabase instance is shared with Mettel: nothing here touches Mettel.
--
-- NOTE: idea_drops.id is TEXT ("sourced-2026-08-29-001"), not uuid, so the
-- foreign key below is text as well (matches idea_drop_views.idea_id).

create table if not exists public.outreach_queue (
  id uuid primary key default gen_random_uuid(),
  idea_drop_id text references public.idea_drops(id) on delete set null,
  campaign_type text not null check (campaign_type in ('drop_drip', 'pain_pulse', 'weekly_digest')),
  channel text not null check (channel in ('postiz_x', 'postiz_linkedin', 'bluesky', 'devto', 'email')),
  format text not null check (format in ('single', 'thread', 'article', 'digest')),
  hook_style text not null check (hook_style in ('pain_stat', 'contrarian', 'builder_prompt', 'story')),
  payload jsonb not null default '{}'::jsonb,
  scheduled_at timestamptz not null,
  status text not null default 'queued' check (status in ('queued', 'publishing', 'published', 'failed', 'skipped', 'cancelled')),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  last_error text,
  external_post_id text,
  external_url text,
  dedupe_key text not null unique,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_outreach_queue_due
  on public.outreach_queue (status, scheduled_at)
  where status = 'queued';

create index if not exists idx_outreach_queue_drop
  on public.outreach_queue (idea_drop_id)
  where idea_drop_id is not null;

create index if not exists idx_outreach_queue_published
  on public.outreach_queue (published_at desc)
  where status = 'published';

alter table public.outreach_queue enable row level security;

-- The service-role client used by the worker and the admin API route bypasses
-- RLS. These policies additionally let a signed-in admin read/update rows
-- directly. Dropped first so re-running this migration is idempotent.
drop policy if exists "Admins can read outreach_queue" on public.outreach_queue;
create policy "Admins can read outreach_queue"
  on public.outreach_queue for select
  using (exists (select 1 from public.admins where admins.user_id = auth.uid()));

drop policy if exists "Admins can update outreach_queue" on public.outreach_queue;
create policy "Admins can update outreach_queue"
  on public.outreach_queue for update
  using (exists (select 1 from public.admins where admins.user_id = auth.uid()));
