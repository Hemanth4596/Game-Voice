-- GameVoice — Migration 0002: Waiting Room Feature
-- Default OFF on room creation. Owner and Moderators can toggle ON/OFF anytime,
-- admit/deny waiting users, and move regular members back to the waiting room.

alter table public.rooms
  add column if not exists waiting_room_enabled boolean not null default false;

alter table public.room_members
  add column if not exists membership_status text not null default 'admitted'
  check (membership_status in ('admitted', 'waiting'));

create index if not exists idx_room_members_room_status
  on public.room_members (room_id, membership_status);

-- Replace create_room with optional p_waiting_room_enabled (default false).
drop function if exists public.create_room(text, text, integer, text, text);

create or replace function public.create_room(
  p_room_name text,
  p_display_name text,
  p_max_participants integer default 50,
  p_custom_room_id text default null,
  p_custom_password text default null,
  p_waiting_room_enabled boolean default false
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

  insert into public.rooms (id, room_name, password_hash, created_by, max_participants, waiting_room_enabled)
  values (
    v_room_id,
    v_room_name,
    crypt(v_password, gen_salt('bf', 10)),
    v_uid,
    p_max_participants,
    coalesce(p_waiting_room_enabled, false)
  )
  returning * into v_room;

  insert into public.room_members (room_id, user_id, display_name, role, self_muted, moderation_muted, membership_status)
  values (v_room.id, v_uid, v_display_name, 'owner', false, false, 'admitted');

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
      'waitingRoomEnabled', v_room.waiting_room_enabled,
      'maxParticipants', v_room.max_participants,
      'status', v_room.status
    ),
    'password', v_password
  );
end;
$$;

grant execute on function public.create_room(text, text, integer, text, text, boolean) to authenticated;

-- Update join_room to respect waiting_room_enabled.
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
  v_initial_status text;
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

  select * into v_ban
  from public.room_bans
  where room_id = v_room_id
    and user_id = v_uid
    and (expires_at is null or expires_at > now());

  if found then
    raise exception 'You are banned from this room.' using errcode = 'P0001';
  end if;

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

    select count(*) into v_count from public.room_members where room_id = v_room_id and membership_status = 'admitted';
    if not v_room.waiting_room_enabled and v_count >= v_room.max_participants then
      raise exception 'This room has reached maximum capacity.' using errcode = 'P0001';
    end if;

    v_initial_status := case when v_room.waiting_room_enabled then 'waiting' else 'admitted' end;

    insert into public.room_members (room_id, user_id, display_name, role, self_muted, moderation_muted, membership_status)
    values (v_room_id, v_uid, v_display_name, 'member', false, false, v_initial_status)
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
      'waitingRoomEnabled', v_room.waiting_room_enabled,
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
      'membershipStatus', v_member.membership_status,
      'joinedAt', v_member.joined_at
    )
  );
end;
$$;

-- Update get_room_state to include waitingRoomEnabled and membershipStatus.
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
        'membershipStatus', m.membership_status,
        'joinedAt', m.joined_at
      )
      order by
        case m.membership_status when 'admitted' then 0 else 1 end,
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
      'waitingRoomEnabled', v_room.waiting_room_enabled,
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
      'membershipStatus', v_me.membership_status,
      'joinedAt', v_me.joined_at
    ),
    'members', v_members
  );
end;
$$;

-- Update moderate_member to support admit, deny_waiting, and move_to_waiting.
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
  v_room public.rooms%rowtype;
  v_count integer;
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
  if not found or v_actor.membership_status <> 'admitted' or v_actor.role not in ('owner', 'moderator') then
    raise exception 'Not authorized to moderate this room.' using errcode = '42501';
  end if;

  select * into v_target from public.room_members where room_id = v_room_id and user_id = p_target_user_id;
  if not found then
    raise exception 'Target participant not found in this room.' using errcode = 'P0001';
  end if;

  if v_target.user_id = v_uid then
    raise exception 'You cannot run moderation actions on yourself.' using errcode = 'P0001';
  end if;

  if v_actor.role = 'moderator' and v_target.role <> 'member' then
    raise exception 'Moderators can only moderate regular members.' using errcode = '42501';
  end if;

  if p_action = 'mute' then
    update public.room_members set moderation_muted = true where id = v_target.id;
  elsif p_action = 'unmute' then
    update public.room_members set moderation_muted = false where id = v_target.id;
  elsif p_action = 'admit' then
    select * into v_room from public.rooms where id = v_room_id for update;
    select count(*) into v_count from public.room_members where room_id = v_room_id and membership_status = 'admitted';
    if v_target.membership_status <> 'admitted' and v_count >= v_room.max_participants then
      raise exception 'This room has reached maximum capacity.' using errcode = 'P0001';
    end if;
    update public.room_members set membership_status = 'admitted' where id = v_target.id;
  elsif p_action = 'deny_waiting' then
    delete from public.room_members where id = v_target.id and membership_status = 'waiting';
  elsif p_action = 'move_to_waiting' then
    update public.room_members set membership_status = 'waiting' where id = v_target.id;
  elsif p_action = 'kick' then
    delete from public.room_members where id = v_target.id;
  elsif p_action = 'ban' then
    if v_actor.role = 'moderator' then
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
    update public.room_members set role = 'moderator', membership_status = 'admitted' where id = v_target.id;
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
    update public.room_members set role = 'owner', membership_status = 'admitted' where id = v_target.id;
  else
    raise exception 'Unknown moderation action.' using errcode = '22023';
  end if;

  insert into public.room_moderation_logs (room_id, actor_id, target_user_id, action)
  values (v_room_id, v_uid, v_target.user_id, p_action);
end;
$$;

-- Update update_room_settings so owner controls all settings & moderators can toggle waiting_room_enabled.
drop function if exists public.update_room_settings(text, text, boolean, integer);

create or replace function public.update_room_settings(
  p_room_id text,
  p_room_name text default null,
  p_is_locked boolean default null,
  p_max_participants integer default null,
  p_waiting_room_enabled boolean default null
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
  if not found or v_actor.membership_status <> 'admitted' or v_actor.role not in ('owner', 'moderator') then
    raise exception 'Not authorized to update room settings.' using errcode = '42501';
  end if;

  -- Moderators may ONLY toggle waiting_room_enabled.
  if v_actor.role = 'moderator' and (p_room_name is not null or p_is_locked is not null or p_max_participants is not null) then
    raise exception 'Only the room owner can update room name, lock state, or capacity.' using errcode = '42501';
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
      max_participants = coalesce(p_max_participants, max_participants),
      waiting_room_enabled = coalesce(p_waiting_room_enabled, waiting_room_enabled)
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
    'waitingRoomEnabled', v_room.waiting_room_enabled,
    'maxParticipants', v_room.max_participants,
    'status', v_room.status
  );
end;
$$;

grant execute on function public.update_room_settings(text, text, boolean, integer, boolean) to authenticated;
