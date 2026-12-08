-- Rollback for 20261210100000_demo_sessions.sql. Drops the live demo sessions and their events
-- (nothing else refers to them). Turn the feature off first (unset EVERDOER_LIVE_DEMO_ENABLED on
-- the web service) so no request reaches the dropped functions.
drop function if exists public.end_demo_session(uuid, text);
drop function if exists public.open_demo_session(uuid, uuid, text, timestamptz, text);
drop function if exists public.append_demo_session_event(uuid, text, jsonb, integer);
drop table if exists public.demo_session_events;
drop table if exists public.demo_sessions;
