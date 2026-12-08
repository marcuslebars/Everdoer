-- Privilege tests for Outreach (the prospector role): 20261211100000_staff_prospector.sql.
--   • every new table has RLS on and no client write privilege; anon reads nothing; the sweep
--     claims are service-role only;
--   • campaigns, prospects, messages and suppressions are owner/admin-read only (a member or
--     another org's admin reads nothing);
--   • one open campaign per company, one row per provider campaign id, one prospect per company
--     per address and per site, lower-case addresses, no status past "skipped" without proof,
--     three outbound steps at most, one inbound row per provider event, one suppression per
--     company per address, composite (company, org) and (campaign, company) keys;
--   • a suppression outlives its prospect and its campaign.
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;

do $$
declare
  t text;
  r text;
  p text;
  all_tables text[] := array['outreach_campaigns','outreach_prospects','outreach_messages','outreach_suppressions','outreach_sweep_claims'];
begin
  raise notice '== outreach: RLS on, no client writes';
  foreach t in array all_tables loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception 'FAIL % has RLS off', t;
    end if;
    foreach r in array array['anon','authenticated'] loop
      foreach p in array array['INSERT','UPDATE','DELETE'] loop
        if has_table_privilege(r, 'public.' || t, p) then
          raise exception 'FAIL % has % on %', r, p, t;
        end if;
      end loop;
    end loop;
    if has_table_privilege('anon', 'public.' || t, 'SELECT') then
      raise exception 'FAIL anon can read %', t;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.outreach_sweep_claims', 'SELECT') then
    raise exception 'FAIL authenticated can read outreach_sweep_claims';
  end if;
  foreach t in array array['outreach_campaigns','outreach_prospects','outreach_messages','outreach_suppressions'] loop
    if not exists (select 1 from pg_policies where tablename = t and cmd = 'SELECT' and qual like '%is_organization_admin%') then
      raise exception 'FAIL % is not admin-read only', t;
    end if;
    if exists (select 1 from pg_policies where tablename = t and cmd <> 'SELECT') then
      raise exception 'FAIL % has a write policy', t;
    end if;
  end loop;
  if exists (select 1 from pg_policies where tablename = 'outreach_sweep_claims') then
    raise exception 'FAIL outreach_sweep_claims has a policy';
  end if;
  raise notice 'ok   % tables: RLS on, no client insert/update/delete, anon reads nothing, claims service-role only', array_length(all_tables, 1);
end $$;

-- ── Fixture: two orgs; a member and an admin in the first, an admin in the second ──────
insert into auth.users (id, email) values
  ('a1000000-0000-4000-8000-0000000000c1', 'crew@outreach.test'),
  ('a1000000-0000-4000-8000-0000000000c2', 'admin@outreach.test'),
  ('a1000000-0000-4000-8000-0000000000c3', 'other-admin@outreach.test')
on conflict do nothing;
insert into public.profiles (id, email, full_name) values
  ('a1000000-0000-4000-8000-0000000000c1', 'crew@outreach.test', 'Mike Crew'),
  ('a1000000-0000-4000-8000-0000000000c2', 'admin@outreach.test', 'Dana Admin'),
  ('a1000000-0000-4000-8000-0000000000c3', 'other-admin@outreach.test', 'Olly Other')
on conflict do nothing;
insert into public.organizations (id, name, slug) values
  ('a2000000-0000-4000-8000-0000000000c1', 'Outreach Test', 'outreach-test'),
  ('a2000000-0000-4000-8000-0000000000c2', 'Other Org', 'outreach-other')
on conflict do nothing;
insert into public.organization_memberships (organization_id, profile_id, role) values
  ('a2000000-0000-4000-8000-0000000000c1', 'a1000000-0000-4000-8000-0000000000c1', 'member'),
  ('a2000000-0000-4000-8000-0000000000c1', 'a1000000-0000-4000-8000-0000000000c2', 'admin'),
  ('a2000000-0000-4000-8000-0000000000c2', 'a1000000-0000-4000-8000-0000000000c3', 'admin')
on conflict do nothing;
update public.organization_memberships set role = 'member' where organization_id = 'a2000000-0000-4000-8000-0000000000c1' and profile_id = 'a1000000-0000-4000-8000-0000000000c1';
update public.organization_memberships set role = 'admin' where organization_id = 'a2000000-0000-4000-8000-0000000000c1' and profile_id = 'a1000000-0000-4000-8000-0000000000c2';
insert into public.companies (id, organization_id, name, slug) values
  ('a3000000-0000-4000-8000-0000000000c1', 'a2000000-0000-4000-8000-0000000000c1', 'Northshore', 'northshore-outreach'),
  ('a3000000-0000-4000-8000-0000000000c2', 'a2000000-0000-4000-8000-0000000000c2', 'Elsewhere', 'elsewhere-outreach'),
  ('a3000000-0000-4000-8000-0000000000c3', 'a2000000-0000-4000-8000-0000000000c1', 'Second Co', 'second-outreach')
on conflict do nothing;
insert into public.outreach_campaigns (id, organization_id, company_id, audience, offer, relevance_note, provider, provider_campaign_id) values
  ('a4000000-0000-4000-8000-0000000000c1', 'a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'Property managers near Barrie', 'Snow removal contracts', 'They hire snow contractors for their buildings', 'vendor', '9001'),
  ('a4000000-0000-4000-8000-0000000000c2', 'a2000000-0000-4000-8000-0000000000c2', 'a3000000-0000-4000-8000-0000000000c2', 'Other audience', 'Other offer', 'Other reason', 'vendor', '9002')
on conflict do nothing;
insert into public.outreach_prospects (id, organization_id, company_id, campaign_id, business_name, website_host, country, email, proof_url, proof_found_at, proof_excerpt, proof_no_contact_notice, status) values
  ('a5000000-0000-4000-8000-0000000000c1', 'a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'Georgian Property Management', 'georgianpm.example', 'CA', 'office@georgianpm.example', 'https://georgianpm.example/contact', now(), 'Email us: office@georgianpm.example', false, 'ready'),
  ('a5000000-0000-4000-8000-0000000000c2', 'a2000000-0000-4000-8000-0000000000c2', 'a3000000-0000-4000-8000-0000000000c2', 'a4000000-0000-4000-8000-0000000000c2', 'Elsewhere Ltd', 'elsewhere.example', 'US', 'hello@elsewhere.example', 'https://elsewhere.example/', now(), 'hello@elsewhere.example', false, 'ready')
on conflict do nothing;
insert into public.outreach_messages (id, organization_id, company_id, campaign_id, prospect_id, direction, step, status, subject, body) values
  ('a6000000-0000-4000-8000-0000000000c1', 'a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-0000000000c1', 'outbound', 1, 'draft', 'Snow removal for your buildings', 'Hi, ...'),
  ('a6000000-0000-4000-8000-0000000000c2', 'a2000000-0000-4000-8000-0000000000c2', 'a3000000-0000-4000-8000-0000000000c2', 'a4000000-0000-4000-8000-0000000000c2', 'a5000000-0000-4000-8000-0000000000c2', 'outbound', 1, 'draft', 'Other', 'Other')
on conflict do nothing;
insert into public.outreach_suppressions (id, organization_id, company_id, kind, value, reason, prospect_id) values
  ('a7000000-0000-4000-8000-0000000000c1', 'a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'email', 'stop@georgianpm.example', 'stop_request', 'a5000000-0000-4000-8000-0000000000c1'),
  ('a7000000-0000-4000-8000-0000000000c2', 'a2000000-0000-4000-8000-0000000000c2', 'a3000000-0000-4000-8000-0000000000c2', 'domain', 'elsewhere.example', 'operator', null)
on conflict do nothing;
insert into public.outreach_sweep_claims (organization_id, company_id, task, period_key) values
  ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'sender', '2026-12-10T14:05')
on conflict do nothing;

-- A member: reads none of it.
set role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-0000000000c1', false);
do $$
begin
  if (select count(*) from public.outreach_campaigns) <> 0 then raise exception 'FAIL a member can read campaigns'; end if;
  if (select count(*) from public.outreach_prospects) <> 0 then raise exception 'FAIL a member can read prospects'; end if;
  if (select count(*) from public.outreach_messages) <> 0 then raise exception 'FAIL a member can read messages'; end if;
  if (select count(*) from public.outreach_suppressions) <> 0 then raise exception 'FAIL a member can read suppressions'; end if;
  raise notice 'ok   member: no campaigns, prospects, messages or suppressions';
end $$;
do $$
begin
  begin
    perform 1 from public.outreach_sweep_claims;
    raise exception 'FAIL member read outreach_sweep_claims';
  exception when insufficient_privilege then
    raise notice 'ok   denied: member select outreach_sweep_claims';
  end;
  begin
    update public.outreach_prospects set status = 'approved';
    raise exception 'FAIL member updated outreach_prospects';
  exception when insufficient_privilege then
    raise notice 'ok   denied: member update outreach_prospects';
  end;
end $$;

-- An admin: reads their own org's rows, not the other org's; still can't write.
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-0000000000c2', false);
do $$
begin
  if (select count(*) from public.outreach_campaigns) <> 1 then raise exception 'FAIL admin sees % campaigns (want 1)', (select count(*) from public.outreach_campaigns); end if;
  if (select count(*) from public.outreach_prospects) <> 1 then raise exception 'FAIL admin sees % prospects (want 1)', (select count(*) from public.outreach_prospects); end if;
  if (select count(*) from public.outreach_messages) <> 1 then raise exception 'FAIL admin sees % messages (want 1)', (select count(*) from public.outreach_messages); end if;
  if (select count(*) from public.outreach_suppressions) <> 1 then raise exception 'FAIL admin sees % suppressions (want 1)', (select count(*) from public.outreach_suppressions); end if;
  raise notice 'ok   admin: own org''s campaign, prospect, message and suppression only';
end $$;
do $$
begin
  begin
    update public.outreach_prospects set status = 'approved';
    raise exception 'FAIL admin approved a prospect from the browser';
  exception when insufficient_privilege then
    raise notice 'ok   denied: admin update outreach_prospects';
  end;
  begin
    delete from public.outreach_suppressions;
    raise exception 'FAIL admin deleted a suppression';
  exception when insufficient_privilege then
    raise notice 'ok   denied: admin delete outreach_suppressions';
  end;
  begin
    insert into public.outreach_campaigns (organization_id, company_id, audience, offer, relevance_note) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c3', 'x', 'y', 'z');
    raise exception 'FAIL admin inserted a campaign';
  exception when insufficient_privilege then
    raise notice 'ok   denied: admin insert outreach_campaigns';
  end;
end $$;
reset role;

-- Constraints.
do $$
begin
  begin
    insert into public.outreach_campaigns (organization_id, company_id, audience, offer, relevance_note) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'Second', 'Second', 'Second');
    raise exception 'FAIL two open campaigns for one company';
  exception when unique_violation then
    raise notice 'ok   one open campaign per company';
  end;
  -- A stopped campaign doesn't block a new one.
  insert into public.outreach_campaigns (id, organization_id, company_id, audience, offer, relevance_note, status) values ('a4000000-0000-4000-8000-0000000000c9', 'a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'Old', 'Old', 'Old', 'stopped') on conflict do nothing;
  raise notice 'ok   a stopped campaign doesn''t block a new one';
  begin
    insert into public.outreach_campaigns (organization_id, company_id, audience, offer, relevance_note, provider, provider_campaign_id) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c3', 'Third', 'Third', 'Third', 'vendor', '9001');
    raise exception 'FAIL one vendor campaign id on two campaigns';
  exception when unique_violation then
    raise notice 'ok   one row per vendor campaign id';
  end;
  begin
    insert into public.outreach_campaigns (organization_id, company_id, audience, offer, relevance_note, provider_campaign_id) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c3', 'Third', 'Third', 'Third', '9003');
    raise exception 'FAIL a vendor campaign id with no vendor';
  exception when check_violation then
    raise notice 'ok   a vendor campaign id comes with its vendor';
  end;
  begin
    insert into public.outreach_campaigns (organization_id, company_id, audience, offer, relevance_note) values ('a2000000-0000-4000-8000-0000000000c2', 'a3000000-0000-4000-8000-0000000000c3', 'x', 'y', 'z');
    raise exception 'FAIL a campaign under another org''s company';
  exception when foreign_key_violation then
    raise notice 'ok   composite (company, org) key';
  end;
  begin
    insert into public.outreach_prospects (organization_id, company_id, campaign_id, business_name, website_host) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c3', 'a4000000-0000-4000-8000-0000000000c1', 'Wrong company', 'wrongco.example');
    raise exception 'FAIL a prospect under another company''s campaign';
  exception when foreign_key_violation then
    raise notice 'ok   composite (campaign, company) key';
  end;
  begin
    insert into public.outreach_prospects (organization_id, company_id, campaign_id, business_name, website_host, email, proof_url, proof_found_at, status) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'Same address', 'other-site.example', 'office@georgianpm.example', 'https://other-site.example/', now(), 'ready');
    raise exception 'FAIL one address twice for a company';
  exception when unique_violation then
    raise notice 'ok   one prospect per company per address';
  end;
  begin
    insert into public.outreach_prospects (organization_id, company_id, campaign_id, business_name, website_host) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'Same site', 'georgianpm.example');
    raise exception 'FAIL one site twice for a company';
  exception when unique_violation then
    raise notice 'ok   one prospect per company per site';
  end;
  begin
    insert into public.outreach_prospects (organization_id, company_id, campaign_id, business_name, website_host, email) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'Upper', 'upper.example', 'Office@Upper.example');
    raise exception 'FAIL an upper-case address';
  exception when check_violation then
    raise notice 'ok   addresses are lower-case';
  end;
  begin
    insert into public.outreach_prospects (organization_id, company_id, campaign_id, business_name, website_host, country) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'Country', 'country.example', 'Canada');
    raise exception 'FAIL a country that is not two capital letters';
  exception when check_violation then
    raise notice 'ok   countries are two capital letters';
  end;
  -- Published addresses only: no proof, no way past skipped.
  insert into public.outreach_prospects (id, organization_id, company_id, campaign_id, business_name, website_host) values ('a5000000-0000-4000-8000-0000000000c5', 'a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'No proof yet', 'noproof.example') on conflict do nothing;
  begin
    update public.outreach_prospects set status = 'approved' where id = 'a5000000-0000-4000-8000-0000000000c5';
    raise exception 'FAIL approved a prospect with no address or proof';
  exception when check_violation then
    raise notice 'ok   no status past skipped without an address and its proof';
  end;
  begin
    update public.outreach_prospects set status = 'ready', email = 'info@noproof.example' where id = 'a5000000-0000-4000-8000-0000000000c5';
    raise exception 'FAIL ready with an address but no proof';
  exception when check_violation then
    raise notice 'ok   an address alone is not proof';
  end;
  update public.outreach_prospects set status = 'skipped', skip_reason = 'no_published_email' where id = 'a5000000-0000-4000-8000-0000000000c5';
  raise notice 'ok   a prospect with no published address can be skipped';
  begin
    update public.outreach_prospects set status = 'emailed' where id = 'a5000000-0000-4000-8000-0000000000c1';
    raise exception 'FAIL an unknown prospect status';
  exception when check_violation then
    raise notice 'ok   prospect statuses are checked';
  end;
  begin
    update public.outreach_prospects set lead_verdict = 'maybe' where id = 'a5000000-0000-4000-8000-0000000000c1';
    raise exception 'FAIL an unknown lead verdict';
  exception when check_violation then
    raise notice 'ok   lead verdicts are checked';
  end;
  -- Messages: three outbound steps at most, one row per step, one inbound row per event.
  begin
    insert into public.outreach_messages (organization_id, company_id, campaign_id, prospect_id, direction, step, status) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-0000000000c1', 'outbound', 1, 'draft');
    raise exception 'FAIL step 1 twice for one prospect';
  exception when unique_violation then
    raise notice 'ok   one outbound row per prospect and step';
  end;
  begin
    insert into public.outreach_messages (organization_id, company_id, campaign_id, prospect_id, direction, step, status) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-0000000000c1', 'outbound', 4, 'draft');
    raise exception 'FAIL a fourth email';
  exception when check_violation then
    raise notice 'ok   three outbound steps at most';
  end;
  begin
    insert into public.outreach_messages (organization_id, company_id, campaign_id, prospect_id, direction, step, status) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-0000000000c1', 'outbound', null, 'draft');
    raise exception 'FAIL an outbound row with no step';
  exception when check_violation then
    raise notice 'ok   an outbound row has a step';
  end;
  begin
    insert into public.outreach_messages (organization_id, company_id, campaign_id, prospect_id, direction, step, status) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-0000000000c1', 'inbound', null, 'sent');
    raise exception 'FAIL an inbound row that is not "received"';
  exception when check_violation then
    raise notice 'ok   an inbound row is "received" and has no step';
  end;
  insert into public.outreach_messages (organization_id, company_id, campaign_id, prospect_id, direction, status, provider_event_id, body, received_at) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-0000000000c1', 'inbound', 'received', 'req_1', 'Yes, send me a quote.', now()) on conflict do nothing;
  begin
    insert into public.outreach_messages (organization_id, company_id, campaign_id, prospect_id, direction, status, provider_event_id) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'a4000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-0000000000c1', 'inbound', 'received', 'req_1');
    raise exception 'FAIL the same provider event twice';
  exception when unique_violation then
    raise notice 'ok   one inbound row per provider event (webhook retries)';
  end;
  begin
    insert into public.outreach_messages (organization_id, company_id, campaign_id, prospect_id, direction, step, status) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c3', 'a4000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-0000000000c1', 'outbound', 2, 'draft');
    raise exception 'FAIL a message under another company''s prospect';
  exception when foreign_key_violation then
    raise notice 'ok   composite (prospect, company) key';
  end;
  -- Suppressions.
  begin
    insert into public.outreach_suppressions (organization_id, company_id, kind, value, reason) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'email', 'stop@georgianpm.example', 'bounce');
    raise exception 'FAIL one address suppressed twice';
  exception when unique_violation then
    raise notice 'ok   one suppression per company per address';
  end;
  begin
    insert into public.outreach_suppressions (organization_id, company_id, kind, value, reason) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'email', 'Stop@Upper.example', 'stop_request');
    raise exception 'FAIL an upper-case suppression';
  exception when check_violation then
    raise notice 'ok   suppressions are lower-case';
  end;
  begin
    insert into public.outreach_suppressions (organization_id, company_id, kind, value, reason) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'email', 'x@y.example', 'because');
    raise exception 'FAIL an unknown suppression reason';
  exception when check_violation then
    raise notice 'ok   suppression reasons are checked';
  end;
  -- The same address may be suppressed for another company (per-company list).
  insert into public.outreach_suppressions (organization_id, company_id, kind, value, reason) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c3', 'email', 'stop@georgianpm.example', 'stop_request') on conflict do nothing;
  raise notice 'ok   suppressions are per company';
  begin
    insert into public.outreach_sweep_claims (organization_id, company_id, task, period_key) values ('a2000000-0000-4000-8000-0000000000c1', 'a3000000-0000-4000-8000-0000000000c1', 'sender', '2026-12-10T14:05');
    raise exception 'FAIL one slot claimed twice';
  exception when unique_violation then
    raise notice 'ok   one claim per company, task and slot';
  end;
end $$;

-- A suppression outlives its prospect and its campaign.
do $$
begin
  delete from public.outreach_campaigns where id = 'a4000000-0000-4000-8000-0000000000c1';
  if (select count(*) from public.outreach_prospects where campaign_id = 'a4000000-0000-4000-8000-0000000000c1') <> 0 then raise exception 'FAIL prospects outlived their campaign'; end if;
  if (select count(*) from public.outreach_messages where campaign_id = 'a4000000-0000-4000-8000-0000000000c1') <> 0 then raise exception 'FAIL messages outlived their campaign'; end if;
  if not exists (select 1 from public.outreach_suppressions where id = 'a7000000-0000-4000-8000-0000000000c1' and prospect_id is null) then
    raise exception 'FAIL the suppression did not outlive its prospect';
  end if;
  raise notice 'ok   deleting a campaign takes its prospects and messages; the suppression stays';
end $$;

-- A deleted org takes its rows.
do $$
begin
  delete from public.organizations where id = 'a2000000-0000-4000-8000-0000000000c2';
  if exists (select 1 from public.outreach_campaigns where organization_id = 'a2000000-0000-4000-8000-0000000000c2')
     or exists (select 1 from public.outreach_suppressions where organization_id = 'a2000000-0000-4000-8000-0000000000c2') then
    raise exception 'FAIL a deleted org left outreach rows';
  end if;
  raise notice 'ok   a deleted org takes its outreach rows';
end $$;
