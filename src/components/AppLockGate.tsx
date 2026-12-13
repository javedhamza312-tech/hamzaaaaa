import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Fingerprint, Lock } from 'lucide-react';
import {
  PIN_MAX_LENGTH,
  PIN_MIN_LENGTH,
  checkPin,
  clearPinFails,
  hasBiometric,
  isLockOn,
  turnOffLock,
  verifyBiometric,
  waitLeftMs,
  waitMessage,
} from '../lib/appLock';
import { say } from '../lib/say';

/** After this long in the background the app asks for the PIN again. */
const RELOCK_AFTER_MS = 30_000;

/** Covers the app with a PIN screen while it is locked. Renders nothing when the person has not turned the lock on. */
export const AppLockGate: React.FC<{ uid: string; onForgot: () => void }> = ({ uid, onForgot }) => {
  const [locked, setLocked] = useState(() => isLockOn(uid));
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const hiddenAt = useRef(0);
  const triedBio = useRef(false);
  const screen = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [waitLeft, setWaitLeft] = useState(() => waitLeftMs(uid));

  useEffect(() => {
    if (waitLeft <= 0) return;
    const timer = window.setTimeout(() => setWaitLeft(waitLeftMs(uid)), Math.min(1000, waitLeft));
    return () => window.clearTimeout(timer);
  }, [uid, waitLeft]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now();
      else if (isLockOn(uid) && hiddenAt.current && Date.now() - hiddenAt.current > RELOCK_AFTER_MS) {
        triedBio.current = false;
        setPin('');
        setWaitLeft(waitLeftMs(uid));
        setLocked(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [uid]);

  // The screens underneath are only covered, so keep the keyboard (Tab) from reaching them.
  useEffect(() => {
    if (!locked) return;
    const keepInside = () => {
      if (screen.current && !screen.current.contains(document.activeElement)) field.current?.focus();
    };
    keepInside();
    document.addEventListener('focusin', keepInside);
    return () => document.removeEventListener('focusin', keepInside);
  }, [locked]);

  // The lock can be turned on from Settings while the app is open: it applies from the next time the app comes back.
  const unlock = useCallback(() => {
    clearPinFails(uid);
    setWaitLeft(0);
    setLocked(false);
    setPin('');
    setError('');
  }, [uid]);

  const tryBiometric = useCallback(async () => {
    if (!hasBiometric(uid)) return;
    if (await verifyBiometric(uid)) unlock();
  }, [uid, unlock]);

  useEffect(() => {
    if (locked && !triedBio.current) {
      triedBio.current = true;
      void tryBiometric();
    }
  }, [locked, tryBiometric]);

  const submit = async (value: string) => {
    if (busy || value.length < PIN_MIN_LENGTH) return;
    const left = waitLeftMs(uid);
    if (left > 0) {
      setWaitLeft(left);
      return;
    }
    setBusy(true);
    try {
      const { ok, waitMs } = await checkPin(uid, value);
      if (ok) unlock();
      else {
        setWaitLeft(waitMs);
        setError('Wrong PIN. Try again.');
        setPin('');
      }
    } finally {
      setBusy(false);
    }
  };

  if (!locked || !isLockOn(uid)) return null;
  return (
    <div ref={screen} className="fixed inset-0 z-[300] bg-[#F5F8F6] flex flex-col items-center justify-center p-6 text-[#17251D]" data-testid="app-lock" role="dialog" aria-label="App lock">
      <div className="w-14 h-14 rounded-full bg-[#087C46] text-white flex items-center justify-center mb-3">
        <Lock className="w-7 h-7" />
      </div>
      <h1 className="text-lg font-bold mb-1">HISABPRO GLOBAL</h1>
      <p className="text-sm text-slate-600 mb-4">Enter your PIN</p>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        ref={field}
        autoFocus
        maxLength={PIN_MAX_LENGTH}
        value={pin}
        data-testid="lock-pin"
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, PIN_MAX_LENGTH);
          setPin(v);
          setError('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit(pin);
        }}
        className="w-64 text-center tracking-[0.3em] text-2xl border border-slate-300 rounded-md py-2 bg-white"
      />
      {error && <p className="text-sm text-red-600 mt-2" role="alert">{error}</p>}
      {waitLeft > 0 && (
        <p className="text-sm text-slate-600 mt-1 text-center" data-testid="lock-wait">
          {waitMessage(waitLeft, document.documentElement.lang === 'ur')}
        </p>
      )}
      <button
        type="button"
        data-testid="lock-open"
        onClick={() => void submit(pin)}
        disabled={busy || pin.length < PIN_MIN_LENGTH || waitLeft > 0}
        className="mt-4 w-44 min-h-[44px] rounded-md bg-[#087C46] text-white text-sm font-bold disabled:opacity-50 cursor-pointer"
      >
        Open
      </button>
      {hasBiometric(uid) && (
        <button type="button" onClick={() => void tryBiometric()} className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-[#087C46] cursor-pointer">
          <Fingerprint className="w-5 h-5" /> Use fingerprint
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          const question =
            document.documentElement.lang === 'ur'
              ? 'لاگ آؤٹ کر کے اس فون سے پن ہٹا دیں؟ آپ اپنی ای میل یا گوگل سے دوبارہ سائن ان کر سکتے ہیں۔'
              : say('Log out and remove the PIN from this phone? You can sign in again with your email or Google.');
          if (window.confirm(question)) {
            turnOffLock(uid);
            onForgot();
          }
        }}
        className="mt-6 text-xs text-slate-500 underline cursor-pointer"
      >
        Forgot PIN? Log out
      </button>
    </div>
  );
};
