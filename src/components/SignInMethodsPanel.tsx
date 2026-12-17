import { ConfirmationResult, RecaptchaVerifier } from 'firebase/auth';
import React, { useCallback, useRef, useState } from 'react';
import { useReleaseSignIn } from '../lib/useReleaseSignIn';
import { AUTH_FEATURES, USE_REDIRECT_SIGN_IN } from '../lib/authConfig';
import {
  authErrorMessage,
  linkEmailPassword,
  linkOAuth,
  normalizePhoneNumber,
  OAuthMethod,
  sendPhoneLinkCode,
} from '../lib/authCore';
import { auth } from '../lib/firebase';

const inputClass = 'min-h-[40px] border border-slate-300 rounded-xl px-2.5 py-1.5 text-sm bg-white flex-1 min-w-[160px]';
const buttonClass =
  'min-h-[40px] px-3 rounded-xl border border-[#087C46] text-[#087C46] text-xs font-semibold disabled:opacity-60 cursor-pointer';

/** Adds more sign-in methods to the SAME account, so the same books open whichever one is used. */
export const SignInMethodsPanel: React.FC = () => {
  const [, setVersion] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(auth.currentUser?.email || '');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const recaptchaHostRef = useRef<HTMLDivElement>(null);
  const verifierRef = useRef<RecaptchaVerifier | null>(null);

  // A provider window that is cancelled may never answer, so its buttons are freed when the visitor returns.
  const [inProvider, setInProvider] = useState(false);
  const attempt = useRef(0);
  const release = useCallback(() => {
    attempt.current++;
    setInProvider(false);
    setBusy(false);
  }, []);
  useReleaseSignIn(inProvider, release);

  const user = auth.currentUser;
  if (!user) return null;
  const linked = new Set(user.providerData.map((p) => p.providerId));

  const run = async (work: () => Promise<void>, success: string) => {
    if (busy) return;
    const mine = ++attempt.current;
    setBusy(true);
    setNote('');
    try {
      await work();
      await user.reload();
      // A method that was added is reported even if the buttons were already freed.
      setNote(success);
      setVersion((v) => v + 1);
    } catch (error) {
      if (mine === attempt.current) setNote(authErrorMessage(error));
    } finally {
      if (mine === attempt.current) {
        setBusy(false);
        setInProvider(false);
      }
    }
  };

  const addOAuth = (method: OAuthMethod) => {
    if (busy) return;
    setInProvider(true);
    void run(() => linkOAuth(user, method, USE_REDIRECT_SIGN_IN), 'Sign-in method added.');
  };

  const sendCode = () => {
    const number = normalizePhoneNumber(phone);
    if (!number) {
      setNote('Enter a valid mobile number, for example 0300 1234567.');
      return;
    }
    void run(async () => {
      verifierRef.current?.clear();
      const holder = document.createElement('div');
      recaptchaHostRef.current!.appendChild(holder);
      verifierRef.current = new RecaptchaVerifier(auth, holder, { size: 'invisible' });
      setConfirmation(await sendPhoneLinkCode(user, number, verifierRef.current));
    }, 'Code sent by SMS.');
  };

  const row = (label: string, id: string, action: React.ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-t border-slate-100">
      <span className="text-sm text-slate-800">{label}</span>
      {linked.has(id) ? <span className="text-xs font-semibold text-[#087C46]">Added ✓</span> : action}
    </div>
  );

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-1">
      <h3 className="text-sm font-bold text-slate-900">Sign-in methods</h3>
      <p className="text-xs text-slate-500">Every method added here opens this same account and the same books.</p>

      {row('Google', 'google.com', <button type="button" disabled={busy} onClick={() => addOAuth('google.com')} className={buttonClass}>Add Google</button>)}
      {AUTH_FEATURES.facebook &&
        row('Facebook', 'facebook.com', <button type="button" disabled={busy} onClick={() => addOAuth('facebook.com')} className={buttonClass}>Add Facebook</button>)}
      {AUTH_FEATURES.apple &&
        row('Apple', 'apple.com', <button type="button" disabled={busy} onClick={() => addOAuth('apple.com')} className={buttonClass}>Add Apple</button>)}
      {AUTH_FEATURES.email &&
        row(
          'Email and password',
          'password',
          <div className="flex flex-wrap gap-2 w-full">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" className={inputClass} />
            <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password (8+)" aria-label="New password" className={inputClass} />
            <button type="button" disabled={busy || !email || password.length < 8} onClick={() => void run(() => linkEmailPassword(user, email, password), 'Password added.')} className={buttonClass}>
              Add password
            </button>
          </div>
        )}
      {AUTH_FEATURES.phone &&
        row(
          'Mobile number',
          'phone',
          <div className="flex flex-wrap gap-2 w-full">
            {!confirmation ? (
              <>
                <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0300 1234567" aria-label="Mobile number" className={inputClass} />
                <button type="button" disabled={busy || !phone} onClick={sendCode} className={buttonClass}>Send code</button>
              </>
            ) : (
              <>
                <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6-digit code" aria-label="Verification code" className={inputClass} />
                <button type="button" disabled={busy || code.length < 6} onClick={() => void run(async () => { await confirmation.confirm(code); setConfirmation(null); }, 'Mobile number added.')} className={buttonClass}>
                  Verify
                </button>
              </>
            )}
          </div>
        )}
      <div ref={recaptchaHostRef} />
      {note && <div role="status" className="text-xs rounded-xl p-2.5 bg-slate-50 border border-slate-200 text-slate-700">{note}</div>}
    </div>
  );
};
