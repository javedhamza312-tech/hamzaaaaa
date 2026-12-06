import React, { useState } from 'react';
import { Check, Smartphone } from 'lucide-react';
import { useBook } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { ManualPaymentInfo } from './ManualPaymentInfo';
import { hasManualPayment, readManualPaymentConfig } from '../lib/manualPayment';
import { PLAN_PRICES } from '../lib/subscription';
import { useAccess } from '../lib/useAccess';
import { AccountIdBox } from './AccountIdBox';

const FEATURES = [
  'Complete accounting package',
  'Yearly subscription plans',
  'Unlimited accounts and items',
  'Unlimited transactions',
  'Free updates',
  'Free sync across devices',
  'Free customer support',
  'Free license transfer',
];

/** More > Buy Subscription: what you get, how many devices, the price, and Buy. */
export const SubscriptionPanel: React.FC<{ onOpenTerms: () => void }> = ({ onOpenTerms }) => {
  const { user, business } = useBook();
  const ur = business?.language === 'ur';
  const [tab, setTab] = useState<'about' | 'buy'>('buy');
  const [devices, setDevices] = useState(1);
  const [note, setNote] = useState('');
  const [showManual, setShowManual] = useState(false);

  const access = useAccess(user);
  const status =
    access.reason === 'unlocked'
      ? 'Your account has full access.'
      : access.reason === 'paid'
        ? `Subscribed until ${access.paidUntil}.`
        : access.reason === 'trial'
        ? `Free trial: ${access.daysLeft} day${access.daysLeft > 1 ? 's' : ''} left.`
        : 'Your free trial is over.';

  return (
    <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
      <div className="flex border-b border-slate-200" role="tablist">
        {(
          [
            ['about', ur ? 'ہمارے بارے میں' : 'About Us'],
            ['buy', ur ? 'سبسکرپشن خریدیں' : 'Buy Subscription'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`flex-1 h-11 text-sm font-semibold ${
              tab === key ? 'text-[#087C46] border-b-2 border-[#087C46]' : 'text-slate-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="bg-[#087C46] text-white px-4 py-5 space-y-3">
        <p className="font-bold">Buy HISABPRO GLOBAL Subscription</p>
        <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
          {FEATURES.map((f) => (
            <li key={f} className="flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" /> {f}
            </li>
          ))}
        </ul>
      </div>

      <p className="px-4 pt-3 text-xs text-slate-500" role="status">
        {status}
      </p>

      {tab === 'about' ? (
        <div className="p-4 text-sm text-slate-700 space-y-2">
          <p>
            HISABPRO GLOBAL is a complete accounting app for your business: invoices, purchases, stock, reports and
            more, on your phone and your computer.
          </p>
          <p>Your records are saved to your account and are never deleted when a trial ends.</p>
        </div>
      ) : (
        <div className="p-4 space-y-4">
          <Smartphone className="w-14 h-14 mx-auto" />
          <div className="flex items-center justify-center gap-2" role="radiogroup" aria-label="Number of devices">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={devices === n}
                onClick={() => setDevices(n)}
                className={`w-11 h-11 rounded text-lg ${
                  devices === n ? 'bg-[#087C46] text-white' : 'text-[#087C46] border border-slate-200'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="text-center space-y-1">
            <p className="text-sm">
              1 year subscription for {devices} device{devices > 1 ? 's' : ''}
            </p>
            <p className="text-2xl font-bold text-[#087C46]">Price: {formatCurrency(PLAN_PRICES[devices], 'PKR')}</p>
          </div>
          {user && <AccountIdBox uid={user.uid} />}
          {showManual && <ManualPaymentInfo amount={PLAN_PRICES[devices]} devices={devices} accountId={user?.uid} />}
          {note && (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-2" role="status">
              {note}
            </p>
          )}
          <p className="text-xs text-center text-slate-600">
            By clicking &lsquo;Buy&rsquo;, you agree to our{' '}
            <button type="button" onClick={onOpenTerms} className="text-blue-600 underline">
              Privacy Policy and Terms &amp; Conditions
            </button>
            .
          </p>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() =>
                setNote(
                  'No active subscription was found for this account. If you have just paid, it can take a little while to show here.'
                )
              }
              className="h-11 rounded border border-slate-300 text-sm"
            >
              Already Purchased?
            </button>
            <button
              type="button"
              onClick={() => {
                if (hasManualPayment(readManualPaymentConfig())) {
                  setNote('');
                  setShowManual(true);
                } else {
                  setNote('Online payment is not switched on yet. Please contact support to buy your subscription.');
                }
              }}
              className="h-11 rounded bg-[#087C46] text-white text-sm font-medium"
            >
              Buy
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
