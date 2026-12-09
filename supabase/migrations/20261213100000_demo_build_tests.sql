-- Live demo: a build's practice chats (docs/live-demo.md → "Practice chats").
--
-- After a preview build writes the receptionist, up to ten short practice chats are run against
-- her and marked. The result (each chat's name, passed or missed, one line; the score; the
-- questions for the owner; tokens and time) is kept with the build, so the same site built again
-- within a few minutes shows it again instead of paying for it twice, and so the purchase flow
-- can read it later.
--
-- One nullable column on demo_builds. No new privilege: the table stays service-role only.
-- Safe to re-run. Nothing reads or writes it until EVERDOER_LIVE_DEMO_TESTS=1.

alter table public.demo_builds
  add column if not exists tests jsonb;

comment on column public.demo_builds.tests is
  'The build''s practice chats as practice.ts wrote them ({version, items, passed, of, skipped, questions, inputTokens, outputTokens, ms}). Null = none were run.';

-- A handful of short lines per chat: far under this. A bound, so a bug can't store a transcript here.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'demo_builds_tests_size' and conrelid = 'public.demo_builds'::regclass) then
    alter table public.demo_builds
      add constraint demo_builds_tests_size check (tests is null or (jsonb_typeof(tests) = 'object' and pg_column_size(tests) <= 16000));
  end if;
end $$;
