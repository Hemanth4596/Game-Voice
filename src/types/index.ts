export type Role = 'owner' | 'moderator' | 'member';

export type MembershipStatus = 'admitted' | 'waiting';

export type RoomStatus = 'active' | 'expired' | 'deleted';

export type MicrophoneMode = 'normal' | 'push-to-talk';

export type MicrophonePermissionState = 'prompt' | 'granted' | 'denied' | 'unavailable';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'failed';

export type AppRoute = 'landing' | 'create' | 'join' | 'settings' | 'room';

export interface MicrophoneState {
  selfMuted: boolean;
  moderationMuted: boolean;
  microphonePermissionGranted: boolean;
  pushToTalkActive: boolean;
  connectionAvailable: boolean;
}

export interface AudioSettings {
  selectedDeviceId: string;
  mode: MicrophoneMode;
  pushToTalkKey: string;
}

export interface RoomSummary {
  id: string;
  roomName: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  isLocked: boolean;
  waitingRoomEnabled?: boolean;
  maxParticipants: number;
  status: RoomStatus;
}

export interface CreatedRoomCredentials {
  room: RoomSummary;
  /** Shown once on creation; never stored in plaintext or retrievable later. */
  password: string;
}

export interface Participant {
  id: string;
  userId: string;
  displayName: string;
  role: Role;
  selfMuted: boolean;
  moderationMuted: boolean;
  membershipStatus?: MembershipStatus;
  isSpeaking: boolean;
  connectionStatus: ConnectionStatus;
  joinedAt: string;
}

export interface ModerationLogEntry {
  id: string;
  roomId: string;
  actorId: string;
  targetUserId: string;
  action: string;
  createdAt: string;
}

export interface ToastMessage {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  description?: string;
}
