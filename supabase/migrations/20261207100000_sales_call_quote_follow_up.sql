-- Quote follow-up calls (docs/sales-calls.md → "Quote follow-ups"): the AI calls a customer whose
-- quote has sat unanswered, to answer questions and help them book or pay the deposit. Same queue,
-- consent, do-not-call, calling hours and caps as every sales call; a new reason and the quote it's
-- about. Additive; rollback: supabase/rollback/20261207100000_sales_call_quote_follow_up.down.sql.
alter table public.sales_calls drop constraint if exists sales_calls_reason_check;
alter table public.sales_calls
  add constraint sales_calls_reason_check check (reason in ('speed_to_lead', 'owner_request', 'quote_follow_up'));

alter table public.sales_calls add column if not exists quote_id uuid references public.quotes (id) on delete set null;

-- One automatic follow-up per quote and attempt (the sweep can't queue it twice). A follow-up the
-- owner asks for (requested_by_*) isn't limited by this.
create unique index if not exists sales_calls_quote_follow_up_idx
  on public.sales_calls (quote_id, attempt)
  where reason = 'quote_follow_up' and quote_id is not null and requested_by_phone is null and requested_by_profile_id is null;
create index if not exists sales_calls_quote_idx on public.sales_calls (quote_id) where quote_id is not null;
