import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { PIN_ITERATIONS, checkPin, disableBiometric, isLockOn, newPinProblem, setPin, turnOffLock, waitLeftMs } from '../src/lib/appLock.ts';
import { translateText } from '../src/lib/autoTranslate.ts';
import { URDU_APP_LOCK } from '../src/lib/urduDictionaryAppLock.ts';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  },
});
let now = 1_800_000_000_000;
Date.now = () => now;

const rec = () => JSON.parse(store.get('hp_lock_u') ?? 'null');
/** The record exactly as the earlier version wrote it: no `iter`, 100,000 rounds. */
const saveLegacy = (pin: string, bio?: string) => {
  const salt = randomBytes(16);
  store.set('hp_lock_u', JSON.stringify({ salt: salt.toString('base64'), hash: pbkdf2Sync(pin, salt, 100_000, 32, 'sha256').toString('base64'), bio }));
};

let n = 0;
const check = async (name: string, fn: () => Promise<void> | void) => {
  store.clear();
  await fn();
  n++;
  console.log('PASS', name);
};

await check('an old PIN still opens and is upgraded, keeping the fingerprint', async () => {
  saveLegacy('1234', 'abc'); // an easy PIN chosen before the new rule keeps working
  const before = rec();
  assert.equal((await checkPin('u', '9999')).ok, false);
  assert.deepEqual(rec(), before, 'a wrong PIN changes nothing');
  assert.equal((await checkPin('u', '1234')).ok, true);
  assert.equal(rec().iter, PIN_ITERATIONS);
  assert.notEqual(rec().salt, before.salt);
  assert.equal(rec().bio, 'abc');
  assert.equal((await checkPin('u', '1234')).ok, true);
  assert.equal((await checkPin('u', '1235')).ok, false);
});

await check('an upgrade that cannot be saved still unlocks', async () => {
  saveLegacy('4826');
  const before = rec();
  const set = localStorage.setItem;
  localStorage.setItem = () => {
    throw new Error('full');
  };
  try {
    assert.equal((await checkPin('u', '4826')).ok, true);
  } finally {
    localStorage.setItem = set;
  }
  assert.deepEqual(rec(), before);
});

await check('new PINs: longer allowed, easy ones refused, turning fingerprint off keeps the rounds', async () => {
  for (const bad of ['123', '1234567890123', '12a4', '0000', '1234', '987654']) assert.ok(newPinProblem(bad), bad);
  for (const good of ['2580', '1357', '482915073614']) assert.equal(newPinProblem(good), null, good);
  await assert.rejects(setPin('u', '1111'));
  await setPin('u', '482915073614');
  disableBiometric('u');
  assert.equal(rec().iter, PIN_ITERATIONS);
  assert.equal((await checkPin('u', '482915073614')).ok, true);
});

await check('wrong tries wait, the wait is kept in storage, grows and is capped', async () => {
  saveLegacy('2580');
  for (let i = 0; i < 4; i++) assert.deepEqual(await checkPin('u', '0001'), { ok: false, waitMs: 0 });
  assert.equal((await checkPin('u', '0001')).waitMs, 30_000);
  assert.ok(store.has('hp_lock_fails_u'));
  assert.equal((await checkPin('u', '2580')).ok, false, 'even the right PIN waits');
  now += 30_000;
  assert.equal((await checkPin('u', '0001')).waitMs, 60_000);
  for (let i = 0; i < 8; i++) {
    now += 300_000;
    assert.ok((await checkPin('u', '0001')).waitMs <= 300_000);
  }
  now -= 86_400_000; // clock moved back
  assert.equal(waitLeftMs('u'), 300_000);
  now += 300_000;
  assert.equal((await checkPin('u', '2580')).ok, true);
  assert.equal(store.has('hp_lock_fails_u'), false);
});

await check('tries made at the same time each count, and count before the hash is done', async () => {
  saveLegacy('2580');
  const all = Array.from({ length: 8 }, () => checkPin('u', '0001'));
  assert.equal(JSON.parse(store.get('hp_lock_fails_u')!).count, 5);
  await Promise.all(all);
});

await check('removing the lock clears the wait', async () => {
  saveLegacy('2580');
  for (let i = 0; i < 5; i++) await checkPin('u', '0001');
  turnOffLock('u');
  assert.equal(isLockOn('u'), false);
  assert.equal(waitLeftMs('u'), 0);
  assert.deepEqual(await checkPin('u', ''), { ok: true, waitMs: 0 });
});

await check('lock screen text has Urdu', () => {
  for (const en of Object.keys(URDU_APP_LOCK)) assert.ok(/[؀-ۿ]/.test(translateText(en) ?? ''), en);
});
console.log(`${n} passed`);
