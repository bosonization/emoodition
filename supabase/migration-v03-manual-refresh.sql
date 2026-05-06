-- eMoodition v0.3 migration from Realtime/room_sessions version.
-- Run this in Supabase SQL Editor if you already applied the older schema.

alter table public.rooms
  add column if not exists passphrase_question text check (passphrase_question is null or char_length(passphrase_question) <= 40);

create table if not exists public.room_accesses (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 14),
  last_accessed_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index if not exists room_accesses_room_seen_idx
  on public.room_accesses (room_id, last_accessed_at);

create index if not exists room_accesses_seen_idx
  on public.room_accesses (last_accessed_at);

create index if not exists rooms_cleanup_idx
  on public.rooms (kind, created_at, last_active_at);

alter table public.room_accesses enable row level security;

drop policy if exists "room accesses are readable by signed in users" on public.room_accesses;
create policy "room accesses are readable by signed in users"
  on public.room_accesses
  for select
  to authenticated
  using (last_accessed_at >= now() - interval '3 hours');

grant select on public.room_accesses to authenticated;

-- The old room_sessions table is no longer used by the app.
drop table if exists public.room_sessions cascade;

-- Realtime publication entries may remain; this version does not subscribe to them.
-- If these commands fail because a table is not in the publication, you can ignore the error.
do $$
begin
  alter publication supabase_realtime drop table public.rooms;
exception when others then null;
end $$;

do $$
begin
  alter publication supabase_realtime drop table public.messages;
exception when others then null;
end $$;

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
