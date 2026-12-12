import React, { useEffect, useState } from 'react';
import { Fingerprint, Lock } from 'lucide-react';
import { useBook } from '../context/BookContext';
import {
  PIN_MAX_LENGTH,
  biometricAvailable,
  checkPin,
  disableBiometric,
  enableBiometric,
  hasBiometric,
  isLockOn,
  newPinProblem,
  setPin,
  turnOffLock,
  waitMessage,
} from '../lib/appLock';

/** More > App Lock: turn the PIN (and fingerprint) lock of this phone on or off. */
export const AppLockSettings: React.FC<{ uid: string }> = ({ uid }) => {
  useBook();
  const [, tick] = useState(0);
  const refresh = () => tick((n) => n + 1);
  const [pin1, setPin1] = useState('');
  const [pin2, setPin2] = useState('');
  const [current, setCurrent] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [bioOk, setBioOk] = useState(false);
  useEffect(() => {
    void biometricAvailable().then(setBioOk);
  }, []);
  const on = isLockOn(uid);
  const [busy, setBusy] = useState(false);
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, PIN_MAX_LENGTH);
  const input = 'w-full border border-slate-300 rounded-xl px-3 py-2 text-sm tracking-widest bg-white';

  /** Checks the current PIN with the same wrong-try delay as the lock screen. */
  const currentIsRight = async (wrongText: string): Promise<boolean> => {
    const { ok, waitMs } = await checkPin(uid, current);
    if (!ok) setMsg({ ok: false, text: waitMs > 0 ? waitMessage(waitMs, document.documentElement.lang === 'ur') : wrongText });
    return ok;
  };

  // One at a time: hashing takes a moment, and a second tap must not count as a second try.
  const once = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const turnOn = async () => {
    const problem = newPinProblem(pin1);
    if (problem) return setMsg({ ok: false, text: problem });
    if (pin1 !== pin2) return setMsg({ ok: false, text: 'The two PINs are not the same.' });
    if (on && !(await currentIsRight('The current PIN is wrong.'))) return;
    await setPin(uid, pin1);
    setPin1('');
    setPin2('');
    setCurrent('');
    setMsg({ ok: true, text: on ? 'PIN changed.' : 'App lock is on. It asks for the PIN when the app opens and after the app has been away for a while.' });
    refresh();
  };

  const turnOff = async () => {
    if (!(await currentIsRight('Enter your current PIN to turn the lock off.'))) return;
    turnOffLock(uid);
    setCurrent('');
    setMsg({ ok: true, text: 'App lock is off.' });
    refresh();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3 max-w-md" data-testid="lock-settings">
      <div className="flex items-center gap-2">
        <Lock className="w-5 h-5 text-[#087C46]" />
        <h3 className="text-sm font-bold text-slate-900">{on ? 'App lock is ON (this phone)' : 'App lock is OFF'}</h3>
      </div>
      <p className="text-xs text-slate-600">
        A PIN asked when the app opens, so nobody can look at your books if they pick up your phone. It is kept on this phone only.
      </p>
      <p className="text-xs text-slate-600">A longer PIN (6 digits or more) is safer. The PIN does not encrypt your records, so keep your phone's own screen lock on too.</p>
      {msg && <div className={`rounded-xl px-3 py-2 text-sm font-semibold ${msg.ok ? 'bg-emerald-50 text-[#087C46]' : 'bg-red-50 text-red-700'}`} role="status">{msg.text}</div>}
      {on && <input type="password" inputMode="numeric" placeholder="Current PIN" value={current} onChange={(e) => setCurrent(digits(e.target.value))} className={input} data-testid="lock-current" />}
      <input type="password" inputMode="numeric" placeholder={on ? 'New PIN (4 to 12 digits)' : 'PIN (4 to 12 digits)'} value={pin1} onChange={(e) => setPin1(digits(e.target.value))} className={input} data-testid="lock-new" />
      <input type="password" inputMode="numeric" placeholder="Type the PIN again" value={pin2} onChange={(e) => setPin2(digits(e.target.value))} className={input} data-testid="lock-new2" />
      <button type="button" onClick={() => void once(turnOn)} disabled={busy} data-testid="lock-save" className="disabled:opacity-50 w-full min-h-[44px] rounded-xl bg-[#087C46] text-white text-sm font-bold cursor-pointer">
        {on ? 'Change PIN' : 'Turn on app lock'}
      </button>
      {on && bioOk && (
        <button
          type="button"
          onClick={async () => {
            if (hasBiometric(uid)) disableBiometric(uid);
            else if (!(await enableBiometric(uid))) setMsg({ ok: false, text: 'Fingerprint could not be turned on. The PIN still works.' });
            refresh();
          }}
          className="w-full min-h-[44px] rounded-xl border border-slate-300 text-sm font-semibold text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Fingerprint className="w-4 h-4 text-[#087C46]" /> {hasBiometric(uid) ? 'Turn off fingerprint' : 'Use fingerprint too'}
        </button>
      )}
      {on && (
        <button type="button" onClick={() => void once(turnOff)} disabled={busy} className="disabled:opacity-50 w-full min-h-[44px] rounded-xl border border-red-200 text-sm font-semibold text-red-700 cursor-pointer">
          Turn off app lock
        </button>
      )}
    </div>
  );
};
