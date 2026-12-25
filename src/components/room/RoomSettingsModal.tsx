import { Copy, History, KeyRound, Lock, RefreshCw, ShieldBan, Trash2, Unlock } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  deleteRoom,
  listModerationLogs,
  listRoomBans,
  rotateRoomPassword,
  unbanMember,
  updateRoomSettings,
  type RoomBanEntry,
} from '../../services/roomService';
import type { ModerationLogEntry, Role, RoomSummary } from '../../types';
import { MAX_ROOM_CAPACITY } from '../../utils/constants';
import { copyToClipboard, validateRoomName } from '../../utils/validation';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';

interface RoomSettingsModalProps {
  open: boolean;
  room: RoomSummary;
  myRole: Role;
  onClose: () => void;
  onRoomUpdated: () => void;
  onRoomDeleted: () => void;
  onBroadcast: (event: string, payload?: Record<string, unknown>) => void;
  onNotify: (toast: {
    type: 'info' | 'success' | 'warning' | 'error';
    title: string;
    description?: string;
  }) => void;
}

export function RoomSettingsModal({
  open,
  room,
  myRole,
  onClose,
  onRoomUpdated,
  onRoomDeleted,
  onBroadcast,
  onNotify,
}: RoomSettingsModalProps) {
  const isOwner = myRole === 'owner';
  const [roomName, setRoomName] = useState(room.roomName);
  const [maxParticipants, setMaxParticipants] = useState(room.maxParticipants);
  const [isLocked, setIsLocked] = useState(room.isLocked);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(Boolean(room.waitingRoomEnabled));
  const [rotatedPassword, setRotatedPassword] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bans, setBans] = useState<RoomBanEntry[]>([]);
  const [logs, setLogs] = useState<ModerationLogEntry[]>([]);
  const [tab, setTab] = useState<'general' | 'bans' | 'logs'>('general');

  useEffect(() => {
    if (!open) return;
    setRoomName(room.roomName);
    setMaxParticipants(room.maxParticipants);
    setIsLocked(room.isLocked);
    setWaitingRoomEnabled(Boolean(room.waitingRoomEnabled));
    setConfirmDelete(false);
    setRotatedPassword(null);

    if (myRole === 'owner' || myRole === 'moderator') {
      listRoomBans(room.id)
        .then(setBans)
        .catch(() => setBans([]));
      listModerationLogs(room.id)
        .then(setLogs)
        .catch(() => setLogs([]));
    }
  }, [open, room, myRole]);

  async function handleSaveGeneral() {
    if (!isOwner) return;
    const check = validateRoomName(roomName);
    if (!check.valid) {
      onNotify({ type: 'error', title: 'Invalid room name', description: check.error });
      return;
    }

    setSaving(true);
    try {
      await updateRoomSettings(room.id, {
        roomName: check.sanitized,
        isLocked,
        maxParticipants,
        waitingRoomEnabled,
      });
      onBroadcast('room_updated', {});
      onRoomUpdated();
      onNotify({ type: 'success', title: 'Room settings saved' });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Could not save settings',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleRotatePassword() {
    if (!isOwner) return;
    setSaving(true);
    try {
      const nextPass = await rotateRoomPassword(room.id);
      setRotatedPassword(nextPass);
      onNotify({
        type: 'success',
        title: 'Password rotated',
        description: 'Copy and share the new password. It will only be shown once.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Password rotation failed',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleUnban(userId: string) {
    try {
      await unbanMember(room.id, userId);
      setBans((prev) => prev.filter((b) => b.userId !== userId));
      onNotify({ type: 'success', title: 'User unbanned' });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Could not unban user',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleDeleteRoom() {
    if (!isOwner) return;
    setSaving(true);
    try {
      onBroadcast('room_closed', {});
      await deleteRoom(room.id);
      onRoomDeleted();
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Could not delete room',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Room Administration"
      description={`Room ID: ${room.id} • Expires ${new Date(room.expiresAt).toLocaleString()}`}
    >
      <div className="mb-4 flex gap-1.5 rounded-xl bg-[#080c17] p-1">
        <button
          type="button"
          onClick={() => setTab('general')}
          className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
            tab === 'general' ? 'bg-violet-600/30 text-violet-200' : 'text-slate-400 hover:text-white'
          }`}
        >
          General
        </button>
        <button
          type="button"
          onClick={() => setTab('bans')}
          className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
            tab === 'bans' ? 'bg-violet-600/30 text-violet-200' : 'text-slate-400 hover:text-white'
          }`}
        >
          Bans ({bans.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('logs')}
          className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
            tab === 'logs' ? 'bg-violet-600/30 text-violet-200' : 'text-slate-400 hover:text-white'
          }`}
        >
          History
        </button>
      </div>

      {tab === 'general' ? (
        <div className="space-y-4">
          <Input
            label="Room Name"
            value={roomName}
            disabled={!isOwner}
            maxLength={40}
            onChange={(e) => setRoomName(e.target.value)}
          />

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium uppercase tracking-wider text-slate-400">
                Max Participants
              </span>
              <span className="font-mono text-violet-300">
                {maxParticipants} / {MAX_ROOM_CAPACITY}
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={MAX_ROOM_CAPACITY}
              value={maxParticipants}
              disabled={!isOwner}
              onChange={(e) => setMaxParticipants(Number(e.target.value))}
              className="w-full accent-violet-500 disabled:opacity-50"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#080c17] p-3">
            <div className="flex items-center gap-2 text-sm text-slate-200">
              {isLocked ? <Lock className="h-4 w-4 text-amber-400" /> : <Unlock className="h-4 w-4 text-emerald-400" />}
              <span>{isLocked ? 'Room is locked' : 'Room is open'}</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={!isOwner}
              onClick={() => setIsLocked((prev) => !prev)}
            >
              {isLocked ? 'Unlock' : 'Lock'}
            </Button>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#080c17] p-3">
            <div>
              <p className="text-sm text-slate-200">Waiting Room</p>
              <p className="text-[11px] text-slate-500">
                {waitingRoomEnabled
                  ? 'New members wait for approval'
                  : 'New members enter voice directly'}
              </p>
            </div>
            <Button
              variant={waitingRoomEnabled ? 'primary' : 'secondary'}
              size="sm"
              disabled={saving || (myRole !== 'owner' && myRole !== 'moderator')}
              onClick={async () => {
                const next = !waitingRoomEnabled;
                setWaitingRoomEnabled(next);
                if (!isOwner) {
                  setSaving(true);
                  try {
                    await updateRoomSettings(room.id, { waitingRoomEnabled: next });
                    onBroadcast('room_updated', {});
                    onRoomUpdated();
                    onNotify({
                      type: 'success',
                      title: next ? 'Waiting Room enabled' : 'Waiting Room disabled',
                    });
                  } catch (err) {
                    setWaitingRoomEnabled(!next);
                    onNotify({
                      type: 'error',
                      title: 'Could not update Waiting Room',
                      description: err instanceof Error ? err.message : undefined,
                    });
                  } finally {
                    setSaving(false);
                  }
                }
              }}
            >
              {waitingRoomEnabled ? 'On' : 'Off'}
            </Button>
          </div>

          {isOwner ? (
            <>
              <Button fullWidth onClick={handleSaveGeneral} disabled={saving}>
                Save Changes
              </Button>

              <div className="space-y-2 rounded-xl border border-slate-800 bg-[#080c17] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-slate-300">
                    <KeyRound className="h-3.5 w-3.5 text-violet-400" />
                    <span>Rotate room password</span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={saving}
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={handleRotatePassword}
                  >
                    Rotate
                  </Button>
                </div>

                {rotatedPassword ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
                    <code className="font-mono text-xs text-emerald-200">{rotatedPassword}</code>
                    <Button
                      variant="ghost"
                      size="sm"
                      leftIcon={<Copy className="h-3.5 w-3.5" />}
                      onClick={async () => {
                        const ok = await copyToClipboard(rotatedPassword);
                        if (ok) onNotify({ type: 'success', title: 'New password copied' });
                      }}
                    >
                      Copy
                    </Button>
                  </div>
                ) : null}
              </div>

              <div className="border-t border-slate-800 pt-3">
                {!confirmDelete ? (
                  <Button
                    variant="danger"
                    fullWidth
                    size="sm"
                    leftIcon={<Trash2 className="h-4 w-4" />}
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete / Close Room
                  </Button>
                ) : (
                  <div className="space-y-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3">
                    <p className="text-xs text-rose-200">
                      This will immediately disconnect all participants and close the room.
                    </p>
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        fullWidth
                        onClick={() => setConfirmDelete(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        fullWidth
                        disabled={saving}
                        onClick={handleDeleteRoom}
                      >
                        Confirm Delete
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              Only the room owner can modify room settings, rotate the password, or delete the room.
            </p>
          )}
        </div>
      ) : null}

      {tab === 'bans' ? (
        <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
          {bans.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-slate-500">
              <ShieldBan className="h-6 w-6 text-slate-600" />
              <span>No active bans in this room.</span>
            </div>
          ) : (
            bans.map((ban) => (
              <div
                key={ban.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#080c17] p-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs text-slate-200">{ban.userId}</p>
                  <p className="text-[11px] text-slate-500">
                    {ban.expiresAt
                      ? `Expires ${new Date(ban.expiresAt).toLocaleString()}`
                      : 'Permanent'}
                  </p>
                </div>
                {isOwner ? (
                  <Button variant="secondary" size="sm" onClick={() => handleUnban(ban.userId)}>
                    Unban
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : null}

      {tab === 'logs' ? (
        <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
          {logs.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-slate-500">
              <History className="h-6 w-6 text-slate-600" />
              <span>No moderation actions recorded yet.</span>
            </div>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#080c17] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <Badge variant="neutral">{entry.action.replace(/_/g, ' ')}</Badge>
                </div>
                <span className="shrink-0 text-[11px] text-slate-500">
                  {new Date(entry.createdAt).toLocaleTimeString()}
                </span>
              </div>
            ))
          )}
        </div>
      ) : null}
    </Modal>
  );
}
