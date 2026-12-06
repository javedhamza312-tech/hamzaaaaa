import React, { useState } from 'react';
import { ArrowLeft, Frown, KeyRound, Smartphone } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { AccountIdBox } from './AccountIdBox';
import { ManualPaymentInfo } from './ManualPaymentInfo';
import { hasManualPayment, readManualPaymentConfig } from '../lib/manualPayment';
import { PLAN_PRICES, TRIAL_DAYS, isAccessPinValid, rememberUnlock } from '../lib/subscription';

interface Props {
  uid: string;
  /** The date the last paid period ran to, when the account had paid before. */
  endedOn?: string;
  onUnlocked: () => void;
}

/** Shown when the free trial is over. Same flow as Book Keeper: Login / Purchase, plus an access PIN. */
const TrialExpiredScreen: React.FC<Props> = ({ uid, endedOn, onUnlocked }) => {
  const { logout } = useBook();
  const [view, setView] = useState<'expired' | 'purchase'>('expired');
  const [devices, setDevices] = useState(1);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [checking, setChecking] = useState(false);
  const [payNote, setPayNote] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [loginNote, setLoginNote] = useState('');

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

  if (view === 'purchase') {
    return (
      <div className="min-h-screen bg-white text-[#17251D] flex flex-col">
        <header className="h-14 bg-[#087C46] text-white flex items-center px-3 gap-3">
          <button
            type="button"
            aria-label="Back"
            onClick={() => setView('expired')}
            className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="flex-1 text-center font-semibold pe-12">Purchase</h1>
        </header>
        <main className="flex-1 flex flex-col items-center justify-between max-w-md w-full mx-auto px-6 py-10">
          <Smartphone className="w-24 h-24 mt-8" />
          <div className="flex items-center justify-center gap-3" role="radiogroup" aria-label="Number of devices">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={devices === n}
                onClick={() => setDevices(n)}
                className={`w-11 h-11 rounded text-lg ${
                  devices === n ? 'bg-[#087C46] text-white' : 'text-[#087C46]'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="text-center space-y-3">
            <p>
              1 year subscription for {devices} device{devices > 1 ? 's' : ''}
            </p>
            <p className="text-2xl font-bold text-[#087C46]">Price: {formatCurrency(PLAN_PRICES[devices], 'PKR')}</p>
            <AccountIdBox uid={uid} />
            {showManual && <ManualPaymentInfo amount={PLAN_PRICES[devices]} devices={devices} accountId={uid} />}
            {payNote && (
              <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded p-2" role="status">
                {payNote}
              </p>
            )}
          </div>
        </main>
        <button
          type="button"
          onClick={() => {
            if (hasManualPayment(readManualPaymentConfig())) {
              setPayNote('');
              setShowManual(true);
            } else {
              setPayNote('Online payment is not switched on yet. Please contact support to buy your subscription.');
            }
          }}
          className="h-14 bg-[#087C46] text-white font-medium tracking-wide"
        >
          PAY NOW
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F8F6] flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-lg shadow-lg p-6 text-center space-y-4">
        <Frown className="w-24 h-24 mx-auto text-[#17251D]" strokeWidth={1.5} />
        <h1 className="text-xl font-semibold text-[#17251D]">Trial Period/Subscription Expired</h1>
        <p className="text-sm text-slate-600">
          Your {TRIAL_DAYS}-day free trial is over. Purchase/Renew subscription to continue using the app. Your data is
          safe and will not be deleted.
          <br />
          Already purchased? Tap on Login.
        </p>
        {endedOn && (
          <p className="text-sm font-semibold text-amber-800">{`Your subscription ended on ${endedOn}.`}</p>
        )}
        <div className="space-y-2">
          <button
            type="button"
            // Login is only for people who already bought a subscription. There is no paid
            // subscription on record yet, so nobody gets in this way until payments are connected.
            onClick={() =>
              setLoginNote(
                'No active subscription was found for this account. Tap Purchase/Renew to buy one, or enter an access PIN below.'
              )
            }
            className="w-full h-11 rounded bg-[#087C46] text-white font-medium"
          >
            Login
          </button>
          {loginNote && (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-2" role="alert">
              {loginNote}
            </p>
          )}
          <button
            type="button"
            onClick={() => setView('purchase')}
            className="w-full h-11 rounded bg-[#087C46] text-white font-medium"
          >
            Purchase/Renew
          </button>
        </div>
        <form onSubmit={unlock} className="border-t border-slate-200 pt-4 space-y-2 text-start">
          <label htmlFor="access-pin" className="flex items-center gap-1.5 text-sm font-medium text-[#17251D]">
            <KeyRound className="w-4 h-4" /> Have an access PIN?
          </label>
          <div className="flex gap-2">
            <input
              id="access-pin"
              type="password"
              inputMode="numeric"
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
        <button
          type="button"
          onClick={() => void logout()}
          className="text-xs text-slate-500 underline"
        >
          Sign out of this account
        </button>
      </div>
    </div>
  );
};

export default TrialExpiredScreen;
