import type { MicrophoneMode, MicrophoneState } from '../types';

/**
 * Authoritative local microphone transmission formula.
 * Keeps all mute/permission states strictly independent.
 *
 * MICROPHONE_ALLOWED =
 *   !selfMuted
 *   AND !moderationMuted
 *   AND microphonePermissionGranted
 *   AND connectionAvailable
 *   (AND pushToTalkActive when mode === 'push-to-talk')
 */
export function computeMicrophoneAllowed(
  state: MicrophoneState,
  mode: MicrophoneMode,
): boolean {
  const baseAllowed =
    !state.selfMuted &&
    !state.moderationMuted &&
    state.microphonePermissionGranted &&
    state.connectionAvailable;

  if (!baseAllowed) {
    return false;
  }

  return mode === 'push-to-talk' ? state.pushToTalkActive : true;
}

export function describeMicrophoneBlockReason(
  state: MicrophoneState,
  mode: MicrophoneMode,
): string | null {
  if (state.moderationMuted) return 'Muted by room moderation';
  if (!state.microphonePermissionGranted) return 'Microphone permission required';
  if (!state.connectionAvailable) return 'Voice connection unavailable';
  if (state.selfMuted) return 'Self-muted';
  if (mode === 'push-to-talk' && !state.pushToTalkActive) return 'Hold Push-to-Talk key to speak';
  return null;
}

export function isWebRTCSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.RTCPeerConnection !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices !== 'undefined' &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}
