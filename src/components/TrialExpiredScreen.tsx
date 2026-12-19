import React, { useState } from 'react';
import { Check, KeyRound, LockKeyhole, RefreshCw } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { AccountIdBox } from './AccountIdBox';
import { ManualPaymentInfo } from './ManualPaymentInfo';
import { hasManualPayment, readManualPaymentConfig } from '../lib/manualPayment';
import { isIosApp, isPlayApp } from '../lib/appMode';
import { PLAN_PRICES, TRIAL_DAYS, formatPlanPrice, isAccessPinValid, rememberUnlock } from '../lib/subscription';

interface Props {
  uid: string;
  /** The date the last paid period ran to, when the account had paid before. */
  endedOn?: string;
  onUnlocked: () => void;
}

/**
 * Shown when the free trial or a paid subscription is over. One page for phones and laptops:
 * on a phone the plan, the payment steps and the PIN sit one under the other; on a laptop the plan is on the
 * left and the payment steps on the right.
 */
const TrialExpiredScreen: React.FC<Props> = ({ uid, endedOn, onUnlocked }) => {
  const { logout } = useBook();
  const [devices, setDevices] = useState(1);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [checking, setChecking] = useState(false);
  const [loginNote, setLoginNote] = useState('');
  const canPayByHand = hasManualPayment(readManualPaymentConfig());
  const playApp = isPlayApp();

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecking(true);
    setPinError('');
    try {
      const ok = await isAccessPinValid(pin, import.meta.env.VITE_FREE_ACCESS_PIN_HASH as string | undefined);
      if (!ok) {
        setPinError('Wrong PIN. Please check it and try again.');
        return;
      }
      rememberUnlock(uid);
      onUnlocked();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F8F6] text-[#17251D]">
      <header className="h-14 bg-[#087C46] text-white flex items-center justify-between px-4">
        <span className="font-semibold tracking-wide">BOOK GENIUS</span>
        <button type="button" onClick={() => void logout()} className="text-xs underline opacity-90">
          Sign out of this account
        </button>
      </header>

      <main className="max-w-4xl mx-auto p-4 md:p-8 space-y-4">
        <section className="bg-white rounded-lg shadow p-5 flex items-start gap-4">
          <div className="shrink-0 w-12 h-12 rounded-full bg-amber-50 flex items-center justify-center">
            <LockKeyhole className="w-6 h-6 text-amber-700" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold">Trial Period/Subscription Expired</h1>
            <p className="text-sm text-slate-600">
              {playApp
                ? 'Your subscription or free trial has ended. Your data is safe and will not be deleted.'
                : `Your ${TRIAL_DAYS}-day free trial is over. Purchase/Renew subscription to continue using the app. Your data is safe and will not be deleted.`}
            </p>
            {endedOn && <p className="text-sm font-semibold text-amber-800">{`Your subscription ended on ${endedOn}.`}</p>}
          </div>
        </section>

        {!playApp && (
        <div className="grid md:grid-cols-2 gap-4 items-start">
          <section className="bg-white rounded-lg shadow p-5 space-y-4">
            <h2 className="font-semibold">Choose how many devices</h2>
            <div className="space-y-2" role="radiogroup" aria-label="Number of devices">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={devices === n}
                  aria-label={String(n)}
                  onClick={() => setDevices(n)}
                  className={`w-full min-h-12 px-4 rounded-lg border-2 flex items-center justify-between text-start ${
                    devices === n ? 'border-[#087C46] bg-emerald-50' : 'border-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${devices === n ? 'border-[#087C46] bg-[#087C46] text-white' : 'border-slate-300'}`}>
                      {devices === n && <Check className="w-3 h-3" />}
                    </span>
                    <span aria-hidden="true">{`${n} device${n > 1 ? 's' : ''}`}</span>
                  </span>
                  <span className="font-mono-num text-sm" data-no-translate aria-hidden="true">{formatPlanPrice(PLAN_PRICES[n])}</span>
                </button>
              ))}
            </div>
            <div className="text-center border-t border-slate-100 pt-3">
              <p className="text-sm text-slate-600">{`1 year subscription for ${devices} device${devices > 1 ? 's' : ''}`}</p>
              <p className="text-2xl font-bold text-[#087C46]">{`Price: ${formatPlanPrice(PLAN_PRICES[devices])}`}</p>
            </div>
          </section>

          <section className="bg-white rounded-lg shadow p-5 space-y-3">
            <h2 className="font-semibold">How to subscribe</h2>
            <ol className="text-sm text-slate-700 space-y-1 list-decimal ps-5">
              <li>Pay the price shown to one of the accounts below.</li>
              <li>Send the payment screenshot and your Account ID on WhatsApp.</li>
              <li>We switch your account on. Then tap Check again.</li>
            </ol>
            <AccountIdBox uid={uid} />
            {canPayByHand ? (
              <ManualPaymentInfo amount={PLAN_PRICES[devices]} devices={devices} accountId={uid} />
            ) : (
              <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5" role="status">
                Online payment is not switched on yet. Please contact support to buy your subscription.
              </p>
            )}
            <button
              type="button"
              // The paid record is read live, so this only re-asks the server (and a fresh page load).
              onClick={() => {
                setLoginNote('No active subscription was found for this account. If you have just paid, it can take a little while to show here.');
              }}
              className="w-full h-11 rounded bg-[#087C46] text-white font-medium inline-flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" /> Check again
            </button>
            {loginNote && (
              <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-2" role="alert">
                {loginNote}
              </p>
            )}
          </section>
        </div>
        )}

        {/* Apple does not allow unlocking with a code inside an iPhone app (guideline 3.1.1). */}
        {!isIosApp() && (
        <form onSubmit={unlock} className="bg-white rounded-lg shadow p-5 space-y-2 md:max-w-md">
          <label htmlFor="access-pin" className="flex items-center gap-1.5 text-sm font-medium">
            <KeyRound className="w-4 h-4" /> Have an access PIN?
          </label>
          <div className="flex gap-2">
            <input
              id="access-pin"
              type="password"
              inputMode="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                setPinError('');
              }}
              placeholder="Enter PIN"
              className="flex-1 min-w-0 h-11 px-3 border border-slate-300 rounded"
            />
            <button
              type="submit"
              disabled={checking || !pin.trim()}
              className="h-11 px-4 rounded border border-[#087C46] text-[#087C46] font-medium disabled:opacity-50"
            >
              Unlock
            </button>
          </div>
          {pinError && (
            <p className="text-sm text-red-600" role="alert">
              {pinError}
            </p>
          )}
        </form>
        )}
      </main>
    </div>
  );
};

export default TrialExpiredScreen;
