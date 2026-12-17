import { useEffect } from 'react';

/**
 * A sign-in that was cancelled may answer very late, or never: a popup closed on a phone, or "back" from the
 * provider's page, which brings the old login page out of the browser's memory with its buttons still disabled.
 * As soon as the visitor is back on the page, `release` frees the buttons so they can try again.
 */
export function useReleaseSignIn(pending: boolean, release: () => void): void {
  useEffect(() => {
    let timer: number | undefined;
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) release();
    };
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      window.clearTimeout(timer);
      // A sign-in that did succeed gets this long to finish first.
      timer = window.setTimeout(release, 1500);
    };
    window.addEventListener('pageshow', restored);
    if (pending) {
      window.addEventListener('focus', back);
      window.addEventListener('pointerdown', back);
      document.addEventListener('visibilitychange', back);
    }
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('focus', back);
      window.removeEventListener('pointerdown', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [pending, release]);
}
