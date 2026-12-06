-- Live owner check-in from a call (docs/front-desk-ai.md → "Asking the owner during a call").
-- The phone agent texts the owner a caller's question ("can you do Saturday?") while the caller
-- holds; the owner's text reply is captured here and the agent tells the caller. One row per
-- question. Written and read only by the app server (service role); org members may read their
-- own rows. Additive only; rollback: supabase/rollback/20261206100000_voice_owner_questions.down.sql.
create table if not exists public.voice_owner_questions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  call_id text not null check (char_length(call_id) between 1 and 200),
  owner_phone_last10 text not null check (owner_phone_last10 ~ '^[0-9]{10}$'),
  caller_phone text check (caller_phone is null or char_length(caller_phone) <= 30),
  caller_name text check (caller_name is null or char_length(caller_name) <= 80),
  question text not null check (char_length(question) between 1 and 300),
  status text not null default 'waiting' check (status in ('waiting', 'answered', 'not_sent', 'expired')),
  answer text check (answer is null or char_length(answer) <= 600),
  answered_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now())
);

-- The owner's reply finds the newest waiting question for their phone.
create index if not exists voice_owner_questions_waiting_idx
  on public.voice_owner_questions (owner_phone_last10, created_at desc)
  where status = 'waiting';
create index if not exists voice_owner_questions_call_idx on public.voice_owner_questions (call_id, created_at desc);

alter table public.voice_owner_questions enable row level security;

drop policy if exists "voice_owner_questions_members_select" on public.voice_owner_questions;
create policy "voice_owner_questions_members_select"
  on public.voice_owner_questions for select
  using (public.is_organization_member(organization_id));
-- No insert/update/delete policies: written only by the server (service role).

comment on table public.voice_owner_questions is
  'A caller''s question texted to the owner during a live call (ask_owner) and the owner''s reply, which the phone agent relays.';
