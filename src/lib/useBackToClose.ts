import { useEffect, useRef } from 'react';

/** The full screens and pop-ups open right now, the newest last. */
const stack: number[] = [];
/** The tab-level back handling steps aside while any screen or pop-up is open. */
export const hasOpenScreen = (): boolean => stack.length > 0;

// When a screen closes by itself (its own Close button) it undoes its history entry with history.back().
// That back must not be taken for the person pressing the phone's back button, or the next screen would close too.
let ownBacks = 0;
// Starts from the clock, so an entry left from before a refresh is never taken for one of this visit.
let nextToken = Date.now();
/** Screens that closed while another entry lay above theirs: their entry is removed when it is reached. */
const stale = new Set<number>();
/** The screen that was on top when "back" was pressed: the only one that closes. */
let topAtBack: number | undefined;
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
      topAtBack = undefined;
      e.stopImmediatePropagation();
      if (ownBacks > 0) return;
      if (stale.delete(window.history.state?.hpScreen)) undoOwnHistoryEntry();
      else waiting.splice(0).forEach((run) => run());
      return;
    }
    topAtBack = stack[stack.length - 1];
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

/**
 * Gives an open screen or pop-up its own history entry, so the phone's back button closes it (only the top one).
 * Returns the function to call when it has closed.
 */
export function openBackScreen(close: () => void): () => void {
  installSwallow();
  // Each screen marks its own history entry, so closing it only ever undoes its own entry.
  const token = ++nextToken;
  let closed = false;
  let backPressed = false;
  stack.push(token);
  // A screen that replaces another in one step waits for the other's entry to be undone first.
  afterOwnBacks(() => {
    if (!closed) window.history.pushState({ ...window.history.state, hpScreen: token }, '');
  });
  const onBack = () => {
    if (topAtBack !== token) return;
    backPressed = true;
    close();
  };
  window.addEventListener('popstate', onBack);
  return () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('popstate', onBack);
    stack.splice(stack.indexOf(token), 1);
    if (window.history.state?.hpScreen === token) undoOwnHistoryEntry();
    else if (!backPressed) stale.add(token);
  };
}

/** For full screens and pop-ups: the phone's back button closes the screen instead of leaving the website. */
export function useBackToClose(close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => openBackScreen(() => closeRef.current()), []);
}

/** The same for a form written inside another screen: it is put in the form and is there only while the form is open. */
export function BackCloses({ close }: { close: () => void }): null {
  useBackToClose(close);
  return null;
}
