-- Rollback for 20261230100000_sales_call_customer_callback.sql. Call backs that are still queued
-- are cancelled first (the old constraint would reject their reason); finished ones are re-labelled
-- as owner_request so their history stays.
update public.sales_calls set status = 'cancelled' where reason = 'customer_callback' and status = 'scheduled';
update public.sales_calls set reason = 'owner_request' where reason = 'customer_callback';
alter table public.sales_calls drop constraint if exists sales_calls_reason_check;
alter table public.sales_calls
  add constraint sales_calls_reason_check check (reason in ('speed_to_lead', 'owner_request', 'quote_follow_up'));
