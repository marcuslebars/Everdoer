-- Rollback for 20261208100000_do_not_call_removal.sql. Rows taken off the list are deleted first,
-- so the old code (which doesn't know about removed_at) doesn't treat them as still listed.
delete from public.do_not_call where removed_at is not null;
drop index if exists public.do_not_call_company_idx;
alter table public.do_not_call drop column if exists removed_reason;
alter table public.do_not_call drop column if exists removed_by;
alter table public.do_not_call drop column if exists removed_at;
alter table public.do_not_call drop column if exists added_by;
