import type { RealtimeChannel } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSupabaseClient } from '../lib/supabase';
import {
  getRoomState,
  leaveRoom as leaveRoomRpc,
  updateSelfMute as updateSelfMuteRpc,
  type RoomMemberRecord,
} from '../services/roomService';
import { WebRTCEngine, type SignalPayload } from '../services/webrtcEngine';
import type {
  AudioSettings,
  ConnectionStatus,
  MicrophoneState,
  Participant,
  RoomSummary,
} from '../types';
import { computeMicrophoneAllowed, isWebRTCSupported } from '../utils/microphone';
import { usePushToTalk } from './usePushToTalk';

interface UseVoiceRoomParams {
  roomId: string;
  selfUserId: string;
  audioSettings: AudioSettings;
  onKickedOrExpired: (reason: string) => void;
  onNotify: (toast: {
    type: 'info' | 'success' | 'warning' | 'error';
    title: string;
    description?: string;
  }) => void;
}

let sharedAudioCtx: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function createSpeakingMonitor(
  stream: MediaStream,
  onSpeakingChange: (speaking: boolean) => void,
): () => void {
  const ctx = getSharedAudioContext();
  if (!ctx) return () => {};

  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.6;
  source.connect(analyser);

  const data = new Uint8Array(analyser.frequencyBinCount);
  let lastSpeaking = false;

  const timer = window.setInterval(() => {
    analyser.getByteFrequencyData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) {
      sum += data[i];
    }
    const avg = sum / data.length;
    const speaking = avg > 16;
    if (speaking !== lastSpeaking) {
      lastSpeaking = speaking;
      onSpeakingChange(speaking);
    }
  }, 140);

  return () => {
    window.clearInterval(timer);
    source.disconnect();
    analyser.disconnect();
  };
}

export function useVoiceRoom({
  roomId,
  selfUserId,
  audioSettings,
  onKickedOrExpired,
  onNotify,
}: UseVoiceRoomParams) {
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [members, setMembers] = useState<RoomMemberRecord[]>([]);
  const [me, setMe] = useState<RoomMemberRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selfMuted, setSelfMuted] = useState(false);
  const [moderationMuted, setModerationMuted] = useState(false);
  const [microphonePermissionGranted, setMicrophonePermissionGranted] = useState(false);
  const [connectionAvailable, setConnectionAvailable] = useState(false);
  const [signalingState, setSignalingState] = useState<string>('initializing');
  const [reconnectTick, setReconnectTick] = useState(0);
  const [manualPttActive, setManualPttActive] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);

  const [peerStatuses, setPeerStatuses] = useState<Record<string, ConnectionStatus>>({});
  const [speakingMap, setSpeakingMap] = useState<Record<string, boolean>>({});
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());

  const channelRef = useRef<RealtimeChannel | null>(null);
  const engineRef = useRef<WebRTCEngine | null>(null);
  const speakingCleanupsRef = useRef<Map<string, () => void>>(new Map());
  const exitedRef = useRef(false);
  const onKickedRef = useRef(onKickedOrExpired);
  const onNotifyRef = useRef(onNotify);

  useEffect(() => {
    onKickedRef.current = onKickedOrExpired;
  }, [onKickedOrExpired]);

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  const keyboardPttActive = usePushToTalk(
    audioSettings.pushToTalkKey,
    audioSettings.mode === 'push-to-talk',
  );
  const pushToTalkActive = keyboardPttActive || manualPttActive;

  const micState: MicrophoneState = useMemo(
    () => ({
      selfMuted,
      moderationMuted,
      microphonePermissionGranted,
      pushToTalkActive,
      connectionAvailable,
    }),
    [selfMuted, moderationMuted, microphonePermissionGranted, pushToTalkActive, connectionAvailable],
  );

  const microphoneAllowed = computeMicrophoneAllowed(micState, audioSettings.mode);

  // Enforce computed microphone state on the actual outgoing WebRTC track.
  useEffect(() => {
    engineRef.current?.setAudioAllowed(microphoneAllowed);
  }, [microphoneAllowed]);

  const refreshState = useCallback(async () => {
    if (exitedRef.current) return;
    try {
      const state = await getRoomState(roomId);
      setRoom(state.room);
      setMembers(state.members);
      setMe(state.me);
      setSelfMuted(state.me.selfMuted);
      setModerationMuted(state.me.moderationMuted);
      setError(null);
    } catch (err) {
      if (!exitedRef.current) {
        exitedRef.current = true;
        onKickedRef.current(err instanceof Error ? err.message : 'Room session ended.');
      }
    }
  }, [roomId]);

  const broadcastEvent = useCallback(
    (event: string, payload: Record<string, unknown> = {}) => {
      if (channelRef.current && channelRef.current.state === 'joined') {
        channelRef.current.send({
          type: 'broadcast',
          event,
          payload,
        });
      }
    },
    [],
  );

  // Check fixed 24-hour room expiration on an interval.
  useEffect(() => {
    if (!room) return;
    const checkExpiry = () => {
      if (new Date(room.expiresAt).getTime() <= Date.now()) {
        if (!exitedRef.current) {
          exitedRef.current = true;
          onKickedRef.current('This room has reached its 24-hour expiration limit.');
        }
      }
    };
    const timer = window.setInterval(checkExpiry, 10_000);
    return () => window.clearInterval(timer);
  }, [room]);

  // Main lifecycle: load authoritative room state -> join private Broadcast channel -> WebRTC mesh + mic.
  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | null = null;
    exitedRef.current = false;

    async function init() {
      setLoading(true);
      setError(null);

      try {
        const state = await getRoomState(roomId);
        if (cancelled) return;

        setRoom(state.room);
        setMembers(state.members);
        setMe(state.me);
        setSelfMuted(state.me.selfMuted);
        setModerationMuted(state.me.moderationMuted);
        setLoading(false);

        const amWaiting = state.me.membershipStatus === 'waiting';

        const supabase = getSupabaseClient();
        setSignalingState('authenticating');
        const { data: sessionData } = await supabase.auth.getSession();
        if (cancelled) return;
        if (sessionData.session?.access_token) {
          await supabase.realtime.setAuth(sessionData.session.access_token);
        }
        if (cancelled) return;

        const topic = `room:${roomId}`;
        setSignalingState('joining channel');

        // Pure Private Broadcast channel (fast, lightweight, zero Presence track overhead).
        const channel = supabase.channel(topic, {
          config: {
            private: true,
            broadcast: { self: false },
          },
        });
        channelRef.current = channel;

        // Only initialize WebRTC audio engine for admitted participants.
        const engine = amWaiting
          ? null
          : new WebRTCEngine({
              selfUserId,
              onSignal: (signal) => {
                if (channel.state === 'joined') {
                  channel.send({
                    type: 'broadcast',
                    event: 'webrtc_signal',
                    payload: signal,
                  });
                }
              },
              onPeerStatusChange: (peerId, status) => {
                setPeerStatuses((prev) => ({ ...prev, [peerId]: status }));
              },
              onRemoteStream: (peerId, stream) => {
                speakingCleanupsRef.current.get(peerId)?.();
                const cleanup = createSpeakingMonitor(stream, (speaking) => {
                  setSpeakingMap((prev) => ({ ...prev, [peerId]: speaking }));
                });
                speakingCleanupsRef.current.set(peerId, cleanup);
              },
            });
        engineRef.current = engine;

        const markPeerOnline = (peerId: string) => {
          if (!peerId || peerId === selfUserId) return;
          setOnlineUserIds((prev) => {
            if (prev.has(peerId)) return prev;
            const next = new Set(prev);
            next.add(peerId);
            return next;
          });
          engine?.ensurePeer(peerId);
        };

        const markPeerOffline = (peerId: string) => {
          if (!peerId || peerId === selfUserId) return;
          setOnlineUserIds((prev) => {
            if (!prev.has(peerId)) return prev;
            const next = new Set(prev);
            next.delete(peerId);
            return next;
          });
          setPeerStatuses((prev) => {
            if (!(peerId in prev)) return prev;
            const next = { ...prev };
            delete next[peerId];
            return next;
          });
          setSpeakingMap((prev) => {
            if (!(peerId in prev)) return prev;
            const next = { ...prev };
            delete next[peerId];
            return next;
          });
          engine?.removePeer(peerId);
          speakingCleanupsRef.current.get(peerId)?.();
          speakingCleanupsRef.current.delete(peerId);
        };

        channel
          .on('broadcast', { event: 'peer_hello' }, ({ payload }) => {
            const from = (payload as { from?: string })?.from;
            if (from && from !== selfUserId) {
              markPeerOnline(from);
              refreshState();
              if (channel.state === 'joined') {
                channel.send({
                  type: 'broadcast',
                  event: 'peer_ack',
                  payload: { from: selfUserId, to: from },
                });
              }
            }
          })
          .on('broadcast', { event: 'peer_ack' }, ({ payload }) => {
            const data = payload as { from?: string; to?: string };
            if (data.from && data.from !== selfUserId && (!data.to || data.to === selfUserId)) {
              markPeerOnline(data.from);
              refreshState();
            }
          })
          .on('broadcast', { event: 'peer_leave' }, ({ payload }) => {
            const data = payload as { from?: string; permanent?: boolean };
            if (data.from) {
              markPeerOffline(data.from);
              if (data.permanent) {
                setMembers((prev) => prev.filter((m) => m.userId !== data.from));
              }
              refreshState();
            }
          })
          .on('broadcast', { event: 'member_mute_changed' }, ({ payload }) => {
            const data = payload as { userId?: string; selfMuted?: boolean };
            if (data.userId && typeof data.selfMuted === 'boolean') {
              setMembers((prev) =>
                prev.map((m) =>
                  m.userId === data.userId ? { ...m, selfMuted: data.selfMuted as boolean } : m,
                ),
              );
            }
          })
          .on('broadcast', { event: 'webrtc_signal' }, ({ payload }) => {
            if (!engine) return;
            const sig = payload as SignalPayload;
            if (sig.from && sig.from !== selfUserId) {
              markPeerOnline(sig.from);
            }
            engine.handleSignal(sig);
          })
          .on('broadcast', { event: 'room_updated' }, () => {
            refreshState();
          })
          .on('broadcast', { event: 'room_closed' }, () => {
            if (!exitedRef.current) {
              exitedRef.current = true;
              onKickedRef.current('The room owner closed this room.');
            }
          })
          .on('broadcast', { event: 'moderation_event' }, ({ payload }) => {
            const event = payload as { targetUserId?: string; action?: string };
            if (event.targetUserId && (event.action === 'mute' || event.action === 'unmute')) {
              const muted = event.action === 'mute';
              setMembers((prev) =>
                prev.map((m) =>
                  m.userId === event.targetUserId ? { ...m, moderationMuted: muted } : m,
                ),
              );
              if (event.targetUserId === selfUserId) {
                setModerationMuted(muted);
              }
            } else if (
              event.targetUserId &&
              (event.action === 'kick' || event.action === 'ban' || event.action === 'deny_waiting') &&
              event.targetUserId !== selfUserId
            ) {
              setMembers((prev) => prev.filter((m) => m.userId !== event.targetUserId));
            } else if (event.targetUserId && event.action === 'admit') {
              setMembers((prev) =>
                prev.map((m) =>
                  m.userId === event.targetUserId ? { ...m, membershipStatus: 'admitted' } : m,
                ),
              );
              if (event.targetUserId === selfUserId) {
                onNotifyRef.current({
                  type: 'success',
                  title: 'Admitted to room',
                  description: 'Connecting your voice audio…',
                });
                setReconnectTick((prev) => prev + 1);
                return;
              }
            } else if (event.targetUserId && event.action === 'move_to_waiting') {
              setMembers((prev) =>
                prev.map((m) =>
                  m.userId === event.targetUserId ? { ...m, membershipStatus: 'waiting' } : m,
                ),
              );
              if (event.targetUserId !== selfUserId) {
                markPeerOffline(event.targetUserId);
              } else {
                onNotifyRef.current({
                  type: 'warning',
                  title: 'Moved to Waiting Room',
                  description: 'Wait for the owner or a moderator to let you back in.',
                });
                setReconnectTick((prev) => prev + 1);
                return;
              }
            }
            refreshState();
            if (event.targetUserId === selfUserId) {
              if (event.action === 'mute') {
                onNotifyRef.current({
                  type: 'warning',
                  title: 'Moderation mute applied',
                  description: 'An administrator muted your microphone.',
                });
              } else if (event.action === 'unmute') {
                onNotifyRef.current({
                  type: 'success',
                  title: 'Moderation mute lifted',
                  description: 'You can unmute yourself again.',
                });
              } else if (event.action === 'kick' || event.action === 'ban' || event.action === 'deny_waiting') {
                if (!exitedRef.current) {
                  exitedRef.current = true;
                  onKickedRef.current(
                    event.action === 'ban'
                      ? 'You were banned from this room.'
                      : event.action === 'deny_waiting'
                        ? 'You were removed from the waiting room.'
                        : 'You were kicked from this room.',
                  );
                }
              }
            }
          })
          .subscribe((status, err) => {
            if (cancelled) return;
            console.info('[GameVoice] Realtime status:', status, err ?? '');
            setSignalingState(err?.message ? `${status}: ${err.message}` : status);

            if (status === 'SUBSCRIBED') {
              setConnectionAvailable(true);
              if (!amWaiting) {
                // Announce presence to all existing peers in the room.
                channel.send({
                  type: 'broadcast',
                  event: 'peer_hello',
                  payload: { from: selfUserId },
                });
              } else {
                // Notify admins so the waiting queue updates immediately.
                channel.send({
                  type: 'broadcast',
                  event: 'room_updated',
                  payload: {},
                });
              }
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              setConnectionAvailable(false);
              if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                onNotifyRef.current({
                  type: 'error',
                  title: 'Realtime signaling error',
                  description: err?.message ?? `Channel status: ${status}`,
                });
              }
              if (!cancelled && !exitedRef.current && !retryTimer) {
                retryTimer = window.setTimeout(() => {
                  retryTimer = null;
                  if (!cancelled && !exitedRef.current) {
                    setReconnectTick((prev) => prev + 1);
                  }
                }, 2500);
              }
            }
          });

        // Capture real microphone stream in parallel (audio only, admitted members only).
        if (amWaiting) {
          setOnlineUserIds(new Set());
          setPeerStatuses({});
          setSpeakingMap({});
        }
        if (!amWaiting && engine) {
          if (isWebRTCSupported()) {
            navigator.mediaDevices
              .getUserMedia({
                audio: {
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: true,
                  ...(audioSettings.selectedDeviceId && audioSettings.selectedDeviceId !== 'default'
                    ? { deviceId: { ideal: audioSettings.selectedDeviceId } }
                    : {}),
                },
                video: false,
              })
              .then((stream) => {
                if (cancelled) {
                  stream.getTracks().forEach((t) => t.stop());
                  return;
                }
                engine.setLocalStream(stream);
                setMicrophonePermissionGranted(true);

                const cleanupLocal = createSpeakingMonitor(stream, (speaking) => {
                  setLocalSpeaking(speaking);
                });
                speakingCleanupsRef.current.set(selfUserId, cleanupLocal);
              })
              .catch(() => {
                if (cancelled) return;
                setMicrophonePermissionGranted(false);
                onNotifyRef.current({
                  type: 'warning',
                  title: 'Microphone unavailable',
                  description:
                    'You joined in listen-only mode. Allow microphone access in browser settings to speak.',
                });
              });
          } else {
            setMicrophonePermissionGranted(false);
            onNotifyRef.current({
              type: 'error',
              title: 'WebRTC unsupported',
              description: 'Your browser does not support WebRTC audio.',
            });
          }
        } else {
          setMicrophonePermissionGranted(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to connect to room.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    const startTimer = window.setTimeout(() => {
      if (!cancelled) {
        init();
      }
    }, 50);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      if (retryTimer) {
        window.clearTimeout(retryTimer);
      }
      setConnectionAvailable(false);
      for (const cleanup of speakingCleanupsRef.current.values()) {
        cleanup();
      }
      speakingCleanupsRef.current.clear();

      engineRef.current?.destroy();
      engineRef.current = null;

      if (channelRef.current) {
        const ch = channelRef.current;
        channelRef.current = null;
        if (ch.state === 'joined') {
          ch.send({
            type: 'broadcast',
            event: 'peer_leave',
            payload: { from: selfUserId },
          });
        }
        void getSupabaseClient().removeChannel(ch);
      }
    };
  }, [roomId, selfUserId, audioSettings.selectedDeviceId, refreshState, reconnectTick]);

  const toggleSelfMute = useCallback(async () => {
    const nextSelfMuted = !selfMuted;
    setSelfMuted(nextSelfMuted);
    setMembers((prev) =>
      prev.map((m) => (m.userId === selfUserId ? { ...m, selfMuted: nextSelfMuted } : m)),
    );
    broadcastEvent('member_mute_changed', { userId: selfUserId, selfMuted: nextSelfMuted });
    try {
      const updated = await updateSelfMuteRpc(roomId, nextSelfMuted);
      setSelfMuted(updated.selfMuted);
      setModerationMuted(updated.moderationMuted);
      setMembers((prev) =>
        prev.map((m) =>
          m.userId === selfUserId
            ? { ...m, selfMuted: updated.selfMuted, moderationMuted: updated.moderationMuted }
            : m,
        ),
      );
      broadcastEvent('member_mute_changed', { userId: selfUserId, selfMuted: updated.selfMuted });
      broadcastEvent('room_updated', {});
    } catch (err) {
      setSelfMuted(!nextSelfMuted);
      setMembers((prev) =>
        prev.map((m) => (m.userId === selfUserId ? { ...m, selfMuted: !nextSelfMuted } : m)),
      );
      broadcastEvent('member_mute_changed', { userId: selfUserId, selfMuted: !nextSelfMuted });
      onNotify({
        type: 'error',
        title: 'Mute update failed',
        description: err instanceof Error ? err.message : 'Could not update mute status.',
      });
    }
  }, [roomId, selfUserId, selfMuted, broadcastEvent, onNotify]);

  const leave = useCallback(async () => {
    exitedRef.current = true;
    broadcastEvent('peer_leave', { from: selfUserId, permanent: true });
    try {
      await leaveRoomRpc(roomId);
      broadcastEvent('room_updated', {});
    } catch {
      // Still clean up locally even if network fails on leave.
    }
  }, [roomId, selfUserId, broadcastEvent]);

  const participants: Participant[] = useMemo(() => {
    return members.map((member) => {
      const isSelf = member.userId === selfUserId;
      const isOnline = isSelf ? connectionAvailable : onlineUserIds.has(member.userId);
      const connectionStatus: ConnectionStatus = isSelf
        ? connectionAvailable
          ? 'connected'
          : 'connecting'
        : !isOnline
          ? 'disconnected'
          : peerStatuses[member.userId] ?? 'connecting';

      return {
        ...member,
        isSpeaking: isSelf
          ? microphoneAllowed && localSpeaking
          : Boolean(speakingMap[member.userId] && !member.selfMuted && !member.moderationMuted),
        connectionStatus,
      };
    });
  }, [
    members,
    selfUserId,
    connectionAvailable,
    onlineUserIds,
    peerStatuses,
    microphoneAllowed,
    localSpeaking,
    speakingMap,
  ]);

  // Broadcast peer_leave cleanly if the browser tab is closed without clicking Leave.
  useEffect(() => {
    const onBeforeUnload = () => {
      const ch = channelRef.current;
      if (ch && ch.state === 'joined') {
        ch.send({
          type: 'broadcast',
          event: 'peer_leave',
          payload: { from: selfUserId },
        });
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [selfUserId]);

  const reconnect = useCallback(() => {
    setReconnectTick((prev) => prev + 1);
  }, []);

  return {
    room,
    me,
    participants,
    loading,
    error,
    micState,
    signalingState,
    reconnect,
    microphoneAllowed,
    pushToTalkActive,
    setManualPttActive,
    toggleSelfMute,
    refreshState,
    broadcastEvent,
    leave,
  };
}
