/**
 * App lock: a PIN (and, if the phone has it, the fingerprint / face unlock) asked when the app opens and when it
 * comes back after a while in the background. It lives on this device only; nothing about it is sent anywhere.
 * It protects the open app from someone who picks up the phone. The account itself is still protected by the login.
 */
interface LockRecord {
  salt: string;
  hash: string;
  /** Id of the fingerprint / face credential made on this device, if the person turned it on. */
  bio?: string;
}

const key = (uid: string) => `hp_lock_${uid}`;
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

async function hashPin(pin: string, salt: string): Promise<string> {
  const material = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(salt) as BufferSource, iterations: 100_000 }, material, 256);
  return toB64(bits);
}

export const isValidPin = (pin: string): boolean => /^[0-9]{4,6}$/.test(pin);
export const isLockOn = (uid: string): boolean => read(uid) !== null;
export const hasBiometric = (uid: string): boolean => Boolean(read(uid)?.bio);

export async function setPin(uid: string, pin: string): Promise<void> {
  if (!isValidPin(pin)) throw new Error('The PIN must be 4 to 6 digits.');
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
  const prev = read(uid);
  localStorage.setItem(key(uid), JSON.stringify({ salt, hash: await hashPin(pin, salt), bio: prev?.bio } satisfies LockRecord));
}

export async function verifyPin(uid: string, pin: string): Promise<boolean> {
  const rec = read(uid);
  if (!rec) return true;
  return (await hashPin(pin, rec.salt)) === rec.hash;
}

export function turnOffLock(uid: string): void {
  localStorage.removeItem(key(uid));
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
        rp: { name: 'HISABPRO' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'hisabpro-device-lock', displayName: 'HISABPRO lock' },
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
  if (rec) localStorage.setItem(key(uid), JSON.stringify({ salt: rec.salt, hash: rec.hash } satisfies LockRecord));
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
