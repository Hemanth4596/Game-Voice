import { Headphones, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import { useApp } from '../../context/AppContext';
import { isSupabaseConfigured } from '../../utils/constants';
import { Badge } from '../ui/Badge';
import { ToastContainer } from '../ui/Toast';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const { route, activeRoomId, userId, navigate, toasts, dismissToast } = useApp();
  const supabaseReady = isSupabaseConfigured();

  return (
    <div className="gv-backdrop flex min-h-screen flex-col bg-[#05070d] text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/70 bg-[#05070d]/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => navigate('landing')}
            className="flex items-center gap-2.5 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/70"
            aria-label="GameVoice Home"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-blue-600 shadow-md shadow-violet-950/50">
              <Headphones className="h-5 w-5 text-white" />
            </span>
            <span className="text-lg font-semibold tracking-tight text-white">
              Game<span className="text-violet-400">Voice</span>
            </span>
          </button>

          <div className="flex items-center gap-2.5">
            <Badge
              variant={supabaseReady ? 'emerald' : 'amber'}
              className="hidden sm:inline-flex"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  supabaseReady ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {supabaseReady ? 'Backend Ready' : 'Supabase Setup Pending'}
            </Badge>

            <button
              type="button"
              onClick={() => navigate(route === 'settings' ? (activeRoomId && userId ? 'room' : 'landing') : 'settings')}
              className={[
                'inline-flex h-9 items-center gap-2 rounded-xl border px-3 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/70',
                route === 'settings'
                  ? 'border-violet-500/50 bg-violet-500/15 text-violet-200'
                  : 'border-slate-800 bg-[#0b1020] text-slate-300 hover:border-slate-700 hover:text-white',
              ].join(' ')}
              aria-label="Audio settings"
            >
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline">Settings</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-8 sm:px-6 sm:py-12">
        {children}
      </main>

      <footer className="border-t border-slate-800/60 py-5">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 text-xs text-slate-500 sm:flex-row sm:px-6">
          <span>GameVoice • Audio-only browser voice rooms</span>
          <span>End-to-end encrypted (WebRTC DTLS-SRTP) • Audio-only • Free-tier</span>
        </div>
      </footer>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
