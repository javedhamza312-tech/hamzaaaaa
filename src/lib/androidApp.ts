/**
 * True inside the Android app from the Play Store (a Trusted Web Activity of this same website).
 * Google Play does not allow an app to sell its own subscription by bank transfer, so the price and payment
 * screens are left out there. The website itself is unchanged.
 */

/** Must be the package name used when the Android app is built (see PLAY_STORE.md). */
export const ANDROID_PACKAGE = 'app.vercel.hisabpro_global.twa';

const KEY = 'hp-android-app';

/** `referrer` is "android-app://<package>/" on the page the Android app opens. */
export function detectAndroidApp(referrer: string, store: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  const opened = referrer === `android-app://${ANDROID_PACKAGE}` || referrer.startsWith(`android-app://${ANDROID_PACKAGE}/`);
  try {
    // Kept for this app session only: localStorage is shared with the phone's Chrome, where buying is allowed.
    if (opened) store?.setItem(KEY, '1');
    return opened || store?.getItem(KEY) === '1';
  } catch {
    return opened;
  }
}

export const IS_PLAY_STORE_APP =
  typeof document !== 'undefined' && detectAndroidApp(document.referrer, typeof sessionStorage !== 'undefined' ? sessionStorage : null);
