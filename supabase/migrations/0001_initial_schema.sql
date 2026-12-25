-- GameVoice — Initial Database Schema, RLS, and Secure RPCs
-- Zero-cost Supabase Free architecture (PostgreSQL + pgcrypto + Anonymous Auth + Realtime)
--
-- Security design:
--   * Room passwords are NEVER stored in plaintext (bcrypt via pgcrypto).
--   * password_hash is NEVER exposed to clients via tables or RPCs.
--   * All mutations and role checks run inside SECURITY DEFINER RPCs using auth.uid().
--   * Atomic row-level locking (FOR UPDATE) enforces room capacity (up to 50).
--   * self_muted and moderation_muted are stored and mutated independently.
--   * Private Realtime channel RLS restricts signaling to active room members.

-- Enable pgcrypto for bcrypt hashing and CSPRNG token generation.
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.rooms (
  id text primary key,
  room_name text not null check (char_length(room_name) between 2 and 40),
  password_hash text not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  is_locked boolean not null default false,
  max_participants integer not null default 50 check (max_participants between 2 and 50),
  status text not null default 'active' check (status in ('active', 'expired', 'deleted')),
  constraint rooms_id_format check (id ~ '^[A-Z0-9-]{4,32}$'),
  constraint rooms_fixed_24h_expiry check (expires_at = created_at + interval '24 hours')
);

create index if not exists idx_rooms_status_expires_at on public.rooms (status, expires_at);
create index if not exists idx_rooms_created_by on public.rooms (created_by);

create table if not exists public.room_members (
  id uuid primary key default gen_random_uuid(),
  room_id text not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 24),
  role text not null default 'member' check (role in ('owner', 'moderator', 'member')),
  self_muted boolean not null default false,
  moderation_muted boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (room_id, user_id)
);

create index if not exists idx_room_members_room_id on public.room_members (room_id);
create index if not exists idx_room_members_user_id on public.room_members (user_id);

create table if not exists public.room_bans (
  id uuid primary key default gen_random_uuid(),
  room_id text not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  banned_by uuid not null references auth.users(id) on delete set null,
  reason text not null default '' check (char_length(reason) <= 200),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  unique (room_id, user_id)
);

create index if not exists idx_room_bans_room_user on public.room_bans (room_id, user_id);

create table if not exists public.room_moderation_logs (
  id uuid primary key default gen_random_uuid(),
  room_id text not null references public.rooms(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete set null,
  target_user_id uuid references auth.users(id) on delete set null,
  action text not null check (char_length(action) between 2 and 64),
  created_at timestamptz not null default now()
);

create index if not exists idx_room_mod_logs_room_created on public.room_moderation_logs (room_id, created_at desc);

create table if not exists public.rate_limits (
  key text primary key,
  attempts integer not null default 0,
  window_start timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row Level Security (Deny direct client access; all actions go through RPCs)
-- ---------------------------------------------------------------------------

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_bans enable row level security;
alter table public.room_moderation_logs enable row level security;
alter table public.rate_limits enable row level security;

-- Explicitly revoke direct privileges from anon/authenticated roles.
revoke all on public.rooms from anon, authenticated;
revoke all on public.room_members from anon, authenticated;
revoke all on public.room_bans from anon, authenticated;
revoke all on public.room_moderation_logs from anon, authenticated;
revoke all on public.rate_limits from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helper functions (internal only)
-- ---------------------------------------------------------------------------

create or replace function public._gv_random_code(p_len integer)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := gen_random_bytes(p_len);
  v_result text := '';
  v_i integer;
begin
  for v_i in 0..(p_len - 1) loop
    v_result := v_result || substr(v_alphabet, (get_byte(v_bytes, v_i) % length(v_alphabet)) + 1, 1);
  end loop;
  return v_result;
end;
$$;

create or replace function public._gv_random_password()
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  v_bytes bytea := gen_random_bytes(16);
  v_result text := '';
  v_i integer;
begin
  for v_i in 0..15 loop
    v_result := v_result || substr(v_alphabet, (get_byte(v_bytes, v_i) % length(v_alphabet)) + 1, 1);
  end loop;
  return v_result;
end;
$$;

create or replace function public._gv_sanitize_text(p_input text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p_input, ''), '[[:cntrl:]]', '', 'g'), '\s+', ' ', 'g'));
$$;

create or replace function public._gv_check_rate_limit(
  p_key text,
  p_max_attempts integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row public.rate_limits%rowtype;
begin
  select * into v_row from public.rate_limits where key = p_key for update;

  if not found or v_row.window_start + make_interval(secs => p_window_seconds) < now() then
    insert into public.rate_limits (key, attempts, window_start)
    values (p_key, 1, now())
    on conflict (key) do update
      set attempts = 1,
          window_start = now();
    return true;
  end if;

  if v_row.attempts >= p_max_attempts then
    return false;
  end if;

  update public.rate_limits
  set attempts = attempts + 1
  where key = p_key;

  return true;
end;
$$;

create or replace function public._gv_mark_room_expired_if_needed(p_room_id text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_expired boolean := false;
begin
  update public.rooms
  set status = 'expired'
  where id = p_room_id
    and status = 'active'
    and expires_at <= now()
  returning true into v_expired;

  if coalesce(v_expired, false) then
    delete from public.room_members where room_id = p_room_id;
    return true;
  end if;

  return exists (
    select 1 from public.rooms
    where id = p_room_id and (status <> 'active' or expires_at <= now())
  );
end;
$$;

revoke all on function public._gv_random_code(integer) from public, anon, authenticated;
revoke all on function public._gv_random_password() from public, anon, authenticated;
revoke all on function public._gv_sanitize_text(text) from public, anon, authenticated;
revoke all on function public._gv_check_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke all on function public._gv_mark_room_expired_if_needed(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Public RPCs (authenticated anonymous/guest users only)
-- ---------------------------------------------------------------------------

create or replace function public.create_room(
  p_room_name text,
  p_display_name text,
  p_max_participants integer default 50,
  p_custom_room_id text default null,
  p_custom_password text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_name text := public._gv_sanitize_text(p_room_name);
  v_display_name text := public._gv_sanitize_text(p_display_name);
  v_custom_id text := upper(btrim(coalesce(p_custom_room_id, '')));
  v_custom_pass text := btrim(coalesce(p_custom_password, ''));
  v_room_id text;
  v_password text;
  v_room public.rooms%rowtype;
  v_attempts integer := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if not public._gv_check_rate_limit('create_room:' || v_uid::text, 20, 3600) then
    raise exception 'Too many rooms created recently. Please wait before creating another.' using errcode = 'P0001';
  end if;

  if char_length(v_room_name) < 2 or char_length(v_room_name) > 40 then
    raise exception 'Room name must be between 2 and 40 characters.' using errcode = '22023';
  end if;

  if char_length(v_display_name) < 2 or char_length(v_display_name) > 24 then
    raise exception 'Display name must be between 2 and 24 characters.' using errcode = '22023';
  end if;

  if p_max_participants < 2 or p_max_participants > 50 then
    raise exception 'Room capacity must be between 2 and 50.' using errcode = '22023';
  end if;

  if char_length(v_custom_id) > 0 then
    if v_custom_id !~ '^[A-Z0-9-]{4,32}$' then
      raise exception 'Custom room ID must be 4 to 32 letters, numbers, or hyphens.' using errcode = '22023';
    end if;
    if exists (select 1 from public.rooms where id = v_custom_id) then
      raise exception 'That room ID is already taken. Choose another.' using errcode = '23505';
    end if;
    v_room_id := v_custom_id;
  else
    loop
      v_attempts := v_attempts + 1;
      v_room_id := 'GV-' || public._gv_random_code(4) || '-' || public._gv_random_code(4);
      exit when not exists (select 1 from public.rooms where id = v_room_id);
      if v_attempts >= 10 then
        raise exception 'Could not generate a unique room ID. Please try again.';
      end if;
    end loop;
  end if;

  if char_length(v_custom_pass) > 0 then
    if char_length(v_custom_pass) < 2 or char_length(v_custom_pass) > 64 then
      raise exception 'Custom password must be 2 to 64 characters.' using errcode = '22023';
    end if;
    v_password := v_custom_pass;
  else
    v_password := public._gv_random_password();
  end if;

  insert into public.rooms (id, room_name, password_hash, created_by, max_participants)
  values (
    v_room_id,
    v_room_name,
    crypt(v_password, gen_salt('bf', 10)),
    v_uid,
    p_max_participants
  )
  returning * into v_room;

  insert into public.room_members (room_id, user_id, display_name, role, self_muted, moderation_muted)
  values (v_room.id, v_uid, v_display_name, 'owner', false, false);

  insert into public.room_moderation_logs (room_id, actor_id, target_user_id, action)
  values (v_room.id, v_uid, v_uid, 'room_created');

  return jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id,
      'roomName', v_room.room_name,
      'createdBy', v_room.created_by,
      'createdAt', v_room.created_at,
      'expiresAt', v_room.expires_at,
      'isLocked', v_room.is_locked,
      'maxParticipants', v_room.max_participants,
      'status', v_room.status
    ),
    'password', v_password
  );
end;
$$;

create or replace function public.join_room(
  p_room_id text,
  p_password text,
  p_display_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_password text := btrim(coalesce(p_password, ''));
  v_display_name text := public._gv_sanitize_text(p_display_name);
  v_room public.rooms%rowtype;
  v_member public.room_members%rowtype;
  v_ban public.room_bans%rowtype;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if not public._gv_check_rate_limit('join_room:' || v_uid::text, 20, 600) then
    raise exception 'Too many join attempts. Please wait a few minutes.' using errcode = 'P0001';
  end if;

  if char_length(v_display_name) < 2 or char_length(v_display_name) > 24 then
    raise exception 'Display name must be between 2 and 24 characters.' using errcode = '22023';
  end if;

  -- Lock the room row for atomic capacity checking.
  select * into v_room from public.rooms where id = v_room_id for update;

  if not found or v_room.status = 'deleted' then
    raise exception 'Invalid room ID or password.' using errcode = 'P0001';
  end if;

  if v_room.status = 'expired' or v_room.expires_at <= now() then
    perform public._gv_mark_room_expired_if_needed(v_room_id);
    raise exception 'This room has expired.' using errcode = 'P0001';
  end if;

  if crypt(v_password, v_room.password_hash) <> v_room.password_hash then
    raise exception 'Invalid room ID or password.' using errcode = 'P0001';
  end if;

  -- Check bans (active permanent or non-expired temporary ban).
  select * into v_ban
  from public.room_bans
  where room_id = v_room_id
    and user_id = v_uid
    and (expires_at is null or expires_at > now());

  if found then
    raise exception 'You are banned from this room.' using errcode = 'P0001';
  end if;

  -- Re-joining as an existing member preserves role & moderation_muted state.
  select * into v_member
  from public.room_members
  where room_id = v_room_id and user_id = v_uid;

  if found then
    update public.room_members
    set display_name = v_display_name,
        last_seen_at = now()
    where id = v_member.id
    returning * into v_member;
  else
    if v_room.is_locked then
      raise exception 'This room is currently locked by the owner.' using errcode = 'P0001';
    end if;

    select count(*) into v_count from public.room_members where room_id = v_room_id;
    if v_count >= v_room.max_participants then
      raise exception 'This room has reached maximum capacity.' using errcode = 'P0001';
    end if;

    insert into public.room_members (room_id, user_id, display_name, role, self_muted, moderation_muted)
    values (v_room_id, v_uid, v_display_name, 'member', false, false)
    returning * into v_member;
  end if;

  return jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id,
      'roomName', v_room.room_name,
      'createdBy', v_room.created_by,
      'createdAt', v_room.created_at,
      'expiresAt', v_room.expires_at,
      'isLocked', v_room.is_locked,
      'maxParticipants', v_room.max_participants,
      'status', v_room.status
    ),
    'member', jsonb_build_object(
      'id', v_member.id,
      'userId', v_member.user_id,
      'displayName', v_member.display_name,
      'role', v_member.role,
      'selfMuted', v_member.self_muted,
      'moderationMuted', v_member.moderation_muted,
      'joinedAt', v_member.joined_at
    )
  );
end;
$$;

create or replace function public.get_room_state(p_room_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_room public.rooms%rowtype;
  v_me public.room_members%rowtype;
  v_members jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if public._gv_mark_room_expired_if_needed(v_room_id) then
    raise exception 'This room is expired or no longer available.' using errcode = 'P0001';
  end if;

  select * into v_room from public.rooms where id = v_room_id;
  if not found then
    raise exception 'Room not found.' using errcode = 'P0001';
  end if;

  select * into v_me from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found then
    raise exception 'You are not a member of this room.' using errcode = '42501';
  end if;

  update public.room_members set last_seen_at = now() where id = v_me.id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'userId', m.user_id,
        'displayName', m.display_name,
        'role', m.role,
        'selfMuted', m.self_muted,
        'moderationMuted', m.moderation_muted,
        'joinedAt', m.joined_at
      )
      order by
        case m.role when 'owner' then 0 when 'moderator' then 1 else 2 end,
        m.joined_at asc
    ),
    '[]'::jsonb
  )
  into v_members
  from public.room_members m
  where m.room_id = v_room_id;

  return jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id,
      'roomName', v_room.room_name,
      'createdBy', v_room.created_by,
      'createdAt', v_room.created_at,
      'expiresAt', v_room.expires_at,
      'isLocked', v_room.is_locked,
      'maxParticipants', v_room.max_participants,
      'status', v_room.status
    ),
    'me', jsonb_build_object(
      'id', v_me.id,
      'userId', v_me.user_id,
      'displayName', v_me.display_name,
      'role', v_me.role,
      'selfMuted', v_me.self_muted,
      'moderationMuted', v_me.moderation_muted,
      'joinedAt', v_me.joined_at
    ),
    'members', v_members
  );
end;
$$;

create or replace function public.leave_room(p_room_id text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_me public.room_members%rowtype;
  v_next_owner uuid;
begin
  if v_uid is null then
    return;
  end if;

  select * into v_me from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found then
    return;
  end if;

  delete from public.room_members where id = v_me.id;

  if v_me.role = 'owner' then
    select user_id into v_next_owner
    from public.room_members
    where room_id = v_room_id
    order by case role when 'moderator' then 0 else 1 end, joined_at asc
    limit 1;

    if v_next_owner is not null then
      update public.room_members
      set role = 'owner'
      where room_id = v_room_id and user_id = v_next_owner;

      insert into public.room_moderation_logs (room_id, actor_id, target_user_id, action)
      values (v_room_id, v_uid, v_next_owner, 'ownership_auto_transferred');
    end if;
  end if;
end;
$$;

create or replace function public.update_self_mute(
  p_room_id text,
  p_self_muted boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_me public.room_members%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if public._gv_mark_room_expired_if_needed(v_room_id) then
    raise exception 'This room has expired.' using errcode = 'P0001';
  end if;

  -- Strictly updates ONLY self_muted; never clears moderation_muted.
  update public.room_members
  set self_muted = coalesce(p_self_muted, false),
      last_seen_at = now()
  where room_id = v_room_id and user_id = v_uid
  returning * into v_me;

  if not found then
    raise exception 'You are not a member of this room.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'selfMuted', v_me.self_muted,
    'moderationMuted', v_me.moderation_muted
  );
end;
$$;

create or replace function public.update_display_name(
  p_room_id text,
  p_display_name text
)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_name text := public._gv_sanitize_text(p_display_name);
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 24 then
    raise exception 'Display name must be between 2 and 24 characters.' using errcode = '22023';
  end if;

  update public.room_members
  set display_name = v_name,
      last_seen_at = now()
  where room_id = v_room_id and user_id = v_uid;

  if not found then
    raise exception 'You are not a member of this room.' using errcode = '42501';
  end if;

  return v_name;
end;
$$;

create or replace function public.moderate_member(
  p_room_id text,
  p_target_user_id uuid,
  p_action text,
  p_reason text default '',
  p_ban_minutes integer default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_actor public.room_members%rowtype;
  v_target public.room_members%rowtype;
  v_reason text := left(public._gv_sanitize_text(p_reason), 200);
  v_expires timestamptz := null;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if public._gv_mark_room_expired_if_needed(v_room_id) then
    raise exception 'This room has expired.' using errcode = 'P0001';
  end if;

  select * into v_actor from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found or v_actor.role not in ('owner', 'moderator') then
    raise exception 'Not authorized to moderate this room.' using errcode = '42501';
  end if;

  select * into v_target from public.room_members where room_id = v_room_id and user_id = p_target_user_id;
  if not found then
    raise exception 'Target participant not found in this room.' using errcode = 'P0001';
  end if;

  if v_target.user_id = v_uid then
    raise exception 'You cannot run moderation actions on yourself.' using errcode = 'P0001';
  end if;

  -- Moderators can ONLY act on ordinary members (never owner or other moderators).
  if v_actor.role = 'moderator' and v_target.role <> 'member' then
    raise exception 'Moderators can only moderate regular members.' using errcode = '42501';
  end if;

  if p_action = 'mute' then
    update public.room_members set moderation_muted = true where id = v_target.id;
  elsif p_action = 'unmute' then
    update public.room_members set moderation_muted = false where id = v_target.id;
  elsif p_action = 'kick' then
    delete from public.room_members where id = v_target.id;
  elsif p_action = 'ban' then
    if v_actor.role = 'moderator' then
      -- Moderators can issue temporary bans only (default 60 minutes, max 1440).
      v_expires := now() + make_interval(mins => least(greatest(coalesce(p_ban_minutes, 60), 1), 1440));
    elsif p_ban_minutes is not null and p_ban_minutes > 0 then
      v_expires := now() + make_interval(mins => least(p_ban_minutes, 1440));
    end if;

    insert into public.room_bans (room_id, user_id, banned_by, reason, expires_at)
    values (v_room_id, v_target.user_id, v_uid, v_reason, v_expires)
    on conflict (room_id, user_id) do update
      set banned_by = v_uid,
          reason = v_reason,
          expires_at = v_expires,
          created_at = now();

    delete from public.room_members where id = v_target.id;
  elsif p_action = 'promote' then
    if v_actor.role <> 'owner' then
      raise exception 'Only the room owner can promote moderators.' using errcode = '42501';
    end if;
    update public.room_members set role = 'moderator' where id = v_target.id;
  elsif p_action = 'demote' then
    if v_actor.role <> 'owner' then
      raise exception 'Only the room owner can remove moderators.' using errcode = '42501';
    end if;
    update public.room_members set role = 'member' where id = v_target.id;
  elsif p_action = 'transfer_ownership' then
    if v_actor.role <> 'owner' then
      raise exception 'Only the room owner can transfer ownership.' using errcode = '42501';
    end if;
    update public.room_members set role = 'moderator' where id = v_actor.id;
    update public.room_members set role = 'owner' where id = v_target.id;
  else
    raise exception 'Unknown moderation action.' using errcode = '22023';
  end if;

  insert into public.room_moderation_logs (room_id, actor_id, target_user_id, action)
  values (v_room_id, v_uid, v_target.user_id, p_action);
end;
$$;

create or replace function public.unban_member(
  p_room_id text,
  p_target_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_actor public.room_members%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  select * into v_actor from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found or v_actor.role <> 'owner' then
    raise exception 'Only the room owner can unban users.' using errcode = '42501';
  end if;

  delete from public.room_bans where room_id = v_room_id and user_id = p_target_user_id;

  insert into public.room_moderation_logs (room_id, actor_id, target_user_id, action)
  values (v_room_id, v_uid, p_target_user_id, 'unban');
end;
$$;

create or replace function public.list_room_bans(p_room_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_actor public.room_members%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  select * into v_actor from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found or v_actor.role not in ('owner', 'moderator') then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', b.id,
          'userId', b.user_id,
          'bannedBy', b.banned_by,
          'reason', b.reason,
          'createdAt', b.created_at,
          'expiresAt', b.expires_at
        )
        order by b.created_at desc
      )
      from public.room_bans b
      where b.room_id = v_room_id
        and (b.expires_at is null or b.expires_at > now())
    ),
    '[]'::jsonb
  );
end;
$$;

create or replace function public.list_moderation_logs(p_room_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_actor public.room_members%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  select * into v_actor from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found or v_actor.role not in ('owner', 'moderator') then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'roomId', l.room_id,
          'actorId', l.actor_id,
          'targetUserId', l.target_user_id,
          'action', l.action,
          'createdAt', l.created_at
        )
        order by l.created_at desc
      )
      from (
        select * from public.room_moderation_logs
        where room_id = v_room_id
        order by created_at desc
        limit 50
      ) l
    ),
    '[]'::jsonb
  );
end;
$$;

create or replace function public.update_room_settings(
  p_room_id text,
  p_room_name text default null,
  p_is_locked boolean default null,
  p_max_participants integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_actor public.room_members%rowtype;
  v_room public.rooms%rowtype;
  v_name text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if public._gv_mark_room_expired_if_needed(v_room_id) then
    raise exception 'This room has expired.' using errcode = 'P0001';
  end if;

  select * into v_actor from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found or v_actor.role <> 'owner' then
    raise exception 'Only the room owner can update room settings.' using errcode = '42501';
  end if;

  select * into v_room from public.rooms where id = v_room_id for update;

  v_name := case when p_room_name is not null then public._gv_sanitize_text(p_room_name) else v_room.room_name end;
  if char_length(v_name) < 2 or char_length(v_name) > 40 then
    raise exception 'Room name must be between 2 and 40 characters.' using errcode = '22023';
  end if;

  if p_max_participants is not null and (p_max_participants < 2 or p_max_participants > 50) then
    raise exception 'Room capacity must be between 2 and 50.' using errcode = '22023';
  end if;

  update public.rooms
  set room_name = v_name,
      is_locked = coalesce(p_is_locked, is_locked),
      max_participants = coalesce(p_max_participants, max_participants)
  where id = v_room_id
  returning * into v_room;

  insert into public.room_moderation_logs (room_id, actor_id, target_user_id, action)
  values (v_room_id, v_uid, v_uid, 'room_settings_updated');

  return jsonb_build_object(
    'id', v_room.id,
    'roomName', v_room.room_name,
    'createdBy', v_room.created_by,
    'createdAt', v_room.created_at,
    'expiresAt', v_room.expires_at,
    'isLocked', v_room.is_locked,
    'maxParticipants', v_room.max_participants,
    'status', v_room.status
  );
end;
$$;

create or replace function public.rotate_room_password(p_room_id text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_actor public.room_members%rowtype;
  v_new_password text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if public._gv_mark_room_expired_if_needed(v_room_id) then
    raise exception 'This room has expired.' using errcode = 'P0001';
  end if;

  select * into v_actor from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found or v_actor.role <> 'owner' then
    raise exception 'Only the room owner can change the room password.' using errcode = '42501';
  end if;

  v_new_password := public._gv_random_password();

  update public.rooms
  set password_hash = crypt(v_new_password, gen_salt('bf', 10))
  where id = v_room_id;

  insert into public.room_moderation_logs (room_id, actor_id, target_user_id, action)
  values (v_room_id, v_uid, v_uid, 'password_rotated');

  return v_new_password;
end;
$$;

create or replace function public.delete_room(p_room_id text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_room_id text := upper(btrim(coalesce(p_room_id, '')));
  v_actor public.room_members%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  select * into v_actor from public.room_members where room_id = v_room_id and user_id = v_uid;
  if not found or v_actor.role <> 'owner' then
    raise exception 'Only the room owner can delete this room.' using errcode = '42501';
  end if;

  insert into public.room_moderation_logs (room_id, actor_id, target_user_id, action)
  values (v_room_id, v_uid, v_uid, 'room_deleted');

  update public.rooms set status = 'deleted' where id = v_room_id;
  delete from public.room_members where room_id = v_room_id;
end;
$$;

create or replace function public.cleanup_expired_rooms()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_count integer;
begin
  with expired as (
    update public.rooms
    set status = 'expired'
    where status = 'active' and expires_at <= now()
    returning id
  ),
  deleted_members as (
    delete from public.room_members
    where room_id in (select id from expired)
  )
  select count(*) into v_count from expired;

  delete from public.room_bans where expires_at is not null and expires_at <= now();
  delete from public.rate_limits where window_start < now() - interval '2 hours';

  return v_count;
end;
$$;

-- Grant execution strictly to authenticated users (anonymous guest auth uses role 'authenticated').
grant execute on function public.create_room(text, text, integer, text, text) to authenticated;
grant execute on function public.join_room(text, text, text) to authenticated;
grant execute on function public.get_room_state(text) to authenticated;
grant execute on function public.leave_room(text) to authenticated;
grant execute on function public.update_self_mute(text, boolean) to authenticated;
grant execute on function public.update_display_name(text, text) to authenticated;
grant execute on function public.moderate_member(text, uuid, text, text, integer) to authenticated;
grant execute on function public.unban_member(text, uuid) to authenticated;
grant execute on function public.list_room_bans(text) to authenticated;
grant execute on function public.list_moderation_logs(text) to authenticated;
grant execute on function public.update_room_settings(text, text, boolean, integer) to authenticated;
grant execute on function public.rotate_room_password(text) to authenticated;
grant execute on function public.delete_room(text) to authenticated;
revoke execute on function public.cleanup_expired_rooms() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Private Supabase Realtime Channel Authorization
-- Uses a SECURITY DEFINER helper because direct SELECT on room_members/rooms
-- is revoked from authenticated clients.
-- ---------------------------------------------------------------------------

create or replace function public.gv_is_active_room_member(p_topic text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.room_members rm
    join public.rooms r on r.id = rm.room_id
    where p_topic = ('room:' || rm.room_id)
      and rm.user_id = auth.uid()
      and r.status = 'active'
      and r.expires_at > now()
  );
$$;

grant execute on function public.gv_is_active_room_member(text) to authenticated;

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'realtime' and table_name = 'messages'
  ) then
    execute 'drop policy if exists "gv_room_members_read_realtime" on realtime.messages';
    execute 'drop policy if exists "gv_room_members_write_realtime" on realtime.messages';

    execute $pol$
      create policy "gv_room_members_read_realtime"
      on realtime.messages
      for select
      to authenticated
      using (public.gv_is_active_room_member(realtime.topic()))
    $pol$;

    execute $pol$
      create policy "gv_room_members_write_realtime"
      on realtime.messages
      for insert
      to authenticated
      with check (public.gv_is_active_room_member(realtime.topic()))
    $pol$;
  end if;
end;
$$;
