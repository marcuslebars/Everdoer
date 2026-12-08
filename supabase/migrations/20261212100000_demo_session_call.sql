-- Live demo, 29d: the call joins the session (docs/live-demo.md → "The call").
--
-- A visitor who has a demo session and asks Everly to call them gets the call's state on their
-- page (ringing, connected, ended, or why it wasn't placed). The link is one column: the queued
-- sales call a session asked for. It is written by the server only (service role), after the
-- session's token has been checked, and only for the company the sessions belong to.
--
-- Additive and idempotent. Nothing reads the column until EVERDOER_LIVE_DEMO_ENABLED is on.
-- Rollback: supabase/rollback/20261212100000_demo_session_call.down.sql

alter table public.demo_sessions
  add column if not exists sales_call_id uuid;

-- The call is always the session's own organization's (the composite key refuses any other).
-- When a call is deleted the session forgets it and keeps its organization.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'demo_sessions_sales_call_fk' and conrelid = 'public.demo_sessions'::regclass) then
    alter table public.demo_sessions
      add constraint demo_sessions_sales_call_fk
      foreign key (sales_call_id, organization_id)
      references public.sales_calls (id, organization_id)
      on delete set null (sales_call_id);
  end if;
end $$;

comment on column public.demo_sessions.sales_call_id is
  'The call-back this session asked for (sales_calls.id), so the call''s state can be written to the session''s events. Null = no call asked for.';

-- A call belongs to at most one session, and the webhook finds the session by the call.
create unique index if not exists demo_sessions_sales_call_idx
  on public.demo_sessions (sales_call_id)
  where sales_call_id is not null;
