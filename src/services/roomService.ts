import { getSupabaseClient } from '../lib/supabase';
import type {
  CreatedRoomCredentials,
  MembershipStatus,
  ModerationLogEntry,
  Role,
  RoomSummary,
} from '../types';

export interface RoomMemberRecord {
  id: string;
  userId: string;
  displayName: string;
  role: Role;
  selfMuted: boolean;
  moderationMuted: boolean;
  membershipStatus?: MembershipStatus;
  joinedAt: string;
}

export interface RoomStateResponse {
  room: RoomSummary;
  me: RoomMemberRecord;
  members: RoomMemberRecord[];
}

export interface JoinRoomResponse {
  room: RoomSummary;
  member: RoomMemberRecord;
}

export interface RoomBanEntry {
  id: string;
  userId: string;
  bannedBy: string | null;
  reason: string;
  createdAt: string;
  expiresAt: string | null;
}

export type ModerationAction =
  | 'mute'
  | 'unmute'
  | 'admit'
  | 'deny_waiting'
  | 'move_to_waiting'
  | 'kick'
  | 'ban'
  | 'promote'
  | 'demote'
  | 'transfer_ownership';

export async function createRoom(
  roomName: string,
  displayName: string,
  maxParticipants: number,
  customRoomId?: string,
  customPassword?: string,
  waitingRoomEnabled = false,
): Promise<CreatedRoomCredentials> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('create_room', {
    p_room_name: roomName,
    p_display_name: displayName,
    p_max_participants: maxParticipants,
    p_custom_room_id: customRoomId?.trim() || null,
    p_custom_password: customPassword?.trim() || null,
    p_waiting_room_enabled: waitingRoomEnabled,
  });

  if (error || !data) {
    throw new Error(error?.message ?? 'Failed to create room.');
  }

  return data as CreatedRoomCredentials;
}

export async function joinRoom(
  roomId: string,
  password: string,
  displayName: string,
): Promise<JoinRoomResponse> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('join_room', {
    p_room_id: roomId,
    p_password: password,
    p_display_name: displayName,
  });

  if (error || !data) {
    throw new Error(error?.message ?? 'Failed to join room.');
  }

  return data as JoinRoomResponse;
}

export async function getRoomState(roomId: string): Promise<RoomStateResponse> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_room_state', {
    p_room_id: roomId,
  });

  if (error || !data) {
    throw new Error(error?.message ?? 'Failed to load room state.');
  }

  return data as RoomStateResponse;
}

export async function leaveRoom(roomId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('leave_room', {
    p_room_id: roomId,
  });

  if (error) {
    throw new Error(error.message);
  }
}

export async function updateSelfMute(
  roomId: string,
  selfMuted: boolean,
): Promise<{ selfMuted: boolean; moderationMuted: boolean }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('update_self_mute', {
    p_room_id: roomId,
    p_self_muted: selfMuted,
  });

  if (error || !data) {
    throw new Error(error?.message ?? 'Failed to update microphone state.');
  }

  return data as { selfMuted: boolean; moderationMuted: boolean };
}

export async function updateMemberDisplayName(
  roomId: string,
  displayName: string,
): Promise<string> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('update_display_name', {
    p_room_id: roomId,
    p_display_name: displayName,
  });

  if (error || typeof data !== 'string') {
    throw new Error(error?.message ?? 'Failed to update display name.');
  }

  return data;
}

export async function moderateMember(
  roomId: string,
  targetUserId: string,
  action: ModerationAction,
  reason = '',
  banMinutes?: number,
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('moderate_member', {
    p_room_id: roomId,
    p_target_user_id: targetUserId,
    p_action: action,
    p_reason: reason,
    p_ban_minutes: banMinutes ?? null,
  });

  if (error) {
    throw new Error(error.message);
  }
}

export async function unbanMember(roomId: string, targetUserId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('unban_member', {
    p_room_id: roomId,
    p_target_user_id: targetUserId,
  });

  if (error) {
    throw new Error(error.message);
  }
}

export async function listRoomBans(roomId: string): Promise<RoomBanEntry[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('list_room_bans', {
    p_room_id: roomId,
  });

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as RoomBanEntry[];
}

export async function listModerationLogs(roomId: string): Promise<ModerationLogEntry[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('list_moderation_logs', {
    p_room_id: roomId,
  });

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as ModerationLogEntry[];
}

export async function updateRoomSettings(
  roomId: string,
  patch: {
    roomName?: string;
    isLocked?: boolean;
    maxParticipants?: number;
    waitingRoomEnabled?: boolean;
  },
): Promise<RoomSummary> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('update_room_settings', {
    p_room_id: roomId,
    p_room_name: patch.roomName ?? null,
    p_is_locked: patch.isLocked ?? null,
    p_max_participants: patch.maxParticipants ?? null,
    p_waiting_room_enabled: patch.waitingRoomEnabled ?? null,
  });

  if (error || !data) {
    throw new Error(error?.message ?? 'Failed to update room settings.');
  }

  return data as RoomSummary;
}

export async function rotateRoomPassword(roomId: string): Promise<string> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('rotate_room_password', {
    p_room_id: roomId,
  });

  if (error || typeof data !== 'string') {
    throw new Error(error?.message ?? 'Failed to rotate room password.');
  }

  return data;
}

export async function deleteRoom(roomId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('delete_room', {
    p_room_id: roomId,
  });

  if (error) {
    throw new Error(error.message);
  }
}
