-- Privilege and behaviour tests for live demo sessions: 20261210100000_demo_sessions.sql.
--   • RLS on, no table privilege at all for anon / authenticated (the token hash is a credential),
--     the three functions are not executable by a client role and are not SECURITY DEFINER;
--   • open → 'session.started' is event 1; appends number 2, 3, … with no gaps;
--   • nothing is written to an unknown, ended, expired or full session; ending writes
--     'session.ended' once, even on a full session;
--   • the type's form, the payload's shape and size, the token hash's form are checked;
--   • a company from another org is refused (composite FK); a deleted session takes its events
--     and a deleted org takes its sessions.
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;

do $$
declare
  t text;
  r text;
  p text;
  f text;
begin
  raise notice '== demo sessions: service role only';
  foreach t in array array['demo_sessions', 'demo_session_events'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception 'FAIL % has RLS off', t;
    end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t) then
      raise exception 'FAIL % has a policy (it should have none)', t;
    end if;
    foreach r in array array['anon', 'authenticated'] loop
      foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
        if has_table_privilege(r, 'public.' || t, p) then
          raise exception 'FAIL % has % on %', r, p, t;
        end if;
      end loop;
      -- A column grant would bypass the table-level revoke: there must be none.
      if exists (
        select 1 from information_schema.column_privileges
        where table_schema = 'public' and table_name = t and grantee = r
      ) then
        raise exception 'FAIL % has a column grant on %', r, t;
      end if;
    end loop;
    if not has_table_privilege('service_role', 'public.' || t, 'INSERT') then
      raise exception 'FAIL service_role cannot write %', t;
    end if;
  end loop;
  foreach r in array array['anon', 'authenticated'] loop
    if has_sequence_privilege(r, 'public.demo_session_events_id_seq', 'USAGE') then
      raise exception 'FAIL % can use the events sequence', r;
    end if;
  end loop;
  raise notice 'ok   RLS on, no policies, no table / column / sequence privilege for anon or authenticated';

  foreach f in array array[
    'public.append_demo_session_event(uuid, text, jsonb, integer)',
    'public.open_demo_session(uuid, uuid, text, timestamptz, text)',
    'public.end_demo_session(uuid, text)'
  ] loop
    foreach r in array array['anon', 'authenticated', 'public'] loop
      if r = 'public' then
        if exists (
          select 1 from pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) a
          where pr.oid = f::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE'
        ) then
          raise exception 'FAIL PUBLIC can execute %', f;
        end if;
      elsif has_function_privilege(r, f, 'EXECUTE') then
        raise exception 'FAIL % can execute %', r, f;
      end if;
    end loop;
    if not has_function_privilege('service_role', f, 'EXECUTE') then
      raise exception 'FAIL service_role cannot execute %', f;
    end if;
    if (select prosecdef from pg_proc where oid = f::regprocedure) then
      raise exception 'FAIL % is SECURITY DEFINER (it must run with the caller''s rights)', f;
    end if;
  end loop;
  raise notice 'ok   the three functions: service role only, caller''s rights';
end $$;

insert into auth.users (id, email) values
  ('d1000000-0000-4000-8000-000000000001', 'member@demo.test')
on conflict do nothing;
insert into public.profiles (id, email, full_name) values
  ('d1000000-0000-4000-8000-000000000001', 'member@demo.test', 'Demo Member')
on conflict do nothing;
insert into public.organizations (id, name, slug) values
  ('d2000000-0000-4000-8000-000000000001', 'Demo Sessions Test', 'demo-sessions-test'),
  ('d2000000-0000-4000-8000-000000000002', 'Demo Sessions Other', 'demo-sessions-other')
on conflict do nothing;
insert into public.organization_memberships (organization_id, profile_id, role) values
  ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'owner')
on conflict do nothing;
insert into public.companies (id, organization_id, name, slug) values
  ('d3000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'Everdoer', 'demo-sessions-everdoer'),
  ('d3000000-0000-4000-8000-000000000002', 'd2000000-0000-4000-8000-000000000002', 'Other Co', 'demo-sessions-other-co')
on conflict do nothing;

-- The server's path: everything below runs as the service role, as the app does.
set role service_role;
do $$
declare
  v_org constant uuid := 'd2000000-0000-4000-8000-000000000001';
  v_co constant uuid := 'd3000000-0000-4000-8000-000000000001';
  v_session uuid;
  v_full uuid;
  v_expired uuid;
  v_seq integer;
begin
  raise notice '== demo sessions: open, append, end';
  v_session := public.open_demo_session(v_org, v_co, repeat('a', 64), now() + interval '2 hours', 'home');
  if (select count(*) from public.demo_session_events where session_id = v_session) <> 1
     or not exists (select 1 from public.demo_session_events where session_id = v_session and seq = 1 and type = 'session.started') then
    raise exception 'FAIL opening a session did not write session.started as event 1';
  end if;
  if (select last_event_seq from public.demo_sessions where id = v_session) <> 1 then
    raise exception 'FAIL an opened session''s last_event_seq is not 1';
  end if;

  v_seq := public.append_demo_session_event(v_session, 'screen.show', '{"section":"pricing"}'::jsonb);
  if v_seq is distinct from 2 then raise exception 'FAIL first append got seq % (expected 2)', v_seq; end if;
  v_seq := public.append_demo_session_event(v_session, 'screen.show', null);
  if v_seq is distinct from 3 then raise exception 'FAIL second append got seq % (expected 3)', v_seq; end if;
  if (select payload from public.demo_session_events where session_id = v_session and seq = 3) <> '{}'::jsonb then
    raise exception 'FAIL a null payload was not stored as {}';
  end if;
  if (select organization_id from public.demo_session_events where session_id = v_session and seq = 2) <> v_org then
    raise exception 'FAIL an event did not take its org from the session';
  end if;
  raise notice 'ok   open writes session.started as 1; appends are 2, 3; org comes from the session';

  begin
    perform public.append_demo_session_event(v_session, 'Screen Show', '{}'::jsonb);
    raise exception 'FAIL a malformed type was accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.append_demo_session_event(v_session, 'screen.show', '["not","an","object"]'::jsonb);
    raise exception 'FAIL a non-object payload was accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.append_demo_session_event(v_session, 'screen.show', jsonb_build_object('text', repeat('x', 4100)));
    raise exception 'FAIL an oversized payload was accepted';
  exception when check_violation then null;
  end;
  -- A refused append rolled back with its statement: the counter did not move.
  if (select last_event_seq from public.demo_sessions where id = v_session) <> 3 then
    raise exception 'FAIL a refused append moved last_event_seq';
  end if;
  raise notice 'ok   malformed type, non-object payload and oversized payload refused; the counter did not move';

  if public.append_demo_session_event('d9000000-0000-4000-8000-00000000dead', 'screen.show', '{}'::jsonb) is not null then
    raise exception 'FAIL an unknown session accepted an event';
  end if;

  -- A session that has run out of time (created in the past so the expiry check holds).
  insert into public.demo_sessions (organization_id, company_id, token_hash, created_at, expires_at)
  values (v_org, v_co, repeat('b', 64), now() - interval '3 hours', now() - interval '1 hour')
  returning id into v_expired;
  if public.append_demo_session_event(v_expired, 'screen.show', '{}'::jsonb) is not null then
    raise exception 'FAIL an expired session accepted an event';
  end if;
  raise notice 'ok   nothing is written to an unknown or expired session';

  -- The cap: with p_max_events = 3 a session holding 3 events is full.
  v_full := public.open_demo_session(v_org, v_co, repeat('c', 64), now() + interval '2 hours', null);
  perform public.append_demo_session_event(v_full, 'screen.show', '{}'::jsonb, 3);
  perform public.append_demo_session_event(v_full, 'screen.show', '{}'::jsonb, 3);
  if public.append_demo_session_event(v_full, 'screen.show', '{}'::jsonb, 3) is not null then
    raise exception 'FAIL a full session accepted an event';
  end if;
  if (select count(*) from public.demo_session_events where session_id = v_full) <> 3 then
    raise exception 'FAIL a full session holds % events (expected 3)', (select count(*) from public.demo_session_events where session_id = v_full);
  end if;
  v_seq := public.end_demo_session(v_full, 'call_ended');
  if v_seq is distinct from 4 then raise exception 'FAIL ending a full session got seq % (expected 4)', v_seq; end if;
  if not exists (
    select 1 from public.demo_session_events
    where session_id = v_full and seq = 4 and type = 'session.ended' and payload = '{"reason":"call_ended"}'::jsonb
  ) then
    raise exception 'FAIL ending did not write session.ended with its reason';
  end if;
  if (select status || '/' || ended_reason || '/' || (ended_at is not null)::text from public.demo_sessions where id = v_full) <> 'ended/call_ended/true' then
    raise exception 'FAIL an ended session is not marked ended';
  end if;
  if public.end_demo_session(v_full, 'call_ended') is not null then
    raise exception 'FAIL ending twice wrote a second event';
  end if;
  if public.append_demo_session_event(v_full, 'screen.show', '{}'::jsonb) is not null then
    raise exception 'FAIL an ended session accepted an event';
  end if;
  if (select count(*) from public.demo_session_events where session_id = v_full) <> 4 then
    raise exception 'FAIL an ended session''s event count changed';
  end if;
  raise notice 'ok   the cap holds; ending writes session.ended once (even when full); an ended session takes nothing';

  begin
    insert into public.demo_sessions (organization_id, company_id, token_hash, expires_at)
    values (v_org, v_co, 'not-a-hash', now() + interval '1 hour');
    raise exception 'FAIL a malformed token hash was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.demo_sessions (organization_id, company_id, token_hash, expires_at)
    values (v_org, v_co, repeat('a', 64), now() + interval '1 hour');
    raise exception 'FAIL a duplicate token hash was accepted';
  exception when unique_violation then null;
  end;
  begin
    insert into public.demo_sessions (organization_id, company_id, token_hash, expires_at, source)
    values (v_org, v_co, repeat('d', 64), now() + interval '1 hour', 'https://everdoer.com/?email=a@b.c');
    raise exception 'FAIL an address was accepted as the source label';
  exception when check_violation then null;
  end;
  begin
    -- The other org's company under this org: the composite FK refuses it.
    insert into public.demo_sessions (organization_id, company_id, token_hash, expires_at)
    values (v_org, 'd3000000-0000-4000-8000-000000000002', repeat('e', 64), now() + interval '1 hour');
    raise exception 'FAIL a company from another org was accepted';
  exception when foreign_key_violation then null;
  end;
  begin
    -- An event filed under another org than its session's.
    insert into public.demo_session_events (organization_id, session_id, seq, type)
    values ('d2000000-0000-4000-8000-000000000002', v_session, 99, 'screen.show');
    raise exception 'FAIL an event under another org than its session was accepted';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.demo_session_events (organization_id, session_id, seq, type)
    values (v_org, v_session, 2, 'screen.show');
    raise exception 'FAIL a duplicate event number was accepted';
  exception when unique_violation then null;
  end;
  raise notice 'ok   token hash form + uniqueness, source label, cross-org company, cross-org event, duplicate seq all refused';

  delete from public.demo_sessions where id = v_session;
  if exists (select 1 from public.demo_session_events where session_id = v_session) then
    raise exception 'FAIL a deleted session left its events';
  end if;
  raise notice 'ok   a deleted session takes its events';
end $$;
reset role;

-- A signed-in member of the org that owns the sessions still reads and writes nothing.
set role authenticated;
select set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', false);
do $$
begin
  begin
    perform 1 from public.demo_sessions limit 1;
    raise exception 'FAIL an org owner could read demo_sessions';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.demo_session_events limit 1;
    raise exception 'FAIL an org owner could read demo_session_events';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.append_demo_session_event(gen_random_uuid(), 'screen.show', '{}'::jsonb);
    raise exception 'FAIL an org owner could call append_demo_session_event';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.open_demo_session('d2000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', repeat('f', 64), now() + interval '1 hour', null);
    raise exception 'FAIL an org owner could call open_demo_session';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.end_demo_session(gen_random_uuid(), 'ended');
    raise exception 'FAIL an org owner could call end_demo_session';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok   a signed-in owner of the org reads nothing and can call none of the functions';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

set role anon;
do $$
begin
  begin
    perform 1 from public.demo_sessions limit 1;
    raise exception 'FAIL anon could read demo_sessions';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.append_demo_session_event(gen_random_uuid(), 'screen.show', '{}'::jsonb);
    raise exception 'FAIL anon could call append_demo_session_event';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok   anon reads nothing and cannot append';
end $$;
reset role;

do $$
begin
  delete from public.organizations where id = 'd2000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.demo_sessions where organization_id = 'd2000000-0000-4000-8000-000000000001')
     or exists (select 1 from public.demo_session_events where organization_id = 'd2000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL a deleted org left demo sessions or events';
  end if;
  delete from public.organizations where id = 'd2000000-0000-4000-8000-000000000002';
  delete from public.profiles where id = 'd1000000-0000-4000-8000-000000000001';
  delete from auth.users where id = 'd1000000-0000-4000-8000-000000000001';
  raise notice 'ok   a deleted org takes its sessions and events';
end $$;
