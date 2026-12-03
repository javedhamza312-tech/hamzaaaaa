import { RecaptchaVerifier, ConfirmationResult } from 'firebase/auth';
import React, { useEffect, useRef, useState } from 'react';
import { AUTH_FEATURES } from '../lib/authConfig';
import {
  authErrorMessage,
  normalizePhoneNumber,
  resetPassword,
  sendPhoneCode,
  signInWithEmail,
  signUpWithEmail,
} from '../lib/authCore';
import { auth } from '../lib/firebase';

const inputClass = 'w-full min-h-[44px] border border-slate-300 rounded-md px-3 py-2 text-sm bg-white';
const primaryClass =
  'w-full min-h-[44px] bg-[#2878C0] hover:bg-[#1F66A8] disabled:opacity-60 text-white font-semibold text-sm rounded-md px-4 py-2.5 cursor-pointer';
const linkClass = 'text-xs font-semibold text-[#2878C0] hover:underline cursor-pointer';

/** Email/password and phone OTP sign-in forms (shown only when enabled). */
export const EmailPhoneSignIn: React.FC = () => {
  const [tab, setTab] = useState<'email' | 'phone'>(AUTH_FEATURES.email ? 'email' : 'phone');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const verifierRef = useRef<RecaptchaVerifier | null>(null);
  const recaptchaHostRef = useRef<HTMLDivElement>(null);

  const clearVerifier = () => {
    verifierRef.current?.clear();
    verifierRef.current = null;
    if (recaptchaHostRef.current) recaptchaHostRef.current.innerHTML = '';
  };
  useEffect(() => clearVerifier, []);

  if (!AUTH_FEATURES.email && !AUTH_FEATURES.phone) return null;

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      setMessage({ kind: 'error', text: authErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const submitEmail = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (mode === 'signup') {
        if (password.length < 8) {
          setMessage({ kind: 'error', text: 'Use at least 8 characters for your password.' });
          return;
        }
        await signUpWithEmail(auth, email, password);
      } else {
        await signInWithEmail(auth, email, password);
      }
    });
  };

  const forgotPassword = () =>
    void run(async () => {
      if (!email.trim()) {
        setMessage({ kind: 'error', text: 'Enter your email first.' });
        return;
      }
      await resetPassword(auth, email);
      setMessage({ kind: 'ok', text: 'If an account exists for this email, a reset link has been sent.' });
    });

  const sendCode = (e: React.FormEvent) => {
    e.preventDefault();
    const number = normalizePhoneNumber(phone);
    if (!number) {
      setMessage({ kind: 'error', text: 'Enter a valid mobile number, for example 0300 1234567.' });
      return;
    }
    void run(async () => {
      clearVerifier();
      const holder = document.createElement('div');
      recaptchaHostRef.current!.appendChild(holder);
      verifierRef.current = new RecaptchaVerifier(auth, holder, { size: 'invisible' });
      try {
        setConfirmation(await sendPhoneCode(auth, number, verifierRef.current));
        setMessage({ kind: 'ok', text: `We sent a 6-digit code to ${number}.` });
      } catch (error) {
        clearVerifier();
        throw error;
      }
    });
  };

  const verifyCode = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await confirmation!.confirm(code.trim());
    });
  };

  return (
    <div className="space-y-3 border-t border-slate-200 pt-4">
      {AUTH_FEATURES.email && AUTH_FEATURES.phone && (
        <div className="grid grid-cols-2 gap-2">
          {(['email', 'phone'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setMessage(null);
              }}
              className={`min-h-[40px] rounded-md text-sm font-semibold border cursor-pointer ${
                tab === key ? 'bg-[#2878C0] text-white border-[#2878C0]' : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              {key === 'email' ? 'Email' : 'Mobile number'}
            </button>
          ))}
        </div>
      )}

      {message && (
        <div
          role="alert"
          className={`text-xs rounded p-3 border ${
            message.kind === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {message.text}
        </div>
      )}

      {tab === 'email' && AUTH_FEATURES.email && (
        <form onSubmit={submitEmail} className="space-y-2.5">
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" aria-label="Email address" className={inputClass} />
          <input
            type="password"
            required
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'signup' ? 'Create a password (8+ characters)' : 'Password'}
            aria-label="Password"
            className={inputClass}
          />
          <button type="submit" disabled={busy} className={primaryClass}>
            {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in with Email'}
          </button>
          <div className="flex justify-between">
            <button type="button" onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')} className={linkClass}>
              {mode === 'signin' ? 'Create a new account' : 'I already have an account'}
            </button>
            {mode === 'signin' && (
              <button type="button" onClick={forgotPassword} className={linkClass}>
                Forgot password?
              </button>
            )}
          </div>
        </form>
      )}

      {tab === 'phone' && AUTH_FEATURES.phone && (
        <>
          {!confirmation ? (
            <form onSubmit={sendCode} className="space-y-2.5">
              <input type="tel" required autoComplete="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0300 1234567" aria-label="Mobile number" className={inputClass} />
              <button type="submit" disabled={busy} className={primaryClass}>
                {busy ? 'Sending…' : 'Send code'}
              </button>
              <p className="text-[11px] text-slate-500">
                Already use HisabPro with Google or email? Sign in that way first, then add your number under More. A new number
                sign-in starts a separate, empty account. Standard SMS charges may apply.
              </p>
            </form>
          ) : (
            <form onSubmit={verifyCode} className="space-y-2.5">
              <input type="text" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6-digit code" aria-label="Verification code" className={inputClass} />
              <button type="submit" disabled={busy || code.length < 6} className={primaryClass}>
                {busy ? 'Verifying…' : 'Verify and sign in'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmation(null);
                  setCode('');
                  setMessage(null);
                }}
                className={linkClass}
              >
                Change number or resend
              </button>
            </form>
          )}
          <div ref={recaptchaHostRef} />
        </>
      )}
    </div>
  );
};
