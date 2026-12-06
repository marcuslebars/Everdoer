-- Rollback for 20261206100000_voice_owner_questions.sql (drops the live owner check-in questions).
drop table if exists public.voice_owner_questions;
