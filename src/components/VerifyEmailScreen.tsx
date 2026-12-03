import { sendEmailVerification } from 'firebase/auth';
import React, { useState } from 'react';
import { useBook } from '../context/BookContext';
import { authErrorMessage } from '../lib/authCore';
import { auth } from '../lib/firebase';

/** Shown to email/password users until they click the link in their inbox. */
export const VerifyEmailScreen: React.FC = () => {
  const { user, refreshVerification, logout } = useBook();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      await work();
    } catch (error) {
      setNote(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#EEF1F5] text-[#17251D] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-sm p-6 space-y-4">
        <h2 className="text-xl font-bold">Verify your email</h2>
        <p className="text-sm text-slate-600">
          We sent a link to <span className="font-semibold">{user?.email}</span>. Open it, then come back here. Check your spam
          folder too.
        </p>
        {note && <div role="alert" className="text-xs rounded p-3 bg-amber-50 border border-amber-200 text-amber-800">{note}</div>}
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              if (!(await refreshVerification())) setNote('Not verified yet. Open the link in the email first.');
            })
          }
          className="w-full min-h-[44px] bg-[#2878C0] hover:bg-[#1F66A8] disabled:opacity-60 text-white font-semibold text-sm rounded-md cursor-pointer"
        >
          I have verified my email
        </button>
        <div className="flex justify-between text-xs font-semibold">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (auth.currentUser) await sendEmailVerification(auth.currentUser);
                setNote('A new verification email has been sent.');
              })
            }
            className="text-[#2878C0] hover:underline cursor-pointer"
          >
            Resend email
          </button>
          <button type="button" onClick={() => void logout()} className="text-slate-600 hover:underline cursor-pointer">
            Use a different account
          </button>
        </div>
      </div>
    </div>
  );
};
