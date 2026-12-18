import assert from 'node:assert/strict';
import { detectAppMode } from '../src/lib/appMode.ts';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const ok = (name: string, fn: () => void) => { fn(); console.log('PASS ' + name); };

ok('a normal browser tab is not app mode', () => assert.equal(detectAppMode('https://www.google.com/', false, mem()), false));
ok('the Play Store app (TWA) is app mode and is remembered for later pages', () => {
  const s = mem();
  assert.equal(detectAppMode('android-app://com.hisabproglobal.app', false, s), true);
  assert.equal(detectAppMode('', false, s), true);
});
ok('an installed home-screen app (standalone) is app mode', () => assert.equal(detectAppMode('', true, mem()), true));
ok('no storage: still works for this page', () => {
  assert.equal(detectAppMode('android-app://x', false, null), true);
  assert.equal(detectAppMode('', false, null), false);
});

// The Play Store app is recognised by its own referrer only, and remembered for the tab.
{
  const { detectPlayApp } = await import('../src/lib/appMode');
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const eq = (a: boolean, b: boolean) => {
    if (a !== b) throw new Error(`detectPlayApp: expected ${b}`);
  };
  eq(detectPlayApp('', store), false);
  eq(detectPlayApp('android-app://com.google.android.gm', store), false);
  eq(detectPlayApp('https://google.com/', store), false);
  eq(detectPlayApp('android-app://com.bookgeniusglobal.app/', store), true);
  eq(detectPlayApp('', store), true);
  console.log('play app detection ok');
}

// The iPhone app is recognised by its Capacitor bridge or its own user-agent marker, and nothing else.
{
  const { isIosApp, isPlayApp } = await import('../src/lib/appMode');
  const g = globalThis as unknown as { window?: unknown; navigator?: unknown; document?: unknown };
  const set = (win: unknown, ua: string) => {
    g.window = win;
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua }, configurable: true });
    g.document = { referrer: '' };
  };
  set({}, 'Mozilla/5.0 (iPhone) Safari');
  if (isIosApp() || isPlayApp()) throw new Error('a normal iPhone browser must not count as the app');
  set({}, 'Mozilla/5.0 (iPhone) AppleWebKit BookGeniusiOS');
  if (!isIosApp() || !isPlayApp()) throw new Error('user-agent marker should count as the iPhone app');
  set({ Capacitor: { getPlatform: () => 'ios' } }, 'Mozilla/5.0');
  if (!isIosApp()) throw new Error('Capacitor ios platform should count as the iPhone app');
  set({ Capacitor: { getPlatform: () => 'android' } }, 'Mozilla/5.0');
  if (isIosApp()) throw new Error('Capacitor android is not the iPhone app');
  console.log('ios app detection ok');
}
