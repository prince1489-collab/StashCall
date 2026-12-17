-- StashCall problem reports. Paste this whole file into the Supabase SQL
-- editor once (Project → SQL Editor → New query → Run). Safe to run again.
--
-- Phones that said yes to "Send problem reports" add a row here when the
-- app hits an error, closes unexpectedly, or reads a ticket. Rows hold no
-- names, ticket text, booking references or photos: only what went wrong,
-- the app version and phone type, and for readings which fields were found.
-- Phones can add rows but never read them; you read them in the Table
-- editor or with the views below.

create table if not exists public.problem_reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  -- When it happened on the phone (reports can be sent later).
  happened_at timestamptz,
  -- crash | error | unclean_exit | data_reset | reading | reading_checked
  kind text not null check (char_length(kind) <= 40),
  message text check (char_length(message) <= 2000),
  stack text check (char_length(stack) <= 8000),
  detail jsonb check (pg_column_size(detail) <= 4000),
  app_version text check (char_length(app_version) <= 40),
  platform text check (char_length(platform) <= 80),
  -- A random id per install, so ten reports from one phone read as one phone.
  install_id text check (char_length(install_id) <= 40)
);
create index if not exists problem_reports_by_time on public.problem_reports (created_at desc);

alter table public.problem_reports enable row level security;

drop policy if exists "phones add reports" on public.problem_reports;
create policy "phones add reports" on public.problem_reports
  for insert to anon, authenticated with check (true);
-- No select, update or delete policy: phones can't read reports back.

grant insert on public.problem_reports to anon, authenticated;

-- Crashes and errors, newest first, grouped by message.
create or replace view public.report_problems
with (security_invoker = true) as
select kind, message, count(*) as times, count(distinct install_id) as phones,
       max(created_at) as last_seen, max(app_version) as latest_version
from public.problem_reports
where kind in ('crash', 'error', 'unclean_exit', 'data_reset')
group by kind, message
order by last_seen desc;

-- How well tickets are read, by source, over the last 30 days.
-- found = a flight or hotel time was read; right = the person saved it unchanged.
create or replace view public.report_reading
with (security_invoker = true) as
select detail->>'source' as source,
       count(*) filter (where kind = 'reading') as read,
       count(*) filter (where kind = 'reading' and detail->>'outcome' = 'found') as found,
       count(*) filter (where kind = 'reading_checked') as checked,
       count(*) filter (where kind = 'reading_checked' and jsonb_array_length(detail->'changed') = 0) as right_first_time
from public.problem_reports
where kind in ('reading', 'reading_checked') and created_at > now() - interval '30 days'
group by 1
order by 2 desc;

revoke all on public.report_problems, public.report_reading from anon, authenticated;

-- Reports older than 12 months are deleted every night at 03:27 UTC
-- (the privacy policy promises this). pg_cron is already on if the inbox
-- clean-up from EMAIL-SETUP.md step 7 was set up; this turns it on if not.
create extension if not exists pg_cron with schema pg_catalog;
select cron.unschedule('stashcall-reports-cleanup')
where exists (select 1 from cron.job where jobname = 'stashcall-reports-cleanup');
select cron.schedule('stashcall-reports-cleanup', '27 3 * * *', $$
  delete from public.problem_reports where created_at < now() - interval '12 months';
$$);
