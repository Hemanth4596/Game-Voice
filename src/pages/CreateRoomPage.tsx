import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Hash,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  Share2,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { useApp } from '../context/AppContext';
import { ensureAnonymousSession } from '../services/authService';
import { createRoom } from '../services/roomService';
import type { CreatedRoomCredentials } from '../types';
import {
  DEFAULT_ROOM_CAPACITY,
  isSupabaseConfigured,
  MAX_ROOM_CAPACITY,
  ROOM_EXPIRATION_HOURS,
} from '../utils/constants';
import {
  copyToClipboard,
  validateDisplayName,
  validateOptionalCustomPassword,
  validateOptionalCustomRoomId,
  validateRoomName,
} from '../utils/validation';

export function CreateRoomPage() {
  const { displayName, setDisplayName, navigate, enterRoom, pushToast } = useApp();
  const [roomName, setRoomName] = useState(() =>
    displayName.trim() ? `${displayName.trim()}'s Room`.slice(0, 40) : '',
  );
  const [roomNameEdited, setRoomNameEdited] = useState(false);
  const [customRoomId, setCustomRoomId] = useState('');
  const [customPassword, setCustomPassword] = useState('');
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState(DEFAULT_ROOM_CAPACITY);
  const [errors, setErrors] = useState<{
    displayName?: string;
    roomName?: string;
    customRoomId?: string;
    customPassword?: string;
  }>({});
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<{ creds: CreatedRoomCredentials; userId: string } | null>(
    null,
  );

  const supabaseReady = isSupabaseConfigured();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nameCheck = validateDisplayName(displayName);
    const roomCheck = validateRoomName(roomName);
    const idCheck = validateOptionalCustomRoomId(customRoomId);
    const passCheck = validateOptionalCustomPassword(customPassword);

    if (!nameCheck.valid || !roomCheck.valid || !idCheck.valid || !passCheck.valid) {
      setErrors({
        displayName: nameCheck.error,
        roomName: roomCheck.error,
        customRoomId: idCheck.error,
        customPassword: passCheck.error,
      });
      return;
    }

    setErrors({});
    setDisplayName(nameCheck.sanitized);

    if (!supabaseReady) {
      pushToast({
        type: 'warning',
        title: 'Supabase setup required',
        description:
          'Configure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const user = await ensureAnonymousSession();
      const creds = await createRoom(
        roomCheck.sanitized,
        nameCheck.sanitized,
        maxParticipants,
        idCheck.sanitized,
        passCheck.sanitized,
        waitingRoomEnabled,
      );
      setCreated({ creds, userId: user.id });
      pushToast({
        type: 'success',
        title: 'Room created',
        description: 'Save the password now — it cannot be retrieved later.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Could not create room',
        description: err instanceof Error ? err.message : 'Unexpected error.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (created) {
    const { room, password } = created.creds;
    const inviteText = `Join my GameVoice room!\nRoom: ${room.roomName}\nRoom ID: ${room.id}\nPassword: ${password}\nURL: ${window.location.origin}\nExpires: ${new Date(room.expiresAt).toLocaleString()}`;

    return (
      <div className="mx-auto w-full max-w-xl space-y-6">
        <div className="flex items-center justify-between">
          <Badge variant="emerald">
            <CheckCircle2 className="h-3.5 w-3.5" /> Room Created
          </Badge>
          <span className="text-xs text-slate-400">
            Expires {new Date(room.expiresAt).toLocaleString()}
          </span>
        </div>

        <Card padding="lg" className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">{room.roomName}</h1>
            <p className="mt-1.5 text-sm text-amber-200/90">
              Save this password now. It is securely hashed on the backend and{' '}
              <strong>cannot be retrieved again</strong>.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#080c17] p-3.5">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Room ID</p>
                <p className="mt-0.5 font-mono text-lg font-semibold text-white">{room.id}</p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Copy className="h-3.5 w-3.5" />}
                onClick={async () => {
                  const ok = await copyToClipboard(room.id);
                  if (ok) pushToast({ type: 'success', title: 'Room ID copied' });
                }}
              >
                Copy ID
              </Button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#080c17] p-3.5">
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-slate-500">
                  Room Password (Shown Once)
                </p>
                <p className="mt-0.5 break-all font-mono text-base font-semibold text-violet-300">
                  {password}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Copy className="h-3.5 w-3.5" />}
                onClick={async () => {
                  const ok = await copyToClipboard(password);
                  if (ok) pushToast({ type: 'success', title: 'Password copied' });
                }}
              >
                Copy
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              leftIcon={<Share2 className="h-4 w-4" />}
              onClick={async () => {
                const ok = await copyToClipboard(inviteText);
                if (ok) {
                  pushToast({
                    type: 'success',
                    title: 'Invitation copied',
                    description: 'Share these details with your friends.',
                  });
                }
              }}
            >
              Share Invite
            </Button>
            <Button
              size="lg"
              fullWidth
              rightIcon={<ArrowRight className="h-4 w-4" />}
              onClick={() => enterRoom(room.id, created.userId)}
            >
              Enter Room
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="sm"
          leftIcon={<ArrowLeft className="h-4 w-4" />}
          onClick={() => navigate('landing')}
        >
          Back
        </Button>
        <Badge variant="violet">Room Owner</Badge>
      </div>

      <Card padding="lg">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-white">Create a Private Room</h1>
          <p className="mt-1.5 text-sm text-slate-400">
            A unique room ID and strong random password will be generated on the backend and shown
            once after creation.
          </p>
        </div>

        {!supabaseReady ? (
          <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-200">
            <Database className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-medium text-amber-100">Supabase backend not connected yet</p>
              <p className="mt-0.5 text-amber-200/80">
                Add your project URL and publishable key to <code>.env.local</code> to enable room
                creation with bcrypt-hashed passwords.
              </p>
            </div>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <Input
            id="create-display-name"
            label="Your Display Name"
            placeholder="e.g. ShadowFox"
            value={displayName}
            maxLength={24}
            error={errors.displayName}
            onChange={(e) => {
              const nextName = e.target.value;
              setDisplayName(nextName);
              if (!roomNameEdited) {
                setRoomName(nextName.trim() ? `${nextName.trim()}'s Room`.slice(0, 40) : '');
                if (errors.roomName) setErrors((prev) => ({ ...prev, roomName: undefined }));
              }
              if (errors.displayName) setErrors((prev) => ({ ...prev, displayName: undefined }));
            }}
            leftIcon={<Users className="h-4 w-4" />}
          />

          <Input
            id="create-room-name"
            label="Room Name"
            placeholder="e.g. Ranked Squad Night"
            value={roomName}
            maxLength={40}
            error={errors.roomName}
            onChange={(e) => {
              setRoomNameEdited(true);
              setRoomName(e.target.value);
              if (errors.roomName) setErrors((prev) => ({ ...prev, roomName: undefined }));
            }}
            leftIcon={<Lock className="h-4 w-4" />}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="create-custom-room-id"
              label="Custom Room ID (Optional)"
              placeholder="Auto-generate (min 4)"
              hint="4–32 letters, numbers, or -"
              value={customRoomId}
              maxLength={32}
              autoComplete="off"
              className="font-mono uppercase"
              error={errors.customRoomId}
              onChange={(e) => {
                setCustomRoomId(e.target.value.toUpperCase());
                if (errors.customRoomId) {
                  setErrors((prev) => ({ ...prev, customRoomId: undefined }));
                }
              }}
              leftIcon={<Hash className="h-4 w-4" />}
            />

            <Input
              id="create-custom-password"
              label="Custom Password (Optional)"
              placeholder="Auto-generate (min 2)"
              hint="2–64 characters"
              value={customPassword}
              maxLength={64}
              autoComplete="off"
              error={errors.customPassword}
              onChange={(e) => {
                setCustomPassword(e.target.value);
                if (errors.customPassword) {
                  setErrors((prev) => ({ ...prev, customPassword: undefined }));
                }
              }}
              leftIcon={<KeyRound className="h-4 w-4" />}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="create-capacity"
                className="font-medium uppercase tracking-wider text-slate-400"
              >
                Max Participants
              </label>
              <span className="font-mono font-medium text-violet-300">
                {maxParticipants} / {MAX_ROOM_CAPACITY}
              </span>
            </div>
            <input
              id="create-capacity"
              type="range"
              min={2}
              max={MAX_ROOM_CAPACITY}
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(Number(e.target.value))}
              className="w-full accent-violet-500"
            />
            <p className="text-xs text-slate-500">
              Includes you as the room owner. Enforced atomically on the backend.
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#080c17] p-3.5">
            <div>
              <p className="text-sm font-medium text-slate-100">Waiting Room</p>
              <p className="text-xs text-slate-400">
                Off by default. When on, new members wait for owner or moderator approval before
                joining voice.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={waitingRoomEnabled}
              onClick={() => setWaitingRoomEnabled((prev) => !prev)}
              className={[
                'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors',
                waitingRoomEnabled
                  ? 'border-violet-400/60 bg-violet-600'
                  : 'border-slate-700 bg-slate-800',
              ].join(' ')}
            >
              <span
                className={[
                  'inline-block h-4 w-4 rounded-full bg-white transition-transform',
                  waitingRoomEnabled ? 'translate-x-6' : 'translate-x-1',
                ].join(' ')}
              />
            </button>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-[#080c17] px-3.5 py-2.5 text-xs text-slate-400">
            <Clock className="h-3.5 w-3.5 text-blue-400" />
            <span>
              Rooms automatically expire{' '}
              <strong className="text-slate-200">{ROOM_EXPIRATION_HOURS} hours</strong> after
              creation (UTC).
            </span>
          </div>

          <Button
            type="submit"
            size="lg"
            fullWidth
            disabled={submitting}
            leftIcon={
              submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )
            }
          >
            {submitting ? 'Creating Room…' : 'Generate Room & Password'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
