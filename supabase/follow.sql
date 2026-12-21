-- StashCall: let someone follow a trip without joining the family.
-- Paste this whole file into the Supabase SQL editor once (after schema.sql)
-- and press Run. Safe to run again.
--
-- A family member makes a follow code for one trip. Whoever has the code
-- (the person picking them up) sees that trip's flights, its live flight
-- status, and the travellers' first names and travel-day updates ("Through
-- security", "Landed"). Nothing else: no items, photos, passports, booking
-- references, PNRs, hotels or home pins. Deleting the code stops it.

create table if not exists public.follows (
  code text primary key,
  household_id uuid not null references public.households on delete cascade,
  trip_id text not null,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (household_id, trip_id)
);

alter table public.follows enable row level security;

drop policy if exists "members see their follow codes" on public.follows;
create policy "members see their follow codes" on public.follows for select using (public.is_member(household_id));
drop policy if exists "members stop follow codes" on public.follows;
create policy "members stop follow codes" on public.follows for delete using (public.is_member(household_id));

grant select, delete on public.follows to authenticated;

-- The follow code for one of your household's trips: the same code each
-- time, made the first time it's asked for.
create or replace function public.create_follow(h uuid, trip text) returns text
  language plpgsql security definer set search_path = public as $$
declare
  c text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if not public.is_member(h) then raise exception 'not in this household'; end if;
  select code into c from follows where household_id = h and trip_id = trip;
  if c is not null then return c; end if;
  loop
    c := '';
    -- No 0/O or 1/I, so the code is easy to read out.
    for i in 1..8 loop
      c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1);
    end loop;
    begin
      insert into follows (code, household_id, trip_id) values (c, h, trip);
      return c;
    exception when unique_violation then
      -- The same code twice (very unlikely), or a second phone made one at the same moment.
      select code into c from follows where household_id = h and trip_id = trip;
      if c is not null then return c; end if;
    end;
  end loop;
end $$;

-- What a follower sees, or null when the code is wrong or was stopped.
create or replace function public.followed_trip(follow_code text) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare
  f follows;
  t jsonb;
  ppl jsonb;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into f from follows where code = upper(trim(follow_code));
  if not found then return null; end if;
  select data into t from records
    where household_id = f.household_id and kind = 'trip' and id = f.trip_id and not deleted;
  if t is null then return null; end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', r.data->'id', 'name', r.data->'name', 'child', r.data->'child', 'status', r.data->'status'))), '[]'::jsonb)
    into ppl
    from records r
    where r.household_id = f.household_id and r.kind = 'person' and not r.deleted
      and (jsonb_typeof(t->'travellerIds') is distinct from 'array' or t->'travellerIds' ? r.id);
  return jsonb_build_object(
    'trip', jsonb_strip_nulls(jsonb_build_object(
      'id', t->'id',
      'name', t->'name',
      'flight', t->'flight',
      'returnFlight', t->'returnFlight',
      'stops', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', s->'id', 'flight', s->'flight', 'train', (s->'train') - 'pnr')))
                from jsonb_array_elements(case when jsonb_typeof(t->'stops') = 'array' then t->'stops' else '[]'::jsonb end) s),
      'personFlights', t->'personFlights',
      'travellerIds', t->'travellerIds',
      'live', t->'live',
      'createdAt', t->'createdAt')),
    'people', ppl);
end $$;

grant execute on function public.create_follow(uuid, text) to authenticated;
grant execute on function public.followed_trip(text) to authenticated;
