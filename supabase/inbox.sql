-- StashCall forwarded booking emails. Paste this whole file into the
-- Supabase SQL editor once, after schema.sql (Project → SQL Editor →
-- New query → Run). Safe to run again.
--
-- Each household gets a private code that goes in its forwarding address.
-- The inbound-email function files each forwarded email under the household
-- with that code. Only the household's members can read or remove them.
-- Each is removed once its booking is saved, or after 30 days.

alter table public.households add column if not exists inbox_code text unique;

create table if not exists public.inbox (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  received_at timestamptz not null default now(),
  sender text,
  subject text,
  body text,
  -- [{ name, path, type }]: files in the tickets bucket, under the household's folder.
  attachments jsonb not null default '[]'::jsonb
);
-- Bookings the sender marked up for mail apps (schema.org), read by the function.
alter table public.inbox add column if not exists bookings jsonb;
create index if not exists inbox_by_household on public.inbox (household_id, received_at);

alter table public.inbox enable row level security;

-- Only the function adds emails (it uses the service key, which skips
-- these policies). Members can read them and remove them, which the app
-- does once a booking is saved.
drop policy if exists "members read their inbox" on public.inbox;
create policy "members read their inbox" on public.inbox for select using (public.is_member(household_id));
drop policy if exists "members clear their inbox" on public.inbox;
create policy "members clear their inbox" on public.inbox for delete using (public.is_member(household_id));

grant select, delete on public.inbox to authenticated;

-- The household's forwarding code, made the first time a member asks.
-- Lower case letters and digits, 10 long: hard to guess, easy to type.
create or replace function public.inbox_code(h uuid) returns text
  language plpgsql security definer set search_path = public as $$
declare code text;
begin
  if not public.is_member(h) then raise exception 'not a member'; end if;
  select inbox_code into code from households where id = h;
  if code is not null then return code; end if;
  loop
    code := '';
    for i in 1..10 loop
      code := code || substr('abcdefghjkmnpqrstuvwxyz23456789', 1 + floor(random() * 31)::int, 1);
    end loop;
    begin
      update households set inbox_code = code where id = h and inbox_code is null;
      exit;
    exception when unique_violation then
      null; -- Someone else has that code: pick another.
    end;
  end loop;
  select inbox_code into code from households where id = h;
  return code;
end $$;

grant execute on function public.inbox_code(uuid) to authenticated;

-- New emails show on the phones within seconds.
do $$ begin
  alter publication supabase_realtime add table public.inbox;
exception when duplicate_object then null; end $$;
