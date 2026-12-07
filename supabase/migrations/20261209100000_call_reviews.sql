-- Reviewing every real call (docs/call-reviews.md): after a call, Claude reads the transcript and
-- grades it like the voice tests do (did the AI make anything up, help the caller, follow
-- through, end well), with a score, the issues, and one fix. The owner sees the calls that need a
-- look in Your AI and gets one Monday text when there were any. One row per call; written only by
-- the server (service role); org members may read their own rows.
-- Additive; rollback: supabase/rollback/20261209100000_call_reviews.down.sql.
create table if not exists public.call_reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  call_id text not null check (char_length(call_id) between 1 and 200),
  direction text check (direction is null or direction in ('inbound', 'outbound')),
  contact_id uuid references public.contacts (id) on delete set null,
  caller_phone_last10 text check (caller_phone_last10 is null or caller_phone_last10 ~ '^[0-9]{10}$'),
  call_started_at timestamptz,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed', 'skipped')),
  score smallint check (score is null or score between 1 and 5),
  verdict text check (verdict is null or verdict in ('good', 'needs_attention', 'bad')),
  outcome text check (outcome is null or char_length(outcome) <= 40),
  summary text check (summary is null or char_length(summary) <= 400),
  issues jsonb not null default '[]'::jsonb,
  fix text check (fix is null or char_length(fix) <= 400),
  model text check (model is null or char_length(model) <= 80),
  error text check (error is null or char_length(error) <= 300),
  notified_at timestamptz,
  dismissed_at timestamptz,
  dismissed_by text check (dismissed_by is null or char_length(dismissed_by) <= 120),
  created_at timestamptz not null default timezone('utc', now()),
  reviewed_at timestamptz,
  unique (organization_id, call_id)
);

create index if not exists call_reviews_company_idx on public.call_reviews (organization_id, company_id, created_at desc);
create index if not exists call_reviews_flagged_idx on public.call_reviews (company_id, created_at desc) where verdict in ('needs_attention', 'bad') and dismissed_at is null;

alter table public.call_reviews enable row level security;

drop policy if exists "call_reviews_members_select" on public.call_reviews;
create policy "call_reviews_members_select"
  on public.call_reviews for select
  using (public.is_organization_member(organization_id));
-- No insert/update/delete policies: written only by the server (service role).

comment on table public.call_reviews is
  'Claude''s review of each real AI call: score, verdict, issues and one fix; flagged ones shown to the owner.';
