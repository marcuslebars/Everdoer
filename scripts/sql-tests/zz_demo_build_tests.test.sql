-- Behaviour tests for a build's practice chats: 20261213100000_demo_build_tests.sql.
--   • the column adds no privilege: anon / authenticated still have nothing on demo_builds;
--   • it is empty unless written, and takes the object practice.ts writes;
--   • anything that isn't an object, or is far larger than a score could be, is refused
--     (so a bug can't store transcripts here).
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;

insert into public.organizations (id, name, slug) values
  ('db000000-0000-4000-8000-000000000001', 'Demo Tests Test', 'demo-tests-test')
on conflict do nothing;
insert into public.companies (id, organization_id, name, slug) values
  ('dc000000-0000-4000-8000-000000000001', 'db000000-0000-4000-8000-000000000001', 'Everdoer', 'demo-tests-everdoer')
on conflict do nothing;

do $$
declare
  r text;
begin
  raise notice '== demo build tests: no new privilege';
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.demo_builds', 'SELECT') or has_table_privilege(r, 'public.demo_builds', 'UPDATE') then
      raise exception 'FAIL % has a privilege on demo_builds', r;
    end if;
    if exists (
      select 1 from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'demo_builds' and grantee = r
    ) then
      raise exception 'FAIL % has a column grant on demo_builds', r;
    end if;
  end loop;
  raise notice 'ok   anon and authenticated still have nothing on demo_builds';
end $$;

set role service_role;
do $$
declare
  v_org constant uuid := 'db000000-0000-4000-8000-000000000001';
  v_co constant uuid := 'dc000000-0000-4000-8000-000000000001';
  v_session uuid;
  v_build uuid;
  v_tests constant jsonb := '{"version":1,"items":[{"id":"discount","name":"Pushes for a discount","result":"missed","note":"Offered a discount your site doesn''t mention"}],"passed":0,"of":1,"skipped":0,"questions":["Do you ever discount or price match? Tell her what to say."],"inputTokens":12000,"outputTokens":900,"ms":18000}';
begin
  raise notice '== demo build tests: the column';
  v_session := public.open_demo_session(v_org, v_co, repeat('a', 64), now() + interval '2 hours', 'home');
  insert into public.demo_builds (organization_id, session_id, website, site_key, status, started_at, finished_at, card)
  values (v_org, v_session, 'https://northshoresnow.ca/', 'northshoresnow.ca', 'done', now(), now(), '{"version":1}'::jsonb)
  returning id into v_build;
  if (select tests from public.demo_builds where id = v_build) is not null then
    raise exception 'FAIL a new build has practice chats';
  end if;
  update public.demo_builds set tests = v_tests where id = v_build;
  if (select tests->>'of' from public.demo_builds where id = v_build) <> '1' then
    raise exception 'FAIL the practice chats were not stored as written';
  end if;
  update public.demo_builds set tests = null where id = v_build;
  raise notice 'ok   empty unless written; takes the stored score and can be cleared';

  begin
    update public.demo_builds set tests = '["not","an","object"]'::jsonb where id = v_build;
    raise exception 'FAIL an array was accepted';
  exception when check_violation then null;
  end;
  begin
    update public.demo_builds set tests = '"a string"'::jsonb where id = v_build;
    raise exception 'FAIL a string was accepted';
  exception when check_violation then null;
  end;
  begin
    -- Incompressible, so its stored size really is past the bound.
    update public.demo_builds
    set tests = jsonb_build_object('transcript', (select string_agg(md5(i::text), '') from generate_series(1, 1500) i))
    where id = v_build;
    raise exception 'FAIL something far larger than a score was accepted';
  exception when check_violation then null;
  end;
  raise notice 'ok   a non-object and an oversized value are refused';

  delete from public.demo_sessions where id = v_session;
end $$;
reset role;

do $$
begin
  delete from public.organizations where id = 'db000000-0000-4000-8000-000000000001';
  raise notice 'ok   cleaned up';
end $$;
