-- StashCall: nobody joins a family until someone in it says yes.
-- Paste this whole file into the Supabase SQL editor once (after schema.sql
-- and follow.sql) and press Run. Safe to run again.
--
-- An invite code used to let its holder straight in. Now it only lets them
-- ask: the phones already in the family see "Priya wants to join" and choose
-- Approve or Decline. Until then the person asking can read nothing, not
-- even the family's name. Anyone in the family can also remove a phone,
-- which ends its access at once and changes the invite code.
--
-- If you ever run schema.sql again, run this file again after it.

-- Which of the family's people a phone belongs to, so the list of phones can
-- show names. Unset for phones on builds from before this.
alter table public.members add column if not exists person_id text;

create table if not exists public.join_requests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  user_id uuid not null default auth.uid(),
  name text not null,
  declined boolean not null default false,
  asked_at timestamptz not null default now(),
  unique (household_id, user_id)
);

alter table public.join_requests enable row level security;

-- Only the family reads its requests, and only the functions below write them.
drop policy if exists "members see who is asking" on public.join_requests;
create policy "members see who is asking" on public.join_requests for select using (public.is_member(household_id));
revoke all on public.join_requests from anon, authenticated;
grant select on public.join_requests to authenticated;

create or replace function public.new_code() returns text
  language plpgsql volatile set search_path = public as $$
declare c text := '';
begin
  -- No 0/O or 1/I, so the code is easy to read out.
  for i in 1..8 loop
    c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1);
  end loop;
  return c;
end $$;

-- Ask to join with an invite code. Returns {"status": "joined", "household",
-- "person"} for a phone already in, {"status": "waiting"}, or null for a
-- wrong code. Asking again after a no puts the question again.
create or replace function public.request_join(code text, who text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  h uuid;
  m members;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if coalesce(trim(who), '') = '' then raise exception 'Say who you are first.'; end if;
  select households.id into h from households where invite_code = upper(trim(code));
  if h is null then return null; end if;
  select * into m from members where household_id = h and user_id = auth.uid();
  if found then return jsonb_build_object('status', 'joined', 'household', h, 'person', m.person_id); end if;
  insert into join_requests (household_id, user_id, name) values (h, auth.uid(), left(trim(who), 40))
    on conflict (household_id, user_id) do update set name = excluded.name, declined = false, asked_at = now();
  return jsonb_build_object('status', 'waiting', 'household', h);
end $$;

-- How a request stands: joined, waiting, declined, or gone (taken back).
create or replace function public.join_answer(h uuid) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare
  m members;
  r join_requests;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into m from members where household_id = h and user_id = auth.uid();
  if found then
    return jsonb_build_object('status', 'joined', 'household', h, 'person', m.person_id,
      'code', (select invite_code from households where households.id = h));
  end if;
  select * into r from join_requests where household_id = h and user_id = auth.uid();
  if not found then return jsonb_build_object('status', 'gone'); end if;
  return jsonb_build_object('status', case when r.declined then 'declined' else 'waiting' end);
end $$;

-- Take your own request back.
create or replace function public.cancel_join(h uuid) returns void
  language sql security definer set search_path = public as $$
  delete from join_requests where household_id = h and user_id = auth.uid();
$$;

-- Someone in the family says yes or no. `person` is who they are in the
-- family's list, or null when they're new to it. False when the request has
-- gone or was already answered.
create or replace function public.answer_join(request uuid, ok boolean, person text default null) returns boolean
  language plpgsql security definer set search_path = public as $$
declare r join_requests;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into r from join_requests where id = request and not declined for update;
  if not found or not public.is_member(r.household_id) then return false; end if;
  if ok then
    insert into members (household_id, user_id, person_id) values (r.household_id, r.user_id, person)
      on conflict (household_id, user_id) do nothing;
    delete from join_requests where id = r.id;
  else
    update join_requests set declined = true where id = r.id;
  end if;
  return true;
end $$;

-- Which of the family's people the asking phone belongs to.
create or replace function public.this_is_me(h uuid, person text) returns void
  language sql security definer set search_path = public as $$
  update members set person_id = person where household_id = h and user_id = auth.uid();
$$;

-- The phones in the family, who is asking to join, and the invite code as it
-- is now. Null when the asking phone isn't in the family (any more).
create or replace function public.family_door(h uuid) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(h) then return null; end if;
  return jsonb_build_object(
    'code', (select invite_code from households where households.id = h),
    'phones', (select coalesce(jsonb_agg(jsonb_build_object(
        'user', m.user_id, 'person', m.person_id, 'joined', m.joined_at, 'me', m.user_id = auth.uid()) order by m.joined_at), '[]'::jsonb)
      from members m where m.household_id = h),
    'asking', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'name', r.name, 'asked', r.asked_at) order by r.asked_at), '[]'::jsonb)
      from join_requests r where r.household_id = h and not r.declined));
end $$;

-- Take a phone out of the family. Its access ends now, follow codes it made
-- stop, and the invite code changes. Leaving yourself is done by the app.
create or replace function public.remove_phone(h uuid, phone uuid) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if not public.is_member(h) then raise exception 'not in this household'; end if;
  if phone = auth.uid() then raise exception 'Use Stop sharing on this phone instead.'; end if;
  delete from members where household_id = h and user_id = phone;
  delete from follows where household_id = h and created_by = phone;
  update households set invite_code = public.new_code() where households.id = h;
end $$;

-- What builds from before this call. It can't ask, so it no longer lets
-- anyone in: a phone already in the family is told so, others to update.
create or replace function public.join_household(code text) returns uuid
  language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select households.id into h from households where invite_code = upper(trim(code));
  if h is null then return null; end if;
  if public.is_member(h) then return h; end if;
  raise exception 'Families now approve who joins. Update StashCall, then use your code again.';
end $$;

revoke execute on function public.new_code() from public, anon, authenticated;
revoke execute on function public.request_join(text, text), public.join_answer(uuid), public.cancel_join(uuid),
  public.answer_join(uuid, boolean, text), public.this_is_me(uuid, text), public.family_door(uuid),
  public.remove_phone(uuid, uuid) from public, anon;
grant execute on function public.request_join(text, text), public.join_answer(uuid), public.cancel_join(uuid),
  public.answer_join(uuid, boolean, text), public.this_is_me(uuid, text), public.family_door(uuid),
  public.remove_phone(uuid, uuid) to authenticated;

-- So "wants to join" shows within seconds on phones with the app open.
do $$ begin
  alter publication supabase_realtime add table public.join_requests;
exception when duplicate_object then null; end $$;
