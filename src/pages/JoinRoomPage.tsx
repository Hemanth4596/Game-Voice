import { ArrowLeft, Database, Hash, KeyRound, Loader2, LogIn, Users } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { useApp } from '../context/AppContext';
import { ensureAnonymousSession } from '../services/authService';
import { joinRoom } from '../services/roomService';
import { isSupabaseConfigured } from '../utils/constants';
import {
  validateDisplayName,
  validateRoomId,
  validateRoomPassword,
} from '../utils/validation';

export function JoinRoomPage() {
  const { displayName, setDisplayName, navigate, enterRoom, pushToast } = useApp();
  const [roomId, setRoomId] = useState('');
  const [roomPassword, setRoomPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{
    displayName?: string;
    roomId?: string;
    roomPassword?: string;
  }>({});

  const supabaseReady = isSupabaseConfigured();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nameCheck = validateDisplayName(displayName);
    const idCheck = validateRoomId(roomId);
    const passCheck = validateRoomPassword(roomPassword);

    if (!nameCheck.valid || !idCheck.valid || !passCheck.valid) {
      setErrors({
        displayName: nameCheck.error,
        roomId: idCheck.error,
        roomPassword: passCheck.error,
      });
      return;
    }

    setErrors({});
    setSubmitError(null);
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
      const result = await joinRoom(idCheck.sanitized, passCheck.sanitized, nameCheck.sanitized);
      enterRoom(result.room.id, user.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to join room.';
      setSubmitError(msg);
      pushToast({
        type: 'error',
        title: 'Join failed',
        description: msg,
      });
    } finally {
      setSubmitting(false);
    }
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
        <Badge variant="blue">Room ID + Password</Badge>
      </div>

      <Card padding="lg">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-white">Join a Private Room</h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Enter the room ID and password shared by the room owner.
          </p>
        </div>

        {!supabaseReady ? (
          <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-200">
            <Database className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-medium text-amber-100">Supabase backend not connected yet</p>
              <p className="mt-0.5 text-amber-200/80">
                Add your project URL and publishable key to <code>.env.local</code> to join real
                voice rooms.
              </p>
            </div>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <Input
            id="join-display-name"
            label="Your Display Name"
            placeholder="e.g. ShadowFox"
            value={displayName}
            maxLength={24}
            error={errors.displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              if (errors.displayName) setErrors((prev) => ({ ...prev, displayName: undefined }));
            }}
            leftIcon={<Users className="h-4 w-4" />}
          />

          <Input
            id="join-room-id"
            label="Room ID"
            placeholder="e.g. GV-8K2P-9X4M"
            value={roomId}
            autoComplete="off"
            className="font-mono uppercase"
            error={errors.roomId}
            onChange={(e) => {
              setRoomId(e.target.value.toUpperCase());
              if (errors.roomId) setErrors((prev) => ({ ...prev, roomId: undefined }));
            }}
            leftIcon={<Hash className="h-4 w-4" />}
          />

          <Input
            id="join-room-password"
            label="Room Password"
            type="password"
            placeholder="Enter room password"
            value={roomPassword}
            autoComplete="off"
            error={errors.roomPassword}
            onChange={(e) => {
              setRoomPassword(e.target.value);
              if (errors.roomPassword) setErrors((prev) => ({ ...prev, roomPassword: undefined }));
            }}
            leftIcon={<KeyRound className="h-4 w-4" />}
          />

          {submitError ? (
            <p
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
            >
              {submitError}
            </p>
          ) : null}

          <Button
            type="submit"
            size="lg"
            fullWidth
            disabled={submitting}
            leftIcon={
              submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogIn className="h-4 w-4" />
              )
            }
          >
            {submitting ? 'Joining…' : 'Join Voice Room'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
