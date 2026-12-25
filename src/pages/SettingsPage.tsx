import { AlertTriangle, ArrowLeft, Keyboard, Mic, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { useApp } from '../context/AppContext';
import type { MicrophonePermissionState } from '../types';
import { RESERVED_SHORTCUT_KEYS } from '../utils/constants';
import { isWebRTCSupported } from '../utils/microphone';
import { formatKeyCode } from '../utils/validation';

const PERMISSION_META: Record<
  MicrophonePermissionState,
  { label: string; variant: 'neutral' | 'emerald' | 'rose' | 'amber' }
> = {
  prompt: { label: 'Not requested', variant: 'neutral' },
  granted: { label: 'Granted', variant: 'emerald' },
  denied: { label: 'Denied', variant: 'rose' },
  unavailable: { label: 'Unavailable', variant: 'amber' },
};

export function SettingsPage() {
  const { audioSettings, updateAudioSettings, activeRoomId, userId, navigate, pushToast } = useApp();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [permission, setPermission] = useState<MicrophonePermissionState>('prompt');
  const [isBindingKey, setIsBindingKey] = useState(false);
  const [keyConflict, setKeyConflict] = useState<string | null>(null);

  const loadAudioDevices = useCallback(async () => {
    if (!isWebRTCSupported()) {
      setPermission('unavailable');
      return;
    }

    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list.filter((d) => d.kind === 'audioinput');
      setDevices(inputs);
    } catch {
      setDevices([]);
    }
  }, []);

  useEffect(() => {
    loadAudioDevices();

    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          setPermission(status.state);
          status.onchange = () => {
            setPermission(status.state);
            loadAudioDevices();
          };
        })
        .catch(() => {
          // Permissions API for microphone is unsupported in some browsers (e.g. Firefox/Safari).
        });
    }
  }, [loadAudioDevices]);

  async function requestMicPermission() {
    if (!isWebRTCSupported()) {
      setPermission('unavailable');
      pushToast({
        type: 'error',
        title: 'WebRTC unavailable',
        description: 'This browser does not support required microphone/WebRTC APIs.',
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      stream.getTracks().forEach((track) => track.stop());
      setPermission('granted');
      await loadAudioDevices();
      pushToast({
        type: 'success',
        title: 'Microphone ready',
        description: 'Audio permission granted and devices refreshed.',
      });
    } catch {
      setPermission('denied');
      pushToast({
        type: 'error',
        title: 'Microphone permission denied',
        description: 'Allow microphone access in your browser site settings to transmit voice.',
      });
    }
  }

  useEffect(() => {
    if (!isBindingKey) return;

    function onKeyDown(event: KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation();

      if (event.code === 'Escape') {
        setIsBindingKey(false);
        return;
      }

      if (RESERVED_SHORTCUT_KEYS.has(event.code)) {
        setKeyConflict(
          `"${formatKeyCode(event.code)}" is reserved by browsers or common game controls. Choose another key.`,
        );
      } else {
        setKeyConflict(null);
      }

      updateAudioSettings({ pushToTalkKey: event.code });
      setIsBindingKey(false);
      pushToast({
        type: 'info',
        title: 'Push-to-Talk key updated',
        description: `Bound to ${formatKeyCode(event.code)}.`,
      });
    }

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isBindingKey, updateAudioSettings, pushToast]);

  const permissionInfo = PERMISSION_META[permission];

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="sm"
          leftIcon={<ArrowLeft className="h-4 w-4" />}
          onClick={() => navigate(activeRoomId && userId ? 'room' : 'landing')}
        >
          Back
        </Button>
        <Badge variant={permissionInfo.variant}>Mic: {permissionInfo.label}</Badge>
      </div>

      <Card padding="lg" className="space-y-7">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Audio Settings</h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Configure your microphone, transmission mode, and Push-to-Talk shortcut.
          </p>
        </div>

        {/* Permission */}
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-800 bg-[#080c17] p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
              <Mic className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-medium text-white">Microphone Permission</p>
              <p className="text-xs text-slate-400">
                Status: {permissionInfo.label} • Echo cancellation, noise suppression &amp; AGC
                enabled
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={loadAudioDevices}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" onClick={requestMicPermission}>
              {permission === 'granted' ? 'Re-test' : 'Grant Access'}
            </Button>
          </div>
        </div>

        {/* Device selector */}
        <div className="space-y-2">
          <label
            htmlFor="mic-device-select"
            className="block text-xs font-medium uppercase tracking-wider text-slate-400"
          >
            Microphone Device
          </label>
          <select
            id="mic-device-select"
            value={audioSettings.selectedDeviceId}
            onChange={(e) => updateAudioSettings({ selectedDeviceId: e.target.value })}
            className="h-11 w-full rounded-xl border border-slate-700/70 bg-[#090e1d] px-3.5 text-sm text-slate-100 focus:border-violet-500/80 focus:outline-none focus:ring-2 focus:ring-violet-500/25"
          >
            <option value="default">System Default Microphone</option>
            {devices
              .filter((d) => d.deviceId && d.deviceId !== 'default')
              .map((device, idx) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Microphone ${idx + 1}`}
                </option>
              ))}
          </select>
          {devices.length === 0 ? (
            <p className="text-xs text-slate-500">
              Grant microphone access above to reveal device names.
            </p>
          ) : null}
        </div>

        {/* Microphone mode */}
        <div className="space-y-2">
          <span className="block text-xs font-medium uppercase tracking-wider text-slate-400">
            Microphone Mode
          </span>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => updateAudioSettings({ mode: 'normal' })}
              className={[
                'rounded-xl border p-4 text-left transition-colors',
                audioSettings.mode === 'normal'
                  ? 'border-violet-500/70 bg-violet-500/10'
                  : 'border-slate-800 bg-[#080c17] hover:border-slate-700',
              ].join(' ')}
            >
              <p className="text-sm font-medium text-white">Normal (Mute / Unmute)</p>
              <p className="mt-1 text-xs text-slate-400">
                Toggle your microphone freely whenever you are not moderation-muted.
              </p>
            </button>

            <button
              type="button"
              onClick={() => updateAudioSettings({ mode: 'push-to-talk' })}
              className={[
                'rounded-xl border p-4 text-left transition-colors',
                audioSettings.mode === 'push-to-talk'
                  ? 'border-violet-500/70 bg-violet-500/10'
                  : 'border-slate-800 bg-[#080c17] hover:border-slate-700',
              ].join(' ')}
            >
              <p className="text-sm font-medium text-white">Push-to-Talk</p>
              <p className="mt-1 text-xs text-slate-400">
                Hold your configured key to transmit. Automatically stops on release or window
                blur.
              </p>
            </button>
          </div>
        </div>

        {/* PTT keybind */}
        <div className="space-y-2">
          <span className="block text-xs font-medium uppercase tracking-wider text-slate-400">
            Push-to-Talk Shortcut
          </span>
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-800 bg-[#080c17] p-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <Keyboard className="h-5 w-5 text-blue-400" />
              <div>
                <p className="text-sm font-medium text-white">
                  Current key:{' '}
                  <kbd className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-xs text-violet-300">
                    {formatKeyCode(audioSettings.pushToTalkKey)}
                  </kbd>
                </p>
                <p className="text-xs text-slate-400">
                  {isBindingKey
                    ? 'Press any key now (Esc to cancel)...'
                    : 'Only active when the GameVoice tab is focused.'}
                </p>
              </div>
            </div>
            <Button
              variant={isBindingKey ? 'danger' : 'secondary'}
              size="sm"
              onClick={() => setIsBindingKey((prev) => !prev)}
            >
              {isBindingKey ? 'Cancel' : 'Change Key'}
            </Button>
          </div>

          {keyConflict ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{keyConflict}</span>
            </div>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
