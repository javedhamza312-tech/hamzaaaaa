/**
 * "App mode": the site is running as an installed app (the Android app from Google Play, or a home-screen install),
 * not as a page in a browser tab. In that mode the screens are tuned to feel like an app: no text selection on
 * buttons, press feedback, a shorter sign-in page. The website in a browser is unchanged.
 */
const KEY = 'hp-app-mode';
const PLAY_KEY = 'hp-play-app';
// Only our own packages: other apps (mail, chat) also open links with an android-app referrer.
const PLAY_REFERRER = /^android-app:\/\/com\.(bookgeniusglobal|hisabproglobal)\.app(\/|$)/;

/**
 * True inside the Android app installed from Google Play. Google does not allow that app to show prices or payment
 * steps for a subscription bought outside Play, so those are left out there. The website is unchanged.
 * Remembered for this tab only, so the browser on the same phone is not affected.
 */
export function detectPlayApp(referrer: string, store: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  const fromApp = PLAY_REFERRER.test(referrer);
  try {
    if (fromApp) store?.setItem(PLAY_KEY, '1');
    return fromApp || store?.getItem(PLAY_KEY) === '1';
  } catch {
    return fromApp;
  }
}

/** True inside the iPhone app (Capacitor shell that opens this site). Apple has the same rule about payments as Google. */
export function isIosApp(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  return cap?.getPlatform?.() === 'ios' || /BookGeniusiOS/.test(navigator.userAgent || '');
}

/** True inside a store app (Google Play app or the iPhone app): no prices or payment steps are shown there. */
export function isPlayApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (isIosApp()) return true;
  let store: Storage | null = null;
  try {
    store = window.sessionStorage;
  } catch {
    store = null;
  }
  return detectPlayApp(document.referrer || '', store);
}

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
  isPlayApp(); // noted on the first page load, while the referrer is still the app
  const on = isIosApp() || detectAppMode(document.referrer || '', standalone, store);
  if (on) document.documentElement.dataset.appMode = '1';
  // Styles meant for the iPhone app only (the glass bottom bar) hang off this.
  if (isIosApp()) document.documentElement.dataset.iosApp = '1';
  return on;
}
