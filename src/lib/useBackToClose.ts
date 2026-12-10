import { useEffect, useRef } from 'react';

/** How many full screens or pop-ups are open right now; the tab-level back handling steps aside while any is. */
let openScreens = 0;
export const hasOpenScreen = (): boolean => openScreens > 0;

// When a screen closes by itself (its own Close button) it undoes its history entry with history.back().
// That back must not be taken for the person pressing the phone's back button, or the next screen would close too.
let ownBacks = 0;
let nextToken = 1;
let swallowInstalled = false;
function installSwallow() {
  if (swallowInstalled || typeof window === 'undefined') return;
  swallowInstalled = true;
  // Added before any screen's own listener, so it runs first.
  window.addEventListener('popstate', (e) => {
    if (ownBacks > 0) {
      ownBacks--;
      e.stopImmediatePropagation();
    }
  });
}
// Registered as soon as the app loads, so it hears "back" before the section-level handler does.
// Registered later, closing any screen on another section also sent the person to the Dashboard.
installSwallow();

export const undoOwnHistoryEntry = (): void => {
  installSwallow();
  ownBacks++;
  window.history.back();
};

/** For full screens and pop-ups: the phone's back button closes the screen instead of leaving the website. */
export function useBackToClose(close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    installSwallow();
    openScreens++;
    // Each screen marks its own history entry, so closing it only ever undoes its own entry.
    const token = nextToken++;
    window.history.pushState({ ...window.history.state, hpScreen: token }, '');
    const onBack = () => closeRef.current();
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
      openScreens = Math.max(0, openScreens - 1);
      if (window.history.state?.hpScreen === token) undoOwnHistoryEntry();
    };
  }, []);
}
