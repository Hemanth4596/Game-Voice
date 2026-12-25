/** Maximum simultaneous participants allowed in a GameVoice room (including owner). */
export const MAX_ROOM_CAPACITY = 50;

/** Default room capacity when creating a room. */
export const DEFAULT_ROOM_CAPACITY = 50;

/** Fixed room lifetime in hours from creation (UTC). */
export const ROOM_EXPIRATION_HOURS = 24;

/** Display name constraints. */
export const DISPLAY_NAME_MIN_LENGTH = 2;
export const DISPLAY_NAME_MAX_LENGTH = 24;

/** Room name constraints. */
export const ROOM_NAME_MIN_LENGTH = 2;
export const ROOM_NAME_MAX_LENGTH = 40;

/** Default Push-to-Talk keyboard code. */
export const DEFAULT_PTT_KEY = 'Space';

/** Keys that should trigger a conflict warning when selected for Push-to-Talk. */
export const RESERVED_SHORTCUT_KEYS = new Set([
  'Tab',
  'Escape',
  'Enter',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'F5',
  'F11',
  'F12',
]);

/** Local storage keys for non-sensitive UI preferences only. */
export const STORAGE_KEYS = {
  DISPLAY_NAME: 'gv_display_name',
  AUDIO_SETTINGS: 'gv_audio_settings',
} as const;

/** Free public STUN servers for Phase 3 WebRTC connectivity. */
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

/** Whether Supabase frontend environment variables are configured. */
export function isSupabaseConfigured(): boolean {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  return Boolean(url && key && url.trim().length > 0 && key.trim().length > 0);
}
