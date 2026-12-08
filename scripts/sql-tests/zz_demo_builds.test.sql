-- Privilege and behaviour tests for preview builds: 20261211100000_demo_builds.sql.
--   • RLS on, no policy, no table or column privilege for anon / authenticated (the drafted
--     prompt and the error detail are ours);
--   • one build at a time per session (a second queued / running build is refused by the
--     database), and the next one is accepted once the first is done or failed;
--   • the address never carries a query string or a fragment; status and failure are checked;
--   • a session from another org is refused (composite FK); a deleted session takes its builds;
--     a build that was reused keeps standing when its source goes.
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;

do $$
declare
  r text;
  p text;
begin
  raise notice '== demo builds: service role only';
  if not (select relrowsecurity from pg_class where oid = 'public.demo_builds'::regclass) then
    raise exception 'FAIL demo_builds has RLS off';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'demo_builds') then
    raise exception 'FAIL demo_builds has a policy (it should have none)';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      if has_table_privilege(r, 'public.demo_builds', p) then
        raise exception 'FAIL % has % on demo_builds', r, p;
      end if;
    end loop;
    if exists (
      select 1 from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'demo_builds' and grantee = r
    ) then
      raise exception 'FAIL % has a column grant on demo_builds', r;
    end if;
  end loop;
  if not has_table_privilege('service_role', 'public.demo_builds', 'UPDATE') then
    raise exception 'FAIL service_role cannot write demo_builds';
  end if;
  raise notice 'ok   RLS on, no policies, no table or column privilege for anon or authenticated';
end $$;

insert into auth.users (id, email) values
  ('d4000000-0000-4000-8000-000000000001', 'member@demo-builds.test')
on conflict do nothing;
insert into public.profiles (id, email, full_name) values
  ('d4000000-0000-4000-8000-000000000001', 'member@demo-builds.test', 'Demo Builds Member')
on conflict do nothing;
insert into public.organizations (id, name, slug) values
  ('d5000000-0000-4000-8000-000000000001', 'Demo Builds Test', 'demo-builds-test'),
  ('d5000000-0000-4000-8000-000000000002', 'Demo Builds Other', 'demo-builds-other')
on conflict do nothing;
insert into public.organization_memberships (organization_id, profile_id, role) values
  ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'owner')
on conflict do nothing;
insert into public.companies (id, organization_id, name, slug) values
  ('d6000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'Everdoer', 'demo-builds-everdoer'),
  ('d6000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000002', 'Other Co', 'demo-builds-other-co')
on conflict do nothing;

set role service_role;
do $$
declare
  v_org constant uuid := 'd5000000-0000-4000-8000-000000000001';
  v_co constant uuid := 'd6000000-0000-4000-8000-000000000001';
  v_session uuid;
  v_second uuid;
  v_other_session uuid;
  v_build uuid;
  v_reuse uuid;
begin
  raise notice '== demo builds: one at a time, checks, keys';
  v_session := public.open_demo_session(v_org, v_co, repeat('1', 64), now() + interval '2 hours', 'home');
  v_second := public.open_demo_session(v_org, v_co, repeat('2', 64), now() + interval '2 hours', 'home');
  v_other_session := public.open_demo_session('d5000000-0000-4000-8000-000000000002', 'd6000000-0000-4000-8000-000000000002', repeat('3', 64), now() + interval '2 hours', null);

  insert into public.demo_builds (organization_id, session_id, website, site_key)
  values (v_org, v_session, 'https://northshoresnow.ca/', 'northshoresnow.ca')
  returning id into v_build;
  if (select status || '/' || input_tokens || '/' || output_tokens from public.demo_builds where id = v_build) <> 'queued/0/0' then
    raise exception 'FAIL a new build is not queued with zero tokens';
  end if;

  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key)
    values (v_org, v_session, 'https://example.ca/', 'example.ca');
    raise exception 'FAIL a second build was accepted while one is queued';
  exception when unique_violation then null;
  end;
  update public.demo_builds set status = 'running', started_at = now() where id = v_build;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key)
    values (v_org, v_session, 'https://example.ca/', 'example.ca');
    raise exception 'FAIL a second build was accepted while one is running';
  exception when unique_violation then null;
  end;
  -- Another session is not held up by this one.
  insert into public.demo_builds (organization_id, session_id, website, site_key)
  values (v_org, v_second, 'https://northshoresnow.ca/', 'northshoresnow.ca');
  -- Finished: the session may build again (and again after a failure).
  update public.demo_builds set status = 'done', finished_at = now(), card = '{"version":1}'::jsonb where id = v_build;
  insert into public.demo_builds (organization_id, session_id, website, site_key, status, failure)
  values (v_org, v_session, 'https://example.ca/', 'example.ca', 'failed', 'unreachable');
  insert into public.demo_builds (organization_id, session_id, website, site_key, reused_from)
  values (v_org, v_session, 'https://northshoresnow.ca/', 'northshoresnow.ca', v_build)
  returning id into v_reuse;
  raise notice 'ok   one queued or running build per session; the next is accepted once it is done or failed';

  -- The second session's build is over, so the refusals below are the checks, not "one at a time".
  update public.demo_builds set status = 'failed', failure = 'timeout' where session_id = v_second;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key)
    values (v_org, v_second, 'https://example.ca/?email=a@b.c', 'example.ca');
    raise exception 'FAIL an address with a query string was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key)
    values (v_org, v_second, 'https://example.ca/page#top', 'example.ca');
    raise exception 'FAIL an address with a fragment was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key)
    values (v_org, v_second, 'https://example.ca/', 'Example.CA/x');
    raise exception 'FAIL a malformed site key was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key, status)
    values (v_org, v_second, 'https://example.ca/', 'example.ca', 'paused');
    raise exception 'FAIL an unknown status was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key, status, failure)
    values (v_org, v_second, 'https://example.ca/', 'example.ca', 'failed', 'It broke: see logs');
    raise exception 'FAIL a sentence was accepted as the failure code';
  exception when check_violation then null;
  end;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key, status, card)
    values (v_org, v_second, 'https://example.ca/', 'example.ca', 'done', '["not","a","card"]'::jsonb);
    raise exception 'FAIL a non-object card was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key, status, prompt)
    values (v_org, v_second, 'https://example.ca/', 'example.ca', 'done', repeat('x', 30001));
    raise exception 'FAIL a prompt over the limit was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.demo_builds (organization_id, session_id, website, site_key, status, input_tokens)
    values (v_org, v_second, 'https://example.ca/', 'example.ca', 'done', -1);
    raise exception 'FAIL a negative token count was accepted';
  exception when check_violation then null;
  end;
  begin
    -- Another org's session under this org: the composite FK refuses it.
    insert into public.demo_builds (organization_id, session_id, website, site_key)
    values (v_org, v_other_session, 'https://example.ca/', 'example.ca');
    raise exception 'FAIL a session from another org was accepted';
  exception when foreign_key_violation then null;
  end;
  raise notice 'ok   query string, fragment, site key, status, failure code, card shape, prompt length, token count and cross-org session all refused';

  -- The reused build stands when its source goes; a deleted session takes its builds.
  delete from public.demo_builds where id = v_build;
  if (select reused_from from public.demo_builds where id = v_reuse) is not null then
    raise exception 'FAIL a reused build still points at a deleted source';
  end if;
  delete from public.demo_sessions where id = v_session;
  if exists (select 1 from public.demo_builds where session_id = v_session) then
    raise exception 'FAIL a deleted session left its builds';
  end if;
  raise notice 'ok   a reused build outlives its source; a deleted session takes its builds';
end $$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000001', false);
do $$
begin
  begin
    perform 1 from public.demo_builds limit 1;
    raise exception 'FAIL an org owner could read demo_builds';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.demo_builds set status = 'done';
    raise exception 'FAIL an org owner could update demo_builds';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok   a signed-in owner of the org reads and writes nothing';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

set role anon;
do $$
begin
  begin
    perform 1 from public.demo_builds limit 1;
    raise exception 'FAIL anon could read demo_builds';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok   anon reads nothing';
end $$;
reset role;

do $$
begin
  delete from public.organizations where id in ('d5000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000002');
  if exists (select 1 from public.demo_builds where organization_id = 'd5000000-0000-4000-8000-000000000001') then
    raise exception 'FAIL a deleted org left demo builds';
  end if;
  delete from public.profiles where id = 'd4000000-0000-4000-8000-000000000001';
  delete from auth.users where id = 'd4000000-0000-4000-8000-000000000001';
  raise notice 'ok   a deleted org takes its builds';
end $$;
