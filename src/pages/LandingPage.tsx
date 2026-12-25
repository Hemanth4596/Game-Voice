import {
  ArrowRight,
  Clock,
  KeyRound,
  LogIn,
  Mic,
  Plus,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { useApp } from '../context/AppContext';
import { MAX_ROOM_CAPACITY, ROOM_EXPIRATION_HOURS } from '../utils/constants';
import { validateDisplayName } from '../utils/validation';

const FEATURES = [
  {
    icon: Mic,
    title: 'Audio-Only & Lightweight',
    description:
      'Peer-to-peer WebRTC voice with echo cancellation and Push-to-Talk designed to run smoothly beside browser games.',
  },
  {
    icon: ShieldCheck,
    title: 'Private Room Controls',
    description:
      'Cryptographically generated IDs, hashed passwords, owner/moderator roles, and independent self-mute controls.',
  },
  {
    icon: Clock,
    title: `${ROOM_EXPIRATION_HOURS}-Hour Rooms`,
    description: `Up to ${MAX_ROOM_CAPACITY} participants per room with automatic expiration and zero account registration.`,
  },
];

export function LandingPage() {
  const { displayName, setDisplayName, navigate } = useApp();
  const [nameError, setNameError] = useState<string | undefined>();

  function handleAction(target: 'create' | 'join') {
    const result = validateDisplayName(displayName);
    if (!result.valid) {
      setNameError(result.error);
      return;
    }
    setNameError(undefined);
    setDisplayName(result.sanitized);
    navigate(target);
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center gap-12 py-4 sm:py-8">
      {/* Hero */}
      <section className="flex flex-col items-center text-center">
        <Badge variant="violet" className="mb-5">
          Zero-install • End-to-end encrypted • Audio-only
        </Badge>

        <h1 className="max-w-2xl text-4xl font-bold tracking-tight text-white sm:text-5xl md:text-6xl">
          Private voice rooms for{' '}
          <span className="bg-gradient-to-r from-violet-400 to-blue-400 bg-clip-text text-transparent">
            browser gaming
          </span>
        </h1>

        <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-400 sm:text-lg">
          Create an encrypted-password room in seconds, share the credentials with your squad, and
          talk in real time right from your browser.
        </p>
      </section>

      {/* Entry Card */}
      <Card padding="lg" className="w-full max-w-lg border-slate-700/70">
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            handleAction('create');
          }}
          noValidate
        >
          <Input
            id="guest-display-name"
            label="Guest Display Name"
            placeholder="e.g. ShadowFox"
            value={displayName}
            maxLength={24}
            autoComplete="nickname"
            error={nameError}
            onChange={(e) => {
              setDisplayName(e.target.value);
              if (nameError) setNameError(undefined);
            }}
            leftIcon={<Users className="h-4 w-4" />}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Button
              type="submit"
              size="lg"
              fullWidth
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Create Room
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              fullWidth
              leftIcon={<LogIn className="h-4 w-4" />}
              rightIcon={<ArrowRight className="h-4 w-4 text-slate-400" />}
              onClick={() => handleAction('join')}
            >
              Join Room
            </Button>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-slate-800/90 bg-[#080c17] p-3 text-xs leading-relaxed text-slate-400">
            <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-400" />
            <span>
              No email or signup required. Your guest identity is tied to your browser&apos;s
              authentication session—clearing browser data creates a new guest identity, which may
              affect identity-based room bans.
            </span>
          </div>
        </form>
      </Card>

      {/* Feature Highlights */}
      <section className="grid w-full grid-cols-1 gap-4 md:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, description }) => (
          <Card key={title} padding="md" className="bg-[#080d1b]/80">
            <span className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-violet-500/25 bg-violet-500/10 text-violet-300">
              <Icon className="h-4 w-4" />
            </span>
            <h2 className="text-sm font-semibold text-white">{title}</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{description}</p>
          </Card>
        ))}
      </section>
    </div>
  );
}
