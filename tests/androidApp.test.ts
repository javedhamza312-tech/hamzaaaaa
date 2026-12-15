import assert from 'node:assert';
import { ANDROID_PACKAGE, detectAndroidApp } from '../src/lib/androidApp';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

assert.strictEqual(detectAndroidApp(`android-app://${ANDROID_PACKAGE}/`, memory()), true);
assert.strictEqual(detectAndroidApp(`android-app://${ANDROID_PACKAGE}`, memory()), true);
// A link opened from another Android app, a look-alike package and an ordinary visit are the website.
assert.strictEqual(detectAndroidApp('android-app://com.google.android.gm/', memory()), false);
assert.strictEqual(detectAndroidApp(`android-app://${ANDROID_PACKAGE}.other/`, memory()), false);
assert.strictEqual(detectAndroidApp('https://www.google.com/', memory()), false);
assert.strictEqual(detectAndroidApp('', null), false);
// Remembered while the app stays open, after the referrer is gone.
const session = memory();
detectAndroidApp(`android-app://${ANDROID_PACKAGE}/`, session);
assert.strictEqual(detectAndroidApp('', session), true);
console.log('Android app detection checks passed');
