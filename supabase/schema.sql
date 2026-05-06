-- eMoodition Supabase schema
-- Run this file in Supabase Dashboard > SQL Editor.
-- After running, enable Auth > Sign In / Providers > Anonymous Sign-Ins.

create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 18),
  kind text not null check (kind in ('default', 'custom', 'private')),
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

create table if not exists public.room_sessions (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 14),
  last_seen_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index if not exists messages_room_created_at_idx
  on public.messages (room_id, created_at);

create index if not exists room_sessions_room_seen_idx
  on public.room_sessions (room_id, last_seen_at);

create index if not exists room_sessions_seen_idx
  on public.room_sessions (last_seen_at);

alter table public.rooms enable row level security;
alter table public.room_secrets enable row level security;
alter table public.messages enable row level security;
alter table public.room_sessions enable row level security;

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

drop policy if exists "room sessions are readable by signed in users" on public.room_sessions;
create policy "room sessions are readable by signed in users"
  on public.room_sessions
  for select
  to authenticated
  using (last_seen_at >= now() - interval '2 minutes');

-- No client-side INSERT/UPDATE/DELETE policy is created.
-- Writes go through Next.js API Routes using SUPABASE_SERVICE_ROLE_KEY.

grant usage on schema public to anon, authenticated;
grant select on public.rooms to authenticated;
grant select on public.messages to authenticated;
grant select on public.room_sessions to authenticated;

-- Keep passphrase hashes private.
revoke all on public.room_secrets from anon, authenticated;

insert into public.rooms (id, name, kind, created_at, last_active_at)
values
  ('00000000-0000-0000-0000-000000000001', 'General', 'default', now(), now()),
  ('00000000-0000-0000-0000-000000000002', 'Chill', 'default', now(), now()),
  ('00000000-0000-0000-0000-000000000003', 'Study', 'default', now(), now()),
  ('00000000-0000-0000-0000-000000000004', 'Game', 'default', now(), now()),
  ('00000000-0000-0000-0000-000000000005', 'Random', 'default', now(), now())
on conflict (id) do update
set name = excluded.name,
    kind = excluded.kind;

-- Realtime setup.
-- If a table is already in the publication, the duplicate_object error is ignored.
do $$
begin
  alter publication supabase_realtime add table public.rooms;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.room_sessions;
exception when duplicate_object then null;
end $$;

alter table public.rooms replica identity full;
alter table public.messages replica identity full;
alter table public.room_sessions replica identity full;

-- Optional cleanup jobs.
-- Supabase Cron must be enabled in the Dashboard if your project asks for it.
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

select cron.schedule(
  'emoodition-clean-empty-rooms',
  '* * * * *',
  $$
    delete from public.room_sessions
    where last_seen_at < now() - interval '45 seconds';

    delete from public.rooms r
    where r.kind in ('custom', 'private')
      and r.created_at < now() - interval '1 minute'
      and not exists (
        select 1
        from public.room_sessions s
        where s.room_id = r.id
      );
  $$
);
