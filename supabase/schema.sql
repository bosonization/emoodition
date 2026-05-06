-- eMoodition manual-refresh Supabase schema
-- Run this file in Supabase Dashboard > SQL Editor for a fresh setup.
-- Enable Auth > Sign In / Providers > Anonymous Sign-Ins.

create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 18),
  kind text not null check (kind in ('default', 'custom', 'private')),
  passphrase_question text check (passphrase_question is null or char_length(passphrase_question) <= 40),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now()
);

create table if not exists public.room_secrets (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  passphrase_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 14),
  body text not null check (char_length(body) between 1 and 50),
  created_at timestamptz not null default now()
);

create table if not exists public.room_accesses (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 14),
  last_accessed_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index if not exists messages_room_created_at_idx
  on public.messages (room_id, created_at);

create index if not exists room_accesses_room_seen_idx
  on public.room_accesses (room_id, last_accessed_at);

create index if not exists room_accesses_seen_idx
  on public.room_accesses (last_accessed_at);

create index if not exists rooms_cleanup_idx
  on public.rooms (kind, created_at, last_active_at);

alter table public.rooms enable row level security;
alter table public.room_secrets enable row level security;
alter table public.messages enable row level security;
alter table public.room_accesses enable row level security;

drop policy if exists "rooms are readable by signed in users" on public.rooms;
create policy "rooms are readable by signed in users"
  on public.rooms
  for select
  to authenticated
  using (true);

drop policy if exists "messages are readable by signed in users" on public.messages;
create policy "messages are readable by signed in users"
  on public.messages
  for select
  to authenticated
  using (created_at >= now() - interval '24 hours');

drop policy if exists "room accesses are readable by signed in users" on public.room_accesses;
create policy "room accesses are readable by signed in users"
  on public.room_accesses
  for select
  to authenticated
  using (last_accessed_at >= now() - interval '3 hours');

grant usage on schema public to anon, authenticated;
grant select on public.rooms to authenticated;
grant select on public.messages to authenticated;
grant select on public.room_accesses to authenticated;

revoke all on public.room_secrets from anon, authenticated;

insert into public.rooms (id, name, kind, passphrase_question, created_at, last_active_at)
values
  ('00000000-0000-0000-0000-000000000001', 'General', 'default', null, now(), now()),
  ('00000000-0000-0000-0000-000000000002', 'Chill', 'default', null, now(), now()),
  ('00000000-0000-0000-0000-000000000003', 'Study', 'default', null, now(), now()),
  ('00000000-0000-0000-0000-000000000004', 'Game', 'default', null, now(), now()),
  ('00000000-0000-0000-0000-000000000005', 'Random', 'default', null, now(), now())
on conflict (id) do update
set name = excluded.name,
    kind = excluded.kind;

-- Realtime is intentionally not used in this version.
-- Cleanup jobs:
-- - messages older than 24 hours are deleted
-- - custom/private rooms are deleted after 24 hours
-- - custom/private rooms are deleted if they have not been accessed for 3 hours
create extension if not exists pg_cron with schema extensions;

do $$
begin
  perform cron.unschedule('emoodition-delete-old-messages');
exception when others then null;
end $$;

select cron.schedule(
  'emoodition-delete-old-messages',
  '*/10 * * * *',
  $$
    delete from public.messages
    where created_at < now() - interval '24 hours';
  $$
);

do $$
begin
  perform cron.unschedule('emoodition-clean-empty-rooms');
exception when others then null;
end $$;

do $$
begin
  perform cron.unschedule('emoodition-clean-expired-rooms');
exception when others then null;
end $$;

select cron.schedule(
  'emoodition-clean-expired-rooms',
  '*/10 * * * *',
  $$
    delete from public.room_accesses
    where last_accessed_at < now() - interval '3 hours';

    delete from public.rooms r
    where r.kind in ('custom', 'private')
      and (
        r.created_at < now() - interval '24 hours'
        or r.last_active_at < now() - interval '3 hours'
      );
  $$
);
