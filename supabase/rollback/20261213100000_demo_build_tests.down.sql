-- Rollback for 20261213100000_demo_build_tests.sql. Unset EVERDOER_LIVE_DEMO_TESTS first.
alter table public.demo_builds drop constraint if exists demo_builds_tests_size;
alter table public.demo_builds drop column if exists tests;
