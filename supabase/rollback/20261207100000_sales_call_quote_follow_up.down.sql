-- Rollback for 20261207100000_sales_call_quote_follow_up.sql. Quote follow-up rows are removed
-- first (the old reason check doesn't allow them).
drop index if exists public.sales_calls_quote_idx;
drop index if exists public.sales_calls_quote_follow_up_idx;
delete from public.sales_calls where reason = 'quote_follow_up';
alter table public.sales_calls drop column if exists quote_id;
alter table public.sales_calls drop constraint if exists sales_calls_reason_check;
alter table public.sales_calls add constraint sales_calls_reason_check check (reason in ('speed_to_lead', 'owner_request'));
