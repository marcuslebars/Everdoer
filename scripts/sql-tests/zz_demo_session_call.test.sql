-- Behaviour tests for the call a session asked for: 20261212100000_demo_session_call.sql.
--   • the column adds no privilege: anon / authenticated still have nothing on demo_sessions;
--   • a session points at one call, and a call at one session (a unique index decides);
--   • the call is always the session's own organization's (composite key);
--   • a deleted call is forgotten by its session, which keeps standing;
--   • the call's state fits the events table and the session ends once.
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;

insert into public.organizations (id, name, slug) values
  ('d7000000-0000-4000-8000-000000000001', 'Demo Call Test', 'demo-call-test'),
  ('d7000000-0000-4000-8000-000000000002', 'Demo Call Other', 'demo-call-other')
on conflict do nothing;
insert into public.companies (id, organization_id, name, slug) values
  ('d8000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'Everdoer', 'demo-call-everdoer'),
  ('d8000000-0000-4000-8000-000000000002', 'd7000000-0000-4000-8000-000000000002', 'Other Co', 'demo-call-other-co')
on conflict do nothing;
insert into public.contacts (id, organization_id, company_id, first_name, phone) values
  ('d9000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000001', 'Dana', '+17055550111'),
  ('d9000000-0000-4000-8000-000000000002', 'd7000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000001', 'Sam', '+17055550112'),
  ('d9000000-0000-4000-8000-000000000003', 'd7000000-0000-4000-8000-000000000002', 'd8000000-0000-4000-8000-000000000002', 'Kim', '+14165550113')
on conflict do nothing;
insert into public.sales_calls (id, organization_id, company_id, contact_id, reason) values
  ('da000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000001', 'd9000000-0000-4000-8000-000000000001', 'speed_to_lead'),
  ('da000000-0000-4000-8000-000000000002', 'd7000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000001', 'd9000000-0000-4000-8000-000000000002', 'speed_to_lead'),
  ('da000000-0000-4000-8000-000000000003', 'd7000000-0000-4000-8000-000000000002', 'd8000000-0000-4000-8000-000000000002', 'd9000000-0000-4000-8000-000000000003', 'speed_to_lead');

do $$
declare
  r text;
begin
  raise notice '== demo session call: no new privilege';
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.demo_sessions', 'SELECT') or has_table_privilege(r, 'public.demo_sessions', 'UPDATE') then
      raise exception 'FAIL % has a privilege on demo_sessions', r;
    end if;
    if exists (
      select 1 from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'demo_sessions' and grantee = r
    ) then
      raise exception 'FAIL % has a column grant on demo_sessions', r;
    end if;
  end loop;
  raise notice 'ok   anon and authenticated still have nothing on demo_sessions';
end $$;

set role service_role;
do $$
declare
  v_org constant uuid := 'd7000000-0000-4000-8000-000000000001';
  v_co constant uuid := 'd8000000-0000-4000-8000-000000000001';
  v_call constant uuid := 'da000000-0000-4000-8000-000000000001';
  v_call2 constant uuid := 'da000000-0000-4000-8000-000000000002';
  v_other_call constant uuid := 'da000000-0000-4000-8000-000000000003';
  v_a uuid;
  v_b uuid;
  v_seq bigint;
begin
  raise notice '== demo session call: the link';
  v_a := public.open_demo_session(v_org, v_co, repeat('a', 64), now() + interval '2 hours', 'home');
  v_b := public.open_demo_session(v_org, v_co, repeat('b', 64), now() + interval '2 hours', 'home');
  if (select sales_call_id from public.demo_sessions where id = v_a) is not null then
    raise exception 'FAIL a new session already has a call';
  end if;

  update public.demo_sessions set sales_call_id = v_call where id = v_a;
  begin
    update public.demo_sessions set sales_call_id = v_call where id = v_b;
    raise exception 'FAIL one call was linked to two sessions';
  exception when unique_violation then null;
  end;
  -- Two sessions with no call are not "the same call".
  update public.demo_sessions set sales_call_id = v_call2 where id = v_b;
  raise notice 'ok   a call belongs to one session; sessions with no call do not collide';

  begin
    update public.demo_sessions set sales_call_id = v_other_call where id = v_b;
    raise exception 'FAIL a session was linked to another organization''s call';
  exception when foreign_key_violation then null;
  end;
  begin
    update public.demo_sessions set sales_call_id = 'da000000-0000-4000-8000-0000000000ff' where id = v_b;
    raise exception 'FAIL a session was linked to a call that does not exist';
  exception when foreign_key_violation then null;
  end;
  raise notice 'ok   only a call of the session''s own organization, and only one that exists';

  raise notice '== demo session call: the call''s state';
  v_seq := public.append_demo_session_event(v_a, 'call.state', '{"state":"ringing"}'::jsonb, 400);
  if v_seq <> 2 then raise exception 'FAIL call.state was not event 2 (got %)', v_seq; end if;
  perform public.append_demo_session_event(v_a, 'call.state', '{"state":"connected"}'::jsonb, 400);
  perform public.append_demo_session_event(v_a, 'call.state', '{"state":"ended"}'::jsonb, 400);
  if public.end_demo_session(v_a, 'call_ended') <> 5 then raise exception 'FAIL ending was not event 5'; end if;
  if public.end_demo_session(v_a, 'call_ended') is not null then raise exception 'FAIL the session ended twice'; end if;
  if public.append_demo_session_event(v_a, 'call.state', '{"state":"ended"}'::jsonb, 400) is not null then
    raise exception 'FAIL an ended session took another event';
  end if;
  if (select sales_call_id from public.demo_sessions where id = v_a) <> v_call then
    raise exception 'FAIL an ended session forgot its call';
  end if;
  raise notice 'ok   ringing, connected, ended are events 2 to 4; the session ends once and keeps its call';

  raise notice '== demo session call: a deleted call';
  delete from public.sales_calls where id = v_call2;
  if not exists (select 1 from public.demo_sessions where id = v_b and sales_call_id is null and organization_id = v_org and status = 'open') then
    raise exception 'FAIL a deleted call did not leave its session standing with no call';
  end if;
  raise notice 'ok   a deleted call is forgotten; the session and its organization stay';
end $$;
reset role;

do $$
begin
  delete from public.organizations where id in ('d7000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000002');
  if exists (select 1 from public.demo_sessions where organization_id = 'd7000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL a deleted org left demo sessions';
  end if;
  raise notice 'ok   a deleted org takes its sessions and calls';
end $$;
