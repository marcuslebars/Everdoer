-- Rollback for 20261212100000_demo_session_call.sql. Deploy the previous code first (or switch
-- the live demo off): the column is read only while EVERDOER_LIVE_DEMO_ENABLED=1.
drop index if exists public.demo_sessions_sales_call_idx;
alter table public.demo_sessions drop column if exists sales_call_id;
