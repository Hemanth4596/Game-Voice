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

/**
 * Tracks whether the configured Push-to-Talk key is held while the GameVoice tab is active.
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
      if (event.repeat || event.code !== keyCode || isTypingElement(event.target)) {
        return;
      }
      if (keyCode === 'Space') {
        event.preventDefault();
      }
      setActive(true);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === keyCode) {
        setActive(false);
      }
    };

    const reset = () => setActive(false);

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        setActive(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      setActive(false);
    };
  }, [keyCode, enabled]);

  return active;
}
