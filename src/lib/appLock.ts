/**
 * App lock: a PIN (and, if the phone has it, the fingerprint / face unlock) asked when the app opens and when it
 * comes back after a while in the background. It lives on this device only; nothing about it is sent anywhere.
 * It protects the open app from someone who picks up the phone. The account itself is still protected by the login.
 *
 * What it cannot do: it encrypts nothing. Someone who can use the browser's developer tools or clear its storage
 * can remove the lock or its delay, and a copied record of a short PIN can be guessed offline despite the slow hash.
 */
interface LockRecord {
  salt: string;
  hash: string;
  /** PBKDF2 rounds used for `hash`. Records saved by earlier versions do not have it: they used 100,000. */
  iter?: number;
  /** Id of the fingerprint / face credential made on this device, if the person turned it on. */
  bio?: string;
}

export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 12;
export const PIN_ITERATIONS = 600_000;
const LEGACY_ITERATIONS = 100_000;

// After a few wrong PINs each further try has to wait. Kept on the device so a reload does not reset it.
// The wait is capped: nobody is ever locked out for good.
const FREE_TRIES = 5;
const FIRST_WAIT_MS = 30_000;
const MAX_WAIT_MS = 5 * 60_000;

const key = (uid: string) => `hp_lock_${uid}`;
const failsKey = (uid: string) => `hp_lock_fails_${uid}`;
const enc = new TextEncoder();
const toB64 = (bytes: ArrayBuffer | Uint8Array): string => {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  arr.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
};
const fromB64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

function read(uid: string): LockRecord | null {
  try {
    const rec = JSON.parse(localStorage.getItem(key(uid)) || 'null');
    return rec && typeof rec.salt === 'string' && typeof rec.hash === 'string' ? (rec as LockRecord) : null;
  } catch {
    return null;
  }
}

async function hashPin(pin: string, salt: string, iterations: number): Promise<string> {
  const material = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(salt) as BufferSource, iterations }, material, 256);
  return toB64(bits);
}

const iterationsOf = (rec: LockRecord): number => (Number.isInteger(rec.iter) && rec.iter! > 0 ? rec.iter! : LEGACY_ITERATIONS);

async function freshHash(pin: string): Promise<Pick<LockRecord, 'salt' | 'hash' | 'iter'>> {
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await hashPin(pin, salt, PIN_ITERATIONS), iter: PIN_ITERATIONS };
}

export const isValidPin = (pin: string): boolean => new RegExp(`^[0-9]{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`).test(pin);
export const isLockOn = (uid: string): boolean => read(uid) !== null;
export const hasBiometric = (uid: string): boolean => Boolean(read(uid)?.bio);

/** Why a PIN cannot be chosen as a NEW PIN, or null. PINs chosen earlier are never checked against this. */
export function newPinProblem(pin: string): string | null {
  if (!isValidPin(pin)) return 'The PIN must be 4 to 12 digits.';
  const steps = new Set(Array.from(pin.slice(1), (d, i) => Number(d) - Number(pin[i])));
  const [step] = steps;
  if (steps.size === 1 && Math.abs(step) <= 1) return 'This PIN is too easy to guess. Do not use one repeated digit or a row like 1234.';
  return null;
}

export async function setPin(uid: string, pin: string): Promise<void> {
  const problem = newPinProblem(pin);
  if (problem) throw new Error(problem);
  const fields = await freshHash(pin);
  localStorage.setItem(key(uid), JSON.stringify({ ...fields, bio: read(uid)?.bio } satisfies LockRecord));
}

function readFails(uid: string): { count: number; until: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(failsKey(uid)) || 'null');
    return { count: Number(saved?.count) || 0, until: Number(saved?.until) || 0 };
  } catch {
    return { count: 0, until: 0 };
  }
}

function writeFails(uid: string, fails: { count: number; until: number } | null): void {
  try {
    if (fails) localStorage.setItem(failsKey(uid), JSON.stringify(fails));
    else localStorage.removeItem(failsKey(uid));
  } catch {
    // Storage unavailable: no delay rather than a stuck screen.
  }
}

/** How long until the next PIN try is allowed. */
export function waitLeftMs(uid: string): number {
  const { count, until } = readFails(uid);
  const left = until - Date.now();
  if (left <= MAX_WAIT_MS) return Math.max(0, left);
  // The phone's clock was moved back: start a normal wait again.
  writeFails(uid, { count, until: Date.now() + MAX_WAIT_MS });
  return MAX_WAIT_MS;
}

export const clearPinFails = (uid: string): void => writeFails(uid, null);

export const waitMessage = (ms: number, urdu: boolean): string =>
  urdu
    ? `بہت سی غلط کوششیں۔ ${Math.ceil(ms / 1000)} سیکنڈ بعد دوبارہ کوشش کریں۔`
    : `Too many wrong tries. Wait ${Math.ceil(ms / 1000)} seconds.`;

/** Rewrites a record saved with fewer rounds. Never stands in the way of unlocking. */
async function upgradeRecord(uid: string, pin: string, old: LockRecord): Promise<void> {
  if (iterationsOf(old) >= PIN_ITERATIONS) return;
  try {
    const fields = await freshHash(pin);
    const now = read(uid);
    // The lock may have been turned off or changed (another tab) while hashing.
    if (now?.hash === old.hash) localStorage.setItem(key(uid), JSON.stringify({ ...now, ...fields } satisfies LockRecord));
  } catch {
    // Storage full or unavailable: the old record still works, try again next time.
  }
}

/**
 * The one way to check a PIN, so every screen shares the same wrong-try delay. While a delay is running the PIN
 * is not looked at. `waitMs` is the delay left after this call.
 */
export async function checkPin(uid: string, pin: string): Promise<{ ok: boolean; waitMs: number }> {
  const rec = read(uid);
  if (!rec) return { ok: true, waitMs: 0 };
  const left = waitLeftMs(uid);
  if (left > 0) return { ok: false, waitMs: left };
  // Counted before the slow hash, so closing or reloading the app in the middle does not give a free try.
  const count = readFails(uid).count + 1;
  const wait = count < FREE_TRIES ? 0 : Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (count - FREE_TRIES));
  writeFails(uid, { count, until: wait ? Date.now() + wait : 0 });
  if ((await hashPin(pin, rec.salt, iterationsOf(rec))) !== rec.hash) return { ok: false, waitMs: waitLeftMs(uid) };
  clearPinFails(uid);
  await upgradeRecord(uid, pin, rec);
  return { ok: true, waitMs: 0 };
}

export function turnOffLock(uid: string): void {
  localStorage.removeItem(key(uid));
  clearPinFails(uid);
}

/** True when this phone can check a fingerprint / face (a built-in authenticator). */
export async function biometricAvailable(): Promise<boolean> {
  try {
    if (!window.PublicKeyCredential || !navigator.credentials) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function enableBiometric(uid: string): Promise<boolean> {
  const rec = read(uid);
  if (!rec) return false;
  try {
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: 'BOOK GENIUS' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'hisabpro-device-lock', displayName: 'BOOK GENIUS lock' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
    if (!cred) return false;
    localStorage.setItem(key(uid), JSON.stringify({ ...rec, bio: toB64(cred.rawId) } satisfies LockRecord));
    return true;
  } catch {
    return false;
  }
}

export function disableBiometric(uid: string): void {
  const rec = read(uid);
  if (rec) localStorage.setItem(key(uid), JSON.stringify({ ...rec, bio: undefined } satisfies LockRecord));
}

export async function verifyBiometric(uid: string): Promise<boolean> {
  const rec = read(uid);
  if (!rec?.bio) return false;
  try {
    const got = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: fromB64(rec.bio) as BufferSource }],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    return Boolean(got);
  } catch {
    return false;
  }
}
