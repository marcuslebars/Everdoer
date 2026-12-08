-- Rollback for 20261211100000_demo_builds.sql. Drops the preview builds (nothing else refers to
-- them; the sessions and their events stay). Turn the preview off first (unset
-- EVERDOER_LIVE_DEMO_BUILDS on the web service) so no request reaches the dropped table.
drop table if exists public.demo_builds;
