import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  ROOM_NAME_MAX_LENGTH,
  ROOM_NAME_MIN_LENGTH,
} from './constants';

export interface ValidationResult {
  valid: boolean;
  sanitized: string;
  error?: string;
}

/** Strips control characters and collapses excessive whitespace. */
export function sanitizeText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
}

export function validateDisplayName(raw: string): ValidationResult {
  const sanitized = sanitizeText(raw);

  if (sanitized.length === 0) {
    return { valid: false, sanitized, error: 'Enter a display name to continue.' };
  }
  if (sanitized.length < DISPLAY_NAME_MIN_LENGTH) {
    return {
      valid: false,
      sanitized,
      error: `Display name must be at least ${DISPLAY_NAME_MIN_LENGTH} characters.`,
    };
  }
  if (sanitized.length > DISPLAY_NAME_MAX_LENGTH) {
    return {
      valid: false,
      sanitized,
      error: `Display name cannot exceed ${DISPLAY_NAME_MAX_LENGTH} characters.`,
    };
  }
  if (!/^[\p{L}\p{N}_\-. ]+$/u.test(sanitized)) {
    return {
      valid: false,
      sanitized,
      error: 'Use only letters, numbers, spaces, hyphens, underscores, or periods.',
    };
  }

  return { valid: true, sanitized };
}

export function validateRoomName(raw: string): ValidationResult {
  const sanitized = sanitizeText(raw);
  if (sanitized.length === 0) {
    return { valid: false, sanitized, error: 'Enter a room name.' };
  }
  if (sanitized.length < ROOM_NAME_MIN_LENGTH) {
    return {
      valid: false,
      sanitized,
      error: `Room name must be at least ${ROOM_NAME_MIN_LENGTH} characters.`,
    };
  }
  if (sanitized.length > ROOM_NAME_MAX_LENGTH) {
    return {
      valid: false,
      sanitized,
      error: `Room name cannot exceed ${ROOM_NAME_MAX_LENGTH} characters.`,
    };
  }
  return { valid: true, sanitized };
}

export function validateRoomId(raw: string): ValidationResult {
  const sanitized = raw.trim().toUpperCase();
  if (sanitized.length === 0) {
    return { valid: false, sanitized, error: 'Enter a room ID.' };
  }
  if (!/^[A-Z0-9-]{4,32}$/.test(sanitized)) {
    return {
      valid: false,
      sanitized,
      error: 'Room ID format looks invalid. Check the ID you received.',
    };
  }
  return { valid: true, sanitized };
}

export function validateRoomPassword(raw: string): ValidationResult {
  const value = raw.trim();
  if (value.length === 0) {
    return { valid: false, sanitized: value, error: 'Enter the room password.' };
  }
  if (value.length < 2) {
    return { valid: false, sanitized: value, error: 'Room password must be at least 2 characters.' };
  }
  if (value.length > 64) {
    return { valid: false, sanitized: value, error: 'Room password cannot exceed 64 characters.' };
  }
  return { valid: true, sanitized: value };
}

export function validateOptionalCustomRoomId(raw: string): ValidationResult {
  const sanitized = raw.trim().toUpperCase();
  if (sanitized.length === 0) return { valid: true, sanitized: '' };
  if (!/^[A-Z0-9-]{4,32}$/.test(sanitized)) {
    return {
      valid: false,
      sanitized,
      error: 'Custom room ID must be 4 to 32 letters, numbers, or hyphens.',
    };
  }
  return { valid: true, sanitized };
}

export function validateOptionalCustomPassword(raw: string): ValidationResult {
  const value = raw.trim();
  if (value.length === 0) return { valid: true, sanitized: '' };
  if (value.length < 2 || value.length > 64) {
    return {
      valid: false,
      sanitized: value,
      error: 'Custom password must be 2 to 64 characters.',
    };
  }
  return { valid: true, sanitized: value };
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function formatKeyCode(code: string): string {
  if (code === 'Space') return 'Space';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}
