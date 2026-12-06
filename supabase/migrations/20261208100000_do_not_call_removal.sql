-- The do-not-call list in the app (docs/sales-calls.md → "The do-not-call list"): the owner can
-- see it, add a number and take one off. Taking a number off keeps the row as a record (who, when,
-- why) instead of deleting it; a removed number is callable again only with fresh consent. Adding
-- it back clears the removal. Who added a number by hand is kept too.
-- Additive; rollback: supabase/rollback/20261208100000_do_not_call_removal.down.sql.
alter table public.do_not_call add column if not exists added_by text check (added_by is null or char_length(added_by) <= 120);
alter table public.do_not_call add column if not exists removed_at timestamptz;
alter table public.do_not_call add column if not exists removed_by text check (removed_by is null or char_length(removed_by) <= 120);
alter table public.do_not_call add column if not exists removed_reason text check (removed_reason is null or char_length(removed_reason) <= 300);

create index if not exists do_not_call_company_idx on public.do_not_call (organization_id, company_id, created_at desc);
