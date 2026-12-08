-- AI staff: OUTREACH, the `prospector` role (docs/outreach.md; docs/ai-staff.md → "Outreach").
-- Cold email to business prospects, pilot only. This migration is the whole data model; the code
-- that fills it arrives in Tasks 31 to 35 (import + proof, drafts + the owner's Y, sending,
-- replies, the scorecard).
--
-- 1. outreach_campaigns: one open campaign per company (audience, offer, why it is relevant).
-- 2. outreach_prospects: one business per row; the address must be PROVEN published on the
--    business's own site before the row can leave new / checking / skipped (table check).
-- 3. outreach_messages: every drafted, sent and received email; at most three outbound steps.
-- 4. outreach_suppressions: addresses and domains a company must never email again.
-- 5. outreach_sweep_claims: once-per-slot claims for the role's sweeps (service role only).
--
-- Prospects are NOT contacts: nothing here touches public.contacts until a prospect replies with
-- interest and lead intake files it. Settings live in companies.ai_settings.outreach.
-- Additive and re-runnable. Owners and admins READ their own org's rows; every write goes through
-- the server (service role). Nothing here is client-writable.
-- Rollback: supabase/rollback/20261211100000_staff_prospector.down.sql

-- ── Campaigns ───────────────────────────────────────────────────────────────────────
create table if not exists public.outreach_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  status text not null default 'active' check (status in ('active', 'paused', 'stopped')),
  -- Who is being written to, what is offered, and one line on why the offer fits the
  -- recipient's job (the relevance the published-address basis depends on).
  audience text not null check (char_length(audience) between 1 and 200),
  offer text not null check (char_length(offer) between 1 and 400),
  relevance_note text not null check (char_length(relevance_note) between 1 and 300),
  -- The real person the mail is from (the owner). Required before anything is drafted.
  sender_name text check (sender_name is null or char_length(sender_name) between 1 and 80),
  -- The cold-email vendor and its id for this campaign: both null until Task 33 attaches one.
  provider text check (provider is null or char_length(provider) between 1 and 40),
  provider_campaign_id text check (provider_campaign_id is null or char_length(provider_campaign_id) between 1 and 100),
  provider_meta jsonb not null default '{}'::jsonb,
  -- Caps and hours captured when sending starts: { dailyCaps, startHour, endHour, days }.
  send_window jsonb not null default '{}'::jsonb,
  sending_started_at timestamptz,
  paused_at timestamptz,
  pause_reason text check (pause_reason is null or char_length(pause_reason) <= 60),
  pause_notified_at timestamptz,
  -- Sending on hold (owner paused all texts, company paused or archived, role off).
  held_since timestamptz,
  hold_reason text check (hold_reason is null or char_length(hold_reason) <= 60),
  hold_notified_at timestamptz,
  created_by text not null default 'operator' check (char_length(created_by) between 1 and 60),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (id, company_id),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade,
  constraint outreach_campaigns_provider_pair check ((provider is null) = (provider_campaign_id is null))
);
-- One open campaign per company (two imports can't race a second one in).
create unique index if not exists outreach_campaigns_one_open_idx
  on public.outreach_campaigns (company_id) where status in ('active', 'paused');
-- The vendor's webhook finds its tenant by the vendor's campaign id, so that id maps to ONE row.
create unique index if not exists outreach_campaigns_provider_idx
  on public.outreach_campaigns (provider, provider_campaign_id) where provider_campaign_id is not null;
create index if not exists outreach_campaigns_company_idx
  on public.outreach_campaigns (organization_id, company_id, created_at desc);

-- ── Prospects ───────────────────────────────────────────────────────────────────────
create table if not exists public.outreach_prospects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  campaign_id uuid not null,
  business_name text not null check (char_length(business_name) between 1 and 200),
  contact_name text check (contact_name is null or char_length(contact_name) <= 120),
  website text check (website is null or char_length(website) <= 500),
  website_host text check (website_host is null or (website_host = lower(website_host) and char_length(website_host) between 3 and 253)),
  city text check (city is null or char_length(city) <= 120),
  region text check (region is null or char_length(region) <= 120),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  -- Which list this business came from (the import's file name or label).
  source text check (source is null or char_length(source) <= 200),
  -- Found on the business's own site, never typed in, guessed or bought. Lower-case.
  email text check (email is null or (email = lower(email) and char_length(email) between 3 and 254 and position('@' in email) > 1)),
  -- Proof of publication: where and when the address was seen, a short excerpt around it, a
  -- hash of the page, and whether the page says not to send unsolicited email.
  proof_url text check (proof_url is null or char_length(proof_url) <= 1000),
  proof_found_at timestamptz,
  proof_excerpt text check (proof_excerpt is null or char_length(proof_excerpt) <= 300),
  proof_page_hash text check (proof_page_hash is null or char_length(proof_page_hash) <= 128),
  proof_no_contact_notice boolean,
  evidence_attempts integer not null default 0 check (evidence_attempts >= 0),
  evidence_checked_at timestamptz,
  status text not null default 'new'
    check (status in ('new', 'checking', 'ready', 'skipped', 'drafted', 'approved', 'pushing', 'pushed', 'failed', 'replied', 'bounced', 'suppressed', 'finished')),
  skip_reason text check (skip_reason is null or char_length(skip_reason) <= 60),
  claimed_at timestamptz,
  -- The owner's Y for the batch this prospect was drafted in.
  approval_id uuid references public.owner_approvals (id) on delete set null,
  approved_at timestamptz,
  pushed_at timestamptz,
  provider_lead_id text check (provider_lead_id is null or char_length(provider_lead_id) <= 100),
  push_error text check (push_error is null or char_length(push_error) <= 300),
  reply_class text
    check (reply_class is null or reply_class in ('interested', 'not_now', 'not_interested', 'wrong_person', 'other', 'stop', 'auto_reply')),
  replied_at timestamptz,
  follow_up_on date,
  -- Set only when the prospect replied with interest and lead intake filed them.
  contact_id uuid references public.contacts (id) on delete set null,
  lead_filed_at timestamptz,
  lead_approval_id uuid references public.owner_approvals (id) on delete set null,
  lead_verdict text check (lead_verdict is null or lead_verdict in ('good', 'not_a_lead')),
  lead_verdict_at timestamptz,
  owner_notified_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (id, company_id),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade,
  foreign key (campaign_id, company_id) references public.outreach_campaigns (id, company_id) on delete cascade,
  -- Published addresses only: a prospect can't be ready, drafted, approved or pushed without an
  -- address and the proof of where it was published.
  constraint outreach_prospects_proof_before_send
    check (status in ('new', 'checking', 'skipped') or (email is not null and proof_url is not null and proof_found_at is not null))
);
-- A business is a prospect of a company once, whichever campaign or spelling it arrives under.
create unique index if not exists outreach_prospects_email_idx
  on public.outreach_prospects (company_id, email) where email is not null;
create unique index if not exists outreach_prospects_host_idx
  on public.outreach_prospects (company_id, website_host) where website_host is not null;
create index if not exists outreach_prospects_queue_idx on public.outreach_prospects (campaign_id, status);
create index if not exists outreach_prospects_claimed_idx
  on public.outreach_prospects (claimed_at) where status in ('checking', 'pushing');
create index if not exists outreach_prospects_approval_idx
  on public.outreach_prospects (approval_id) where approval_id is not null;

-- ── Messages ────────────────────────────────────────────────────────────────────────
create table if not exists public.outreach_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  campaign_id uuid not null,
  prospect_id uuid not null,
  direction text not null check (direction in ('outbound', 'inbound')),
  -- 1 = the first email, 2 and 3 = the follow-ups. Three at most.
  step smallint check (step is null or step between 1 and 3),
  status text not null
    check (status in ('draft', 'approved', 'pushed', 'sent', 'cancelled', 'failed', 'bounced', 'received')),
  subject text check (subject is null or char_length(subject) <= 200),
  body text check (body is null or char_length(body) <= 20000),
  draft_source text check (draft_source is null or draft_source in ('model', 'template')),
  model text check (model is null or char_length(model) <= 80),
  from_address text check (from_address is null or char_length(from_address) <= 254),
  to_address text check (to_address is null or char_length(to_address) <= 254),
  -- The provider's own id for the webhook delivery that produced an inbound row (retries).
  provider_event_id text check (provider_event_id is null or char_length(provider_event_id) between 1 and 200),
  provider_message_id text check (provider_message_id is null or char_length(provider_message_id) <= 300),
  reply_class text
    check (reply_class is null or reply_class in ('interested', 'not_now', 'not_interested', 'wrong_person', 'other', 'stop', 'auto_reply')),
  classified_by text check (classified_by is null or classified_by in ('rule', 'model')),
  sent_at timestamptz,
  received_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade,
  foreign key (campaign_id, company_id) references public.outreach_campaigns (id, company_id) on delete cascade,
  foreign key (prospect_id, company_id) references public.outreach_prospects (id, company_id) on delete cascade,
  constraint outreach_messages_shape
    check ((direction = 'outbound' and step is not null and status <> 'received') or (direction = 'inbound' and step is null and status = 'received'))
);
-- One outbound row per prospect and step; one inbound row per provider event.
create unique index if not exists outreach_messages_step_idx
  on public.outreach_messages (prospect_id, step) where direction = 'outbound';
create unique index if not exists outreach_messages_event_idx
  on public.outreach_messages (company_id, provider_event_id) where provider_event_id is not null;
create index if not exists outreach_messages_prospect_idx on public.outreach_messages (prospect_id, created_at);
create index if not exists outreach_messages_sent_idx on public.outreach_messages (company_id, sent_at) where status = 'sent';

-- ── Suppressions (permanent: the code never deletes or expires a row) ───────────────
create table if not exists public.outreach_suppressions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  kind text not null check (kind in ('email', 'domain')),
  value text not null check (value = lower(value) and char_length(value) between 3 and 254),
  reason text not null
    check (reason in ('stop_request', 'not_interested', 'unsubscribe', 'bounce', 'complaint', 'owner', 'operator')),
  -- Kept when the prospect or its campaign is deleted: the suppression outlives both.
  prospect_id uuid references public.outreach_prospects (id) on delete set null,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default timezone('utc', now()),
  unique (company_id, kind, value),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade
);

-- ── Once-per-slot sweep claims (service role only) ──────────────────────────────────
create table if not exists public.outreach_sweep_claims (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  task text not null check (char_length(task) between 1 and 60),
  period_key text not null check (char_length(period_key) between 1 and 60),
  created_at timestamptz not null default timezone('utc', now()),
  primary key (company_id, task, period_key),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade
);

-- ── RLS + grants: owners and admins read; nobody writes from the browser ────────────
alter table public.outreach_campaigns enable row level security;
alter table public.outreach_prospects enable row level security;
alter table public.outreach_messages enable row level security;
alter table public.outreach_suppressions enable row level security;
alter table public.outreach_sweep_claims enable row level security;

drop policy if exists "outreach_campaigns_select" on public.outreach_campaigns;
create policy "outreach_campaigns_select" on public.outreach_campaigns
  for select using (public.is_organization_admin(organization_id));
drop policy if exists "outreach_prospects_select" on public.outreach_prospects;
create policy "outreach_prospects_select" on public.outreach_prospects
  for select using (public.is_organization_admin(organization_id));
drop policy if exists "outreach_messages_select" on public.outreach_messages;
create policy "outreach_messages_select" on public.outreach_messages
  for select using (public.is_organization_admin(organization_id));
drop policy if exists "outreach_suppressions_select" on public.outreach_suppressions;
create policy "outreach_suppressions_select" on public.outreach_suppressions
  for select using (public.is_organization_admin(organization_id));
-- No insert/update/delete policies anywhere, and no policy at all on the claims.

revoke insert, update, delete on public.outreach_campaigns, public.outreach_prospects, public.outreach_messages, public.outreach_suppressions from anon, authenticated;
revoke select on public.outreach_campaigns, public.outreach_prospects, public.outreach_messages, public.outreach_suppressions from anon;
revoke all on public.outreach_sweep_claims from anon, authenticated;
grant select on public.outreach_campaigns, public.outreach_prospects, public.outreach_messages, public.outreach_suppressions to authenticated;
grant all on public.outreach_campaigns, public.outreach_prospects, public.outreach_messages, public.outreach_suppressions, public.outreach_sweep_claims to service_role;

drop trigger if exists outreach_campaigns_set_updated_at on public.outreach_campaigns;
create trigger outreach_campaigns_set_updated_at before update on public.outreach_campaigns
  for each row execute procedure public.touch_updated_at();
drop trigger if exists outreach_prospects_set_updated_at on public.outreach_prospects;
create trigger outreach_prospects_set_updated_at before update on public.outreach_prospects
  for each row execute procedure public.touch_updated_at();
drop trigger if exists outreach_messages_set_updated_at on public.outreach_messages;
create trigger outreach_messages_set_updated_at before update on public.outreach_messages
  for each row execute procedure public.touch_updated_at();

comment on table public.outreach_campaigns is 'Outreach (pilot): one open cold-email campaign per company. Owners/admins read; service role writes.';
comment on table public.outreach_prospects is 'Outreach: businesses to email, with proof that the address is published on their own site. Not contacts. Owners/admins read; service role writes.';
comment on table public.outreach_messages is 'Outreach: every drafted, sent and received email (three outbound steps at most). Owners/admins read; service role writes.';
comment on table public.outreach_suppressions is 'Outreach: addresses and domains a company must never email again. Permanent. Owners/admins read; service role writes.';
comment on table public.outreach_sweep_claims is 'Outreach: once-per-slot claims for the role''s sweeps. Service role only.';
