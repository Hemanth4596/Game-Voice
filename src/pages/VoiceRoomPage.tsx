import {
  Check,
  Clock,
  Copy,
  Crown,
  Loader2,
  Lock,
  LogOut,
  Mic,
  MicOff,
  Radio,
  Settings,
  Shield,
  ShieldAlert,
  ShieldBan,
  ShieldOff,
  UserMinus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { RoomSettingsModal } from '../components/room/RoomSettingsModal';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Modal } from '../components/ui/Modal';
import { useApp } from '../context/AppContext';
import { useVoiceRoom } from '../hooks/useVoiceRoom';
import { moderateMember, updateRoomSettings, type ModerationAction } from '../services/roomService';
import type { Participant } from '../types';
import { describeMicrophoneBlockReason } from '../utils/microphone';
import { copyToClipboard, formatKeyCode } from '../utils/validation';

interface VoiceRoomPageProps {
  roomId: string;
  selfUserId: string;
  onExitRoom: (reason?: string) => void;
}

function formatRemaining(expiresAt: string, nowMs: number): string {
  const diff = Math.max(0, new Date(expiresAt).getTime() - nowMs);
  const hours = Math.floor(diff / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  return `${hours}h ${minutes}m left`;
}

export function VoiceRoomPage({ roomId, selfUserId, onExitRoom }: VoiceRoomPageProps) {
  const { audioSettings, navigate, pushToast } = useApp();
  const [selectedParticipant, setSelectedParticipant] = useState<Participant | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const {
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
  } = useVoiceRoom({
    roomId,
    selfUserId,
    audioSettings,
    onKickedOrExpired: (reason) => {
      pushToast({ type: 'warning', title: 'Disconnected', description: reason });
      onExitRoom(reason);
    },
    onNotify: pushToast,
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const blockReason = describeMicrophoneBlockReason(micState, audioSettings.mode);
  const canModerateTarget = useMemo(() => {
    if (!me || !selectedParticipant || selectedParticipant.userId === selfUserId) return false;
    if (me.role === 'owner') return true;
    if (me.role === 'moderator' && selectedParticipant.role === 'member') return true;
    return false;
  }, [me, selectedParticipant, selfUserId]);

  async function handleModeration(action: ModerationAction) {
    if (!selectedParticipant || !room) return;
    try {
      await moderateMember(
        room.id,
        selectedParticipant.userId,
        action,
        '',
        action === 'ban' && me?.role === 'moderator' ? 60 : undefined,
      );
      broadcastEvent('moderation_event', {
        targetUserId: selectedParticipant.userId,
        action,
      });
      await refreshState();
      pushToast({
        type: 'success',
        title: `Action applied: ${action.replace(/_/g, ' ')}`,
        description: selectedParticipant.displayName,
      });
      setSelectedParticipant(null);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Moderation action failed',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleLeave() {
    await leave();
    onExitRoom();
  }

  if (loading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-slate-400">
        <Loader2 className="h-7 w-7 animate-spin text-violet-400" />
        <p className="text-sm">Connecting to private voice room…</p>
      </div>
    );
  }

  if (error || !room || !me) {
    return (
      <Card padding="lg" className="mx-auto mt-8 max-w-md text-center">
        <h1 className="text-lg font-semibold text-white">Could not enter room</h1>
        <p className="mt-2 text-sm text-slate-400">{error ?? 'Room state unavailable.'}</p>
        <Button className="mt-5" onClick={() => onExitRoom()}>
          Return Home
        </Button>
      </Card>
    );
  }

  const isAdmin = me.role === 'owner' || me.role === 'moderator';
  const admittedParticipants = participants.filter((p) => p.membershipStatus !== 'waiting');
  const waitingParticipants = participants.filter((p) => p.membershipStatus === 'waiting');

  async function handleWaitingAction(targetUserId: string, action: 'admit' | 'deny_waiting' | 'move_to_waiting', label: string) {
    if (!room) return;
    try {
      await moderateMember(room.id, targetUserId, action);
      broadcastEvent('moderation_event', { targetUserId, action });
      await refreshState();
      pushToast({
        type: 'success',
        title:
          action === 'admit'
            ? 'Participant admitted'
            : action === 'deny_waiting'
              ? 'Removed from waiting room'
              : 'Moved to waiting room',
        description: label,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Waiting room action failed',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleToggleWaitingRoom() {
    if (!room || !isAdmin) return;
    const next = !room.waitingRoomEnabled;
    try {
      await updateRoomSettings(room.id, { waitingRoomEnabled: next });
      broadcastEvent('room_updated', {});
      await refreshState();
      pushToast({
        type: 'info',
        title: next ? 'Waiting Room enabled' : 'Waiting Room disabled',
        description: next
          ? 'New members will wait for approval before joining voice.'
          : 'New members can enter voice directly.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Could not toggle Waiting Room',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  if (me.membershipStatus === 'waiting') {
    return (
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-6 py-8">
        <Card padding="lg" className="w-full space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <Clock className="h-7 w-7" />
          </div>
          <div>
            <Badge variant="amber" className="mb-3">
              Waiting Room
            </Badge>
            <h1 className="text-2xl font-bold text-white">
              Please wait — you&apos;re in the waiting room
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Someone in <span className="font-medium text-slate-200">{room.roomName}</span> should
              let you in soon.
            </p>
            <p className="mt-2 font-mono text-xs text-slate-500">Room ID: {room.id}</p>
          </div>
          <div className="flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
            <span>
              {micState.connectionAvailable
                ? 'Connected — waiting for approval…'
                : `Signaling: ${signalingState}`}
            </span>
          </div>
          <Button variant="danger" fullWidth leftIcon={<LogOut className="h-4 w-4" />} onClick={handleLeave}>
            Leave Waiting Room
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6">
      {/* Room Header */}
      <Card padding="md" className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-bold text-white">{room.roomName}</h1>
            {room.isLocked ? (
              <Badge variant="amber">
                <Lock className="h-3 w-3" /> Locked
              </Badge>
            ) : null}
            <Badge variant={micState.connectionAvailable ? 'emerald' : 'amber'}>
              <Radio className="h-3 w-3" />
              {micState.connectionAvailable ? 'Live' : 'Connecting'}
            </Badge>
            <Badge
              variant="blue"
              className="hidden sm:inline-flex"
            >
              <Lock className="h-3 w-3" />
              <span title="Peer-to-peer WebRTC voice is end-to-end encrypted using DTLS-SRTP. Audio never passes through Supabase or Vercel.">
                E2E Encrypted
              </span>
            </Badge>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <button
              type="button"
              onClick={async () => {
                const ok = await copyToClipboard(room.id);
                if (ok) pushToast({ type: 'success', title: 'Room ID copied', description: room.id });
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-[#080c17] px-2 py-1 font-mono text-slate-200 transition-colors hover:border-violet-500/50"
            >
              {room.id}
              <Copy className="h-3 w-3 text-slate-400" />
            </button>

            <span className="inline-flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-violet-400" />
              <span className="font-mono text-slate-200">
                {admittedParticipants.length}/{room.maxParticipants}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-blue-400" />
              {formatRemaining(room.expiresAt, nowMs)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin ? (
            <>
              <Button
                variant={room.waitingRoomEnabled ? 'primary' : 'secondary'}
                size="sm"
                leftIcon={<Clock className="h-4 w-4" />}
                onClick={handleToggleWaitingRoom}
              >
                Waiting: {room.waitingRoomEnabled ? 'On' : 'Off'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Settings className="h-4 w-4" />}
                onClick={() => setSettingsOpen(true)}
              >
                Room Admin
              </Button>
            </>
          ) : null}
          <Button
            variant="danger"
            size="sm"
            leftIcon={<LogOut className="h-4 w-4" />}
            onClick={handleLeave}
          >
            Leave
          </Button>
        </div>
      </Card>

      {/* Moderation mute banner */}
      {micState.moderationMuted ? (
        <div className="flex items-center gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <ShieldAlert className="h-5 w-5 shrink-0 text-rose-400" />
          <span>
            Your microphone is <strong>moderation-muted</strong> by a room administrator. Self-unmute
            and Push-to-Talk are disabled until the restriction is lifted.
          </span>
        </div>
      ) : null}

      {/* Waiting Room Queue (Owner & Moderators) */}
      {isAdmin && waitingParticipants.length > 0 ? (
        <Card padding="md" className="border-amber-500/30 bg-amber-500/5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-amber-100">
                Waiting Room ({waitingParticipants.length})
              </h2>
            </div>
            <Badge variant="amber">Needs approval</Badge>
          </div>
          <div className="space-y-2">
            {waitingParticipants.map((wp) => (
              <div
                key={wp.userId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#080c17] px-3.5 py-2.5"
              >
                <span className="text-sm font-medium text-white">{wp.displayName}</span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    leftIcon={<Check className="h-3.5 w-3.5" />}
                    onClick={() => handleWaitingAction(wp.userId, 'admit', wp.displayName)}
                  >
                    Admit
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<X className="h-3.5 w-3.5" />}
                    onClick={() => handleWaitingAction(wp.userId, 'deny_waiting', wp.displayName)}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Participant Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {admittedParticipants.map((p) => {
          const isSelf = p.userId === selfUserId;
          const clickable = !isSelf && (me.role === 'owner' || (me.role === 'moderator' && p.role === 'member'));

          return (
            <button
              key={p.userId}
              type="button"
              disabled={!clickable}
              onClick={() => setSelectedParticipant(p)}
              className={[
                'flex items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-all',
                p.isSpeaking
                  ? 'border-emerald-400/70 bg-emerald-500/10 shadow-lg shadow-emerald-950/30'
                  : 'border-slate-800/90 bg-[#0b1020]/90',
                clickable ? 'hover:border-violet-500/60 hover:bg-[#10172d]' : 'cursor-default',
              ].join(' ')}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={[
                    'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-semibold',
                    p.isSpeaking
                      ? 'bg-emerald-500/25 text-emerald-200 ring-2 ring-emerald-400/60'
                      : 'bg-gradient-to-br from-violet-600/30 to-blue-600/30 text-violet-100',
                  ].join(' ')}
                >
                  {p.displayName.slice(0, 2).toUpperCase()}
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-white">
                      {p.displayName}
                      {isSelf ? <span className="ml-1 text-xs text-slate-400">(you)</span> : null}
                    </span>
                    {p.role === 'owner' ? (
                      <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-label="Owner" />
                    ) : p.role === 'moderator' ? (
                      <Shield className="h-3.5 w-3.5 shrink-0 text-blue-400" aria-label="Moderator" />
                    ) : null}
                  </div>

                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {p.moderationMuted
                      ? 'Moderation muted'
                      : p.selfMuted
                        ? 'Self-muted'
                        : p.isSpeaking
                          ? 'Speaking'
                          : p.connectionStatus === 'connected'
                            ? 'Connected'
                            : p.connectionStatus === 'failed'
                              ? 'Connection failed'
                              : p.connectionStatus === 'connecting'
                                ? 'Connecting…'
                                : 'Disconnected'}
                  </p>
                </div>
              </div>

              <span className="shrink-0">
                {p.moderationMuted ? (
                  <ShieldAlert className="h-4 w-4 text-rose-400" />
                ) : p.selfMuted ? (
                  <MicOff className="h-4 w-4 text-slate-500" />
                ) : p.isSpeaking ? (
                  <Volume2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Mic className="h-4 w-4 text-slate-400" />
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Bottom Audio Control Bar */}
      <Card padding="sm" className="sticky bottom-4 mt-auto flex flex-col justify-between gap-3 border-slate-700/80 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3 px-2">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              microphoneAllowed ? 'bg-emerald-400 shadow-sm shadow-emerald-400' : 'bg-slate-600'
            }`}
          />
          <div className="text-xs">
            <p className="font-medium text-slate-100">
              {microphoneAllowed ? 'Transmitting audio' : blockReason ?? 'Microphone paused'}
            </p>
            <p className="text-slate-400">
              {!micState.connectionAvailable ? (
                <span className="text-amber-300">Signaling: {signalingState}</span>
              ) : (
                <>
                  Mode:{' '}
                  {audioSettings.mode === 'push-to-talk'
                    ? `Push-to-Talk (${formatKeyCode(audioSettings.pushToTalkKey)})`
                    : 'Normal'}
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!micState.connectionAvailable ? (
            <Button variant="secondary" size="sm" onClick={reconnect}>
              Reconnect
            </Button>
          ) : null}
          {audioSettings.mode === 'push-to-talk' ? (
            <Button
              variant={pushToTalkActive && microphoneAllowed ? 'primary' : 'secondary'}
              size="sm"
              disabled={micState.moderationMuted || micState.selfMuted || !micState.microphonePermissionGranted}
              title={
                micState.moderationMuted
                  ? 'Blocked by moderation mute'
                  : micState.selfMuted
                    ? 'Click Unmute first to use Push-to-Talk'
                    : `Hold ${formatKeyCode(audioSettings.pushToTalkKey)} or press and hold this button to talk`
              }
              onMouseDown={() => setManualPttActive(true)}
              onMouseUp={(e) => {
                setManualPttActive(false);
                e.currentTarget.blur();
              }}
              onMouseLeave={() => setManualPttActive(false)}
              onTouchStart={() => setManualPttActive(true)}
              onTouchEnd={(e) => {
                setManualPttActive(false);
                e.currentTarget.blur();
              }}
              leftIcon={<Mic className="h-4 w-4" />}
            >
              {pushToTalkActive && microphoneAllowed
                ? 'Talking…'
                : `Hold to Talk (${formatKeyCode(audioSettings.pushToTalkKey)})`}
            </Button>
          ) : null}

          <Button
            variant={micState.selfMuted || micState.moderationMuted ? 'secondary' : 'primary'}
            size="md"
            disabled={micState.moderationMuted}
            leftIcon={
              micState.selfMuted || micState.moderationMuted ? (
                <MicOff className="h-4 w-4" />
              ) : (
                <Mic className="h-4 w-4" />
              )
            }
            onClick={toggleSelfMute}
          >
            {micState.moderationMuted
              ? 'Mod-Muted'
              : micState.selfMuted
                ? 'Unmute'
                : 'Mute'}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate('settings')}
            aria-label="Audio settings"
          >
            <Settings className="h-4 w-4" />
          </Button>
        </div>
      </Card>

      {/* Participant Moderation Modal */}
      <Modal
        open={Boolean(selectedParticipant && canModerateTarget)}
        onClose={() => setSelectedParticipant(null)}
        title={selectedParticipant?.displayName ?? 'Participant'}
        description={`Role: ${selectedParticipant?.role ?? 'member'}`}
      >
        {selectedParticipant ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {selectedParticipant.moderationMuted ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Volume2 className="h-4 w-4 text-emerald-400" />}
                onClick={() => handleModeration('unmute')}
              >
                Remove Mod-Mute
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<VolumeX className="h-4 w-4 text-amber-400" />}
                onClick={() => handleModeration('mute')}
              >
                Moderation Mute
              </Button>
            )}

            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Clock className="h-4 w-4 text-amber-400" />}
              onClick={() => handleModeration('move_to_waiting')}
            >
              Move to Waiting
            </Button>

            <Button
              variant="secondary"
              size="sm"
              leftIcon={<UserMinus className="h-4 w-4 text-rose-400" />}
              onClick={() => handleModeration('kick')}
            >
              Kick
            </Button>

            <Button
              variant="danger"
              size="sm"
              leftIcon={<ShieldBan className="h-4 w-4" />}
              onClick={() => handleModeration('ban')}
            >
              {me.role === 'moderator' ? 'Temp Ban (60m)' : 'Ban'}
            </Button>

            {me.role === 'owner' ? (
              selectedParticipant.role === 'moderator' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<ShieldOff className="h-4 w-4 text-slate-300" />}
                  onClick={() => handleModeration('demote')}
                >
                  Remove Mod
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Shield className="h-4 w-4 text-blue-400" />}
                  onClick={() => handleModeration('promote')}
                >
                  Promote to Mod
                </Button>
              )
            ) : null}

            {me.role === 'owner' ? (
              <Button
                variant="secondary"
                size="sm"
                className="sm:col-span-2"
                leftIcon={<Crown className="h-4 w-4 text-amber-400" />}
                onClick={() => handleModeration('transfer_ownership')}
              >
                Transfer Ownership
              </Button>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <RoomSettingsModal
        open={settingsOpen}
        room={room}
        myRole={me.role}
        onClose={() => setSettingsOpen(false)}
        onRoomUpdated={refreshState}
        onRoomDeleted={() => {
          setSettingsOpen(false);
          pushToast({ type: 'info', title: 'Room deleted' });
          onExitRoom();
        }}
        onBroadcast={broadcastEvent}
        onNotify={pushToast}
      />
    </div>
  );
}
