import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Fingerprint, Lock } from 'lucide-react';
import { hasBiometric, isLockOn, turnOffLock, verifyBiometric, verifyPin } from '../lib/appLock';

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

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now();
      else if (isLockOn(uid) && hiddenAt.current && Date.now() - hiddenAt.current > RELOCK_AFTER_MS) {
        triedBio.current = false;
        setPin('');
        setLocked(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [uid]);

  // The lock can be turned on from Settings while the app is open: it applies from the next time the app comes back.
  const unlock = useCallback(() => {
    setLocked(false);
    setPin('');
    setError('');
  }, []);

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
    if (busy || value.length < 4) return;
    setBusy(true);
    try {
      if (await verifyPin(uid, value)) unlock();
      else {
        setError('Wrong PIN. Try again.');
        setPin('');
      }
    } finally {
      setBusy(false);
    }
  };

  if (!locked || !isLockOn(uid)) return null;
  return (
    <div className="fixed inset-0 z-[300] bg-[#F5F8F6] flex flex-col items-center justify-center p-6 text-[#17251D]" data-testid="app-lock" role="dialog" aria-label="App lock">
      <div className="w-14 h-14 rounded-full bg-[#087C46] text-white flex items-center justify-center mb-3">
        <Lock className="w-7 h-7" />
      </div>
      <h1 className="text-lg font-bold mb-1">HISABPRO GLOBAL</h1>
      <p className="text-sm text-slate-600 mb-4">Enter your PIN</p>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        maxLength={6}
        value={pin}
        data-testid="lock-pin"
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, 6);
          setPin(v);
          setError('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit(pin);
        }}
        className="w-44 text-center tracking-[0.5em] text-2xl border border-slate-300 rounded-md py-2 bg-white"
      />
      {error && <p className="text-sm text-red-600 mt-2" role="alert">{error}</p>}
      <button
        type="button"
        data-testid="lock-open"
        onClick={() => void submit(pin)}
        disabled={busy || pin.length < 4}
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
          if (window.confirm('Log out and remove the PIN from this phone? You can sign in again with your email or Google.')) {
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
