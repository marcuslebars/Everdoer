-- Live demo sessions (docs/live-demo.md): a visitor on everdoer.com opens a session, the server
-- appends typed events to it (a screen cue while Everly is on the phone with them; build steps and
-- the agent card in later PRs), and the visitor's browser reads those events as one stream.
--
--   demo_sessions:        open → ended   (or simply past expires_at)
--   demo_session_events:  append-only, numbered 1..n per session
--
-- Numbering is per session and has no gaps: an append takes the session's row lock and moves
-- last_event_seq in the same transaction as the insert. Two appends to one session therefore
-- commit in seq order, so a reader asking for "seq > n" can never skip an event that commits late
-- (a table-wide identity column would allow exactly that).
--
-- The server (service role) is the only reader and writer. token_hash is a credential and the
-- events carry what a visitor typed, so no client role gets a policy or a grant on either table.
-- The three functions are executable by the service role only and run with the CALLER's rights
-- (security invoker): the service role already holds every grant they need, so even a stray
-- EXECUTE grant could never let a client role write through them.
-- Additive and re-runnable. Rollback: supabase/rollback/20261210100000_demo_sessions.down.sql

-- 1) Sessions.
create table if not exists public.demo_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Everdoer's own company (EVERDOER_CALLBACK_COMPANY_ID): whose website the visitor is on.
  company_id uuid not null,
  -- sha256 (hex) of the token the browser holds. The token itself is never stored.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'open' check (status in ('open', 'ended')),
  -- Why it ended ('call_ended', 'operator', …). Null while open or when it only ran out of time.
  ended_reason text check (ended_reason is null or ended_reason ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- Which page opened it ('home', 'pricing', …): a short label, never an address or a query string.
  source text check (source is null or source ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  -- The number of the last event written; append_demo_session_event moves it under the row lock.
  last_event_seq integer not null default 0 check (last_event_seq >= 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  unique (id, organization_id),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade,
  check (expires_at > created_at)
);

create index if not exists demo_sessions_company_idx
  on public.demo_sessions (organization_id, company_id, created_at desc);
-- The retention sweep (delete sessions long past expires_at).
create index if not exists demo_sessions_expires_idx
  on public.demo_sessions (expires_at);

-- 2) Events. unique (session_id, seq) is also the index the stream reads through.
create table if not exists public.demo_session_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  session_id uuid not null,
  seq integer not null check (seq >= 1),
  -- 'session.started', 'screen.show', … The catalogue and each payload's shape live in code
  -- (src/server/services/demo-sessions/events.ts); the database only checks the form.
  type text not null check (type ~ '^[a-z][a-z0-9_]{0,23}(\.[a-z][a-z0-9_]{0,23})?$'),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 4000),
  created_at timestamptz not null default now(),
  unique (session_id, seq),
  foreign key (session_id, organization_id) references public.demo_sessions (id, organization_id) on delete cascade
);

-- 3) Append one event. Returns its number, or null when nothing was written: the session is
--    unknown, ended, past its expiry, or already holds p_max_events events (a runaway producer
--    can't fill the table through one session).
create or replace function public.append_demo_session_event(
  p_session_id uuid,
  p_type text,
  p_payload jsonb,
  p_max_events integer default 500
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_seq integer;
  v_org uuid;
begin
  update public.demo_sessions s
     set last_event_seq = s.last_event_seq + 1
   where s.id = p_session_id
     and s.status = 'open'
     and s.expires_at > now()
     and s.last_event_seq < least(greatest(coalesce(p_max_events, 500), 1), 2000)
  returning s.last_event_seq, s.organization_id into v_seq, v_org;

  if v_seq is null then
    return null;
  end if;

  insert into public.demo_session_events (organization_id, session_id, seq, type, payload)
  values (v_org, p_session_id, v_seq, p_type, coalesce(p_payload, '{}'::jsonb));

  return v_seq;
end;
$$;

-- 4) Open a session and write its first event ('session.started') in one transaction, so a
--    stream opened the moment the session exists always has something to send.
create or replace function public.open_demo_session(
  p_organization_id uuid,
  p_company_id uuid,
  p_token_hash text,
  p_expires_at timestamptz,
  p_source text default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.demo_sessions (organization_id, company_id, token_hash, expires_at, source, last_event_seq)
  values (p_organization_id, p_company_id, p_token_hash, p_expires_at, p_source, 1)
  returning id into v_id;

  insert into public.demo_session_events (organization_id, session_id, seq, type, payload)
  values (p_organization_id, v_id, 1, 'session.started', '{}'::jsonb);

  return v_id;
end;
$$;

-- 5) End a session and write its last event ('session.ended') in one transaction. The event cap
--    does not apply: a full session still gets its ending. Returns the event's number, or null
--    when the session is unknown or already ended (ending twice writes one event).
create or replace function public.end_demo_session(
  p_session_id uuid,
  p_reason text default 'ended'
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_seq integer;
  v_org uuid;
  v_reason text := coalesce(nullif(btrim(p_reason), ''), 'ended');
begin
  update public.demo_sessions s
     set status = 'ended',
         ended_at = now(),
         ended_reason = v_reason,
         last_event_seq = s.last_event_seq + 1
   where s.id = p_session_id
     and s.status = 'open'
  returning s.last_event_seq, s.organization_id into v_seq, v_org;

  if v_seq is null then
    return null;
  end if;

  insert into public.demo_session_events (organization_id, session_id, seq, type, payload)
  values (v_org, p_session_id, v_seq, 'session.ended', jsonb_build_object('reason', v_reason));

  return v_seq;
end;
$$;

-- 6) Privileges. RLS on with no policies, and no table grant to any client role. Supabase grants
--    new tables, sequences and functions to anon / authenticated by default, so each is taken away
--    here (and PUBLIC's default EXECUTE on the functions with it).
alter table public.demo_sessions enable row level security;
alter table public.demo_session_events enable row level security;

revoke all on public.demo_sessions from anon, authenticated;
revoke all on public.demo_session_events from anon, authenticated;
revoke all on sequence public.demo_session_events_id_seq from anon, authenticated;
grant all on public.demo_sessions to service_role;
grant all on public.demo_session_events to service_role;
grant usage, select on sequence public.demo_session_events_id_seq to service_role;

revoke all on function public.append_demo_session_event(uuid, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.open_demo_session(uuid, uuid, text, timestamptz, text) from public, anon, authenticated;
revoke all on function public.end_demo_session(uuid, text) from public, anon, authenticated;
grant execute on function public.append_demo_session_event(uuid, text, jsonb, integer) to service_role;
grant execute on function public.open_demo_session(uuid, uuid, text, timestamptz, text) to service_role;
grant execute on function public.end_demo_session(uuid, text) to service_role;

comment on table public.demo_sessions is
  'A visitor''s live demo session on everdoer.com: the page reads its events as a stream. Service role only.';
comment on table public.demo_session_events is
  'Append-only, numbered events of a demo session (screen cues, later build steps). Service role only.';
