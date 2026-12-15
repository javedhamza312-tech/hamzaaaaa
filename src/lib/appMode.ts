/**
 * "App mode": the site is running as an installed app (the Android app from Google Play, or a home-screen install),
 * not as a page in a browser tab. In that mode the screens are tuned to feel like an app: no text selection on
 * buttons, press feedback, a shorter sign-in page. The website in a browser is unchanged.
 */
const KEY = 'hp-app-mode';

export function detectAppMode(referrer: string, standalone: boolean, store: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  if (standalone || referrer.startsWith('android-app://')) {
    try {
      store?.setItem(KEY, '1');
    } catch {
      // Private mode: only this page load is remembered.
    }
    return true;
  }
  try {
    return store?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function applyAppMode(): boolean {
  if (typeof window === 'undefined') return false;
  let store: Storage | null = null;
  try {
    store = window.sessionStorage;
  } catch {
    store = null;
  }
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  const on = detectAppMode(document.referrer || '', standalone, store);
  if (on) document.documentElement.dataset.appMode = '1';
  return on;
}
