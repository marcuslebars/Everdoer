-- Preview builds (docs/live-demo.md, "Preview builds"): one row per "build my preview" a visitor
-- starts in a live demo session. The runner reads their website, drafts their receptionist and
-- writes their agent card. What the visitor SEES travels as events on the session
-- (20261210100000_demo_sessions.sql). This table is what the SERVER keeps: the status (which is
-- also the claim), the card as it was sent, the drafted prompt (never sent), and what it cost.
--
--   queued → running → done | failed
--
-- Service role only, like the sessions: RLS on, no policy, no grant to a client role. The
-- prompt and the error detail are for us, and the card is already in the visitor's event log.
-- Additive and re-runnable. Rollback: supabase/rollback/20261211100000_demo_builds.down.sql

create table if not exists public.demo_builds (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  session_id uuid not null,
  -- The address that was read: scheme, host and path. Never a query string or a fragment.
  website text not null check (char_length(website) between 8 and 300 and website !~ '[?#]'),
  -- The host without "www.": what "the same website" means for the reuse window.
  site_key text not null check (site_key ~ '^[a-z0-9][a-z0-9.-]{2,119}$'),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  -- Why it failed, as a short code ('unreachable', 'timeout', …). The sentence the visitor saw
  -- is in their event log.
  failure text check (failure is null or failure ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- The technical detail, for whoever looks into it. Never shown to the visitor.
  error text check (error is null or char_length(error) <= 500),
  -- The agent card (services, prices and where each was read, hours, hand-offs).
  card jsonb check (card is null or jsonb_typeof(card) = 'object'),
  -- The receptionist prompt drafted for this business. Stays here: it is never put in an event.
  prompt text check (prompt is null or char_length(prompt) <= 30000),
  -- Set when this build repeated a recent one of the same website instead of reading it again.
  reused_from uuid references public.demo_builds (id) on delete set null,
  pages integer check (pages is null or pages >= 0),
  services integer check (services is null or services >= 0),
  priced integer check (priced is null or priced >= 0),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  foreign key (session_id, organization_id) references public.demo_sessions (id, organization_id) on delete cascade
);

-- One build at a time per session: a second "build" while one is queued or running is refused
-- by the database itself, whatever two requests do at the same moment.
create unique index if not exists demo_builds_one_active_idx
  on public.demo_builds (session_id) where status in ('queued', 'running');
-- A session's builds, newest first (the per-session limit; what the page last built).
create index if not exists demo_builds_session_idx
  on public.demo_builds (session_id, created_at desc);
-- "Was this website built a few minutes ago?" (the reuse window).
create index if not exists demo_builds_site_done_idx
  on public.demo_builds (site_key, finished_at desc) where status = 'done' and reused_from is null;
-- The daily cap (builds started in the last 24 hours) and the sweep for stuck builds.
create index if not exists demo_builds_created_idx
  on public.demo_builds (created_at);

alter table public.demo_builds enable row level security;
revoke all on public.demo_builds from anon, authenticated;
grant all on public.demo_builds to service_role;

comment on table public.demo_builds is
  'A preview build in a live demo session: status, the agent card, the drafted prompt, tokens used. Service role only.';
