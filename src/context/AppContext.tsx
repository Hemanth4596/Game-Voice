import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getCurrentSession } from '../services/authService';
import type { AppRoute, AudioSettings, ToastMessage } from '../types';
import { DEFAULT_PTT_KEY, isSupabaseConfigured, STORAGE_KEYS } from '../utils/constants';
import { sanitizeText } from '../utils/validation';

const ACTIVE_ROOM_KEY = 'gv_active_room_id';

interface AppContextValue {
  route: AppRoute;
  navigate: (next: AppRoute) => void;
  displayName: string;
  setDisplayName: (name: string) => void;
  userId: string | null;
  setUserId: (id: string | null) => void;
  activeRoomId: string | null;
  enterRoom: (roomId: string, userId: string) => void;
  exitRoom: () => void;
  audioSettings: AudioSettings;
  updateAudioSettings: (patch: Partial<AudioSettings>) => void;
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
}

const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  selectedDeviceId: 'default',
  mode: 'normal',
  pushToTalkKey: DEFAULT_PTT_KEY,
};

function readInitialDisplayName(): string {
  try {
    return sanitizeText(localStorage.getItem(STORAGE_KEYS.DISPLAY_NAME) ?? '');
  } catch {
    return '';
  }
}

function readInitialAudioSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.AUDIO_SETTINGS);
    if (!raw) return DEFAULT_AUDIO_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      selectedDeviceId:
        typeof parsed.selectedDeviceId === 'string'
          ? parsed.selectedDeviceId
          : DEFAULT_AUDIO_SETTINGS.selectedDeviceId,
      mode: parsed.mode === 'push-to-talk' ? 'push-to-talk' : 'normal',
      pushToTalkKey:
        typeof parsed.pushToTalkKey === 'string' && parsed.pushToTalkKey.length > 0
          ? parsed.pushToTalkKey
          : DEFAULT_AUDIO_SETTINGS.pushToTalkKey,
    };
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
}

function readInitialActiveRoomId(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_ROOM_KEY);
  } catch {
    return null;
  }
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<AppRoute>('landing');
  const [displayName, setDisplayNameState] = useState<string>(readInitialDisplayName);
  const [userId, setUserId] = useState<string | null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(readInitialActiveRoomId);
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(readInitialAudioSettings);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Restore persisted anonymous Supabase session on page refresh.
  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    let cancelled = false;
    getCurrentSession()
      .then((session) => {
        if (cancelled) return;
        if (session?.user?.id) {
          setUserId(session.user.id);
          if (readInitialActiveRoomId()) {
            setRoute('room');
          }
        } else if (readInitialActiveRoomId()) {
          sessionStorage.removeItem(ACTIVE_ROOM_KEY);
          setActiveRoomId(null);
        }
      })
      .catch(() => {
        // Handled lazily when user initiates an auth-required action.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const setDisplayName = useCallback((name: string) => {
    setDisplayNameState(name);
    try {
      localStorage.setItem(STORAGE_KEYS.DISPLAY_NAME, sanitizeText(name));
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const updateAudioSettings = useCallback((patch: Partial<AudioSettings>) => {
    setAudioSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(STORAGE_KEYS.AUDIO_SETTINGS, JSON.stringify(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastMessage, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 4500);
    },
    [dismissToast],
  );

  const navigate = useCallback((next: AppRoute) => {
    setRoute(next);
    if (next === 'landing') {
      window.history.replaceState(null, '', window.location.pathname);
    } else if (next !== 'room') {
      window.location.hash = next;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const enterRoom = useCallback((roomId: string, uid: string) => {
    setUserId(uid);
    setActiveRoomId(roomId);
    try {
      sessionStorage.setItem(ACTIVE_ROOM_KEY, roomId);
    } catch {
      // Ignore storage errors.
    }
    setRoute('room');
  }, []);

  const exitRoom = useCallback(() => {
    setActiveRoomId(null);
    try {
      sessionStorage.removeItem(ACTIVE_ROOM_KEY);
    } catch {
      // Ignore storage errors.
    }
    setRoute('landing');
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace('#', '') as AppRoute;
      if (['landing', 'create', 'join', 'settings'].includes(hash)) {
        setRoute(hash);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      route,
      navigate,
      displayName,
      setDisplayName,
      userId,
      setUserId,
      activeRoomId,
      enterRoom,
      exitRoom,
      audioSettings,
      updateAudioSettings,
      toasts,
      pushToast,
      dismissToast,
    }),
    [
      route,
      navigate,
      displayName,
      setDisplayName,
      userId,
      activeRoomId,
      enterRoom,
      exitRoom,
      audioSettings,
      updateAudioSettings,
      toasts,
      pushToast,
      dismissToast,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider.');
  }
  return ctx;
}
