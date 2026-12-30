-- A call back the customer asked for (docs/sales-calls.md → "Call backs they ask for"): on a
-- sales or demo call someone says "call me back Tuesday at three", the assistant books it with
-- its schedule_callback tool, and when that call ends a new call is queued for that time. Same
-- queue, consent, do-not-call list and caps as every sales call; a new reason so the call opens
-- with "calling back as you asked" and is dialled at the time they named. Additive; rollback:
-- supabase/rollback/20261230100000_sales_call_customer_callback.down.sql.
alter table public.sales_calls drop constraint if exists sales_calls_reason_check;
alter table public.sales_calls
  add constraint sales_calls_reason_check check (reason in ('speed_to_lead', 'owner_request', 'quote_follow_up', 'customer_callback'));
