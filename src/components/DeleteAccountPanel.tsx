import React, { useEffect, useState } from 'react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useBook } from '../context/BookContext';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportFullBusinessBackupJson } from '../services/migrationService';

/**
 * Anyone can ask for their sign-in account and its data to be deleted. The request is saved for the owner of
 * the website, who deletes the account and its records (Google Play requires this option inside the app).
 * Nothing is deleted at the moment of asking, so a backup can be taken first and a mistake can be undone.
 */
export const DeleteAccountPanel: React.FC = () => {
  const { user, activeBusinessId } = useBook();
  const [state, setState] = useState<'loading' | 'none' | 'pending'>('loading');
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!user) return;
    let alive = true;
    getDoc(doc(db, 'deletionRequests', user.uid))
      .then((snap) => alive && setState(snap.exists() ? 'pending' : 'none'))
      .catch(() => alive && setState('none'));
    return () => {
      alive = false;
    };
  }, [user]);

  if (!user) return null;

  const backup = async () => {
    if (!activeBusinessId) return;
    setBusy(true);
    setMessage('Preparing your backup…');
    try {
      const { jsonString, fileName } = await exportFullBusinessBackupJson(user, activeBusinessId, 'Before account deletion');
      const url = URL.createObjectURL(new Blob([jsonString], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setMessage(`Backup downloaded: ${fileName}`);
    } catch (error) {
      setMessage(getFriendlyErrorMessage(error, 'Could not make the backup.'));
    } finally {
      setBusy(false);
    }
  };

  const request = async () => {
    if (!navigator.onLine) {
      setMessage('Connect to the internet to send the request.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await setDoc(doc(db, 'deletionRequests', user.uid), {
        uid: user.uid,
        email: (user.email || '').slice(0, 200),
        status: 'pending',
        requestedAt: serverTimestamp(),
      });
      setState('pending');
      setOpen(false);
      setConfirmText('');
    } catch (error) {
      setMessage(getFriendlyErrorMessage(error, 'Could not send the request. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3" data-testid="delete-account">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Delete my account</h3>
        <p className="mt-1 text-xs text-slate-600 leading-relaxed">
          This asks for your sign-in account and all the business records stored with it (accounts, customers, items,
          vouchers and their history) to be permanently deleted, within 30 days. Records cannot be brought back after
          that. Download a backup first if you may need them.
        </p>
      </div>

      {state === 'pending' ? (
        <p role="status" className="text-xs rounded-xl p-2.5 bg-amber-50 border border-amber-200 text-amber-900">
          Your deletion request has been received. Your account and records will be deleted within 30 days. To take the
          request back, contact support before then.
        </p>
      ) : !open ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || state === 'loading'}
            onClick={() => void backup()}
            className="min-h-[40px] px-4 border border-slate-300 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
          >
            Download backup first
          </button>
          <button
            type="button"
            disabled={state === 'loading'}
            onClick={() => {
              setOpen(true);
              setMessage('');
            }}
            className="min-h-[40px] px-4 border border-red-300 text-red-700 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
          >
            Delete my account…
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="block text-xs text-slate-700">
            Type DELETE to confirm.
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              aria-label="Type DELETE to confirm"
              className="mt-1 block w-full max-w-xs border border-slate-300 rounded-xl px-2 py-2 text-sm"
              autoCapitalize="characters"
              autoComplete="off"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || confirmText.trim().toUpperCase() !== 'DELETE'}
              onClick={() => void request()}
              className="min-h-[40px] px-4 bg-red-600 text-white text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Sending…' : 'Send deletion request'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setConfirmText('');
              }}
              className="min-h-[40px] px-3 border border-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {message && (
        <div role="status" className="text-xs rounded-xl p-2.5 bg-slate-50 border border-slate-200 text-slate-700">
          {message}
        </div>
      )}
    </div>
  );
};
