import { useEffect, useRef } from 'react';

/** For full screens: the phone's back button closes the screen instead of leaving the website. */
export function useBackToClose(close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    window.history.pushState({ ...window.history.state, hpScreen: true }, '');
    const onBack = () => closeRef.current();
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
      if (window.history.state?.hpScreen) window.history.back();
    };
  }, []);
}
