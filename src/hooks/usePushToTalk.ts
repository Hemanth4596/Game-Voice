import { useEffect, useState } from 'react';

function isTypingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function matchesKey(event: KeyboardEvent, keyCode: string): boolean {
  if (event.code === keyCode) return true;
  if (keyCode === 'Space' && event.key === ' ') return true;
  if (keyCode.length === 1 && event.key.toLowerCase() === keyCode.toLowerCase()) return true;
  return false;
}

/**
 * Tracks whether the configured Push-to-Talk key is held while the GameVoice tab is active.
 * Uses capture phase and prevents Space from triggering focused buttons (like Mute/Unmute).
 * Always resets to false on keyup, window blur, or tab visibility loss so mics never stick open.
 */
export function usePushToTalk(keyCode: string, enabled: boolean): boolean {
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setActive(false);
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesKey(event, keyCode) || isTypingElement(event.target)) {
        return;
      }
      // Prevent Space/Enter/etc. from clicking whichever button happens to be focused (e.g. Mute).
      event.preventDefault();
      if (!event.repeat) {
        setActive(true);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (matchesKey(event, keyCode)) {
        if (!isTypingElement(event.target)) {
          event.preventDefault();
        }
        setActive(false);
      }
    };

    const reset = () => setActive(false);

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        setActive(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      setActive(false);
    };
  }, [keyCode, enabled]);

  return active;
}
