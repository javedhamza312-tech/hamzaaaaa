import React, { useState } from 'react';
import { clearIndexedDbPersistence, terminate } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useBook } from '../context/BookContext';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportFullBusinessBackupJson } from '../services/migrationService';
import { deleteMyAccount, signedInRecently } from '../services/accountDeletion';

/**
 * Anyone can delete their sign-in account and its data, at once, from inside the app (Apple and Google
 * require this). A backup can be downloaded first; after deleting there is no way back.
 */
export const DeleteAccountPanel: React.FC = () => {
  const { user, activeBusinessId, logout } = useBook();
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [signInAgain, setSignInAgain] = useState(false);
  const [message, setMessage] = useState('');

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

  const remove = async () => {
    if (!navigator.onLine) {
      setMessage('Connect to the internet to delete your account.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      if (!(await signedInRecently(user))) {
        setSignInAgain(true);
        return;
      }
      setDeleting(true);
      await deleteMyAccount(db, user);
      // Nothing of the account stays in this browser either.
      await terminate(db)
        .then(() => clearIndexedDbPersistence(db))
        .catch(() => undefined);
      window.location.replace('/');
    } catch (error) {
      setDeleting(false);
      setMessage(getFriendlyErrorMessage(error, 'Could not delete the account. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3" data-testid="delete-account">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Delete my account</h3>
        <p className="mt-1 text-xs text-slate-600 leading-relaxed">
          This permanently deletes your sign-in account and all the business records stored with it (accounts,
          customers, items, vouchers and their history), immediately. It cannot be undone. Download a backup first if
          you may need them.
        </p>
      </div>

      {signInAgain ? (
        <div className="space-y-2">
          <p role="status" className="text-xs rounded-xl p-2.5 bg-amber-50 border border-amber-200 text-amber-900">
            For your safety, sign out, sign in again, and then delete your account.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-[40px] px-4 border border-slate-300 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
          >
            Sign out
          </button>
        </div>
      ) : !open ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void backup()}
            className="min-h-[40px] px-4 border border-slate-300 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
          >
            Download backup first
          </button>
          <button
            type="button"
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
              onClick={() => void remove()}
              className="min-h-[40px] px-4 bg-red-600 text-white text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
            >
              {deleting ? 'Deleting your account…' : 'Delete permanently'}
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
