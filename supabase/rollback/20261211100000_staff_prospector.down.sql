-- Rollback for 20261211100000_staff_prospector.sql (Outreach, the prospector role). Drops only
-- what it added. owner_approvals rows of kinds outreach_batch / outreach_lead are left in place
-- (they're history); their executors are gone once the code is reverted. Contacts that lead
-- intake filed from an outreach reply are ordinary contacts and are not touched.
drop table if exists public.outreach_sweep_claims;
drop table if exists public.outreach_suppressions;
drop table if exists public.outreach_messages;
drop table if exists public.outreach_prospects;
drop table if exists public.outreach_campaigns;
