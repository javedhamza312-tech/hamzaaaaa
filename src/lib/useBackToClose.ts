import { useEffect, useRef } from 'react';

/** How many full screens or pop-ups are open right now; the tab-level back handling steps aside while any is. */
let openScreens = 0;
export const hasOpenScreen = (): boolean => openScreens > 0;

// When a screen closes by itself (its own Close button) it undoes its history entry with history.back().
// That back must not be taken for the person pressing the phone's back button, or the next screen would close too.
let ownBacks = 0;
let nextToken = 1;
let swallowInstalled = false;
const waiting: Array<() => void> = [];
/** Runs now, or once the history.back() of a closing screen has finished, so it cannot undo an address change. */
export const afterOwnBacks = (run: () => void): void => {
  if (ownBacks === 0) run();
  else waiting.push(run);
};
function installSwallow() {
  if (swallowInstalled || typeof window === 'undefined') return;
  swallowInstalled = true;
  // Added before any screen's own listener, so it runs first.
  window.addEventListener('popstate', (e) => {
    if (ownBacks > 0) {
      ownBacks--;
      e.stopImmediatePropagation();
      if (ownBacks === 0) waiting.splice(0).forEach((run) => run());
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

/** The same for a form written inside another screen: it is put in the form and is there only while the form is open. */
export function BackCloses({ close }: { close: () => void }): null {
  useBackToClose(close);
  return null;
}
