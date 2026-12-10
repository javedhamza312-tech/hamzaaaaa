import React, { useState } from 'react';
import { useBook } from '../context/BookContext';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportFullBusinessBackupJson } from '../services/migrationService';
import { resetBusinessEntries } from '../services/resetService';

/** Owner only: delete all transactions and start the books again. A backup is downloaded first. */
export const ResetEntriesPanel: React.FC = () => {
  const { user, activeBusinessId, business } = useBook();
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [clearOpening, setClearOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const isOwner =
    !!user && (activeBusinessId === user.uid || business?.ownerId === user.uid || business?.userId === user.uid);
  if (!user || !activeBusinessId || !isOwner) return null;

  const reset = async () => {
    if (!navigator.onLine) {
      setMessage('Connect to the internet before resetting.');
      return;
    }
    setBusy(true);
    setMessage('Saving a backup first…');
    try {
      const { jsonString, fileName } = await exportFullBusinessBackupJson(user, activeBusinessId, 'Before reset');
      const url = URL.createObjectURL(new Blob([jsonString], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      setMessage('Backup downloaded. Deleting entries… keep this page open.');
      const result = await resetBusinessEntries(user.uid, activeBusinessId, { clearOpeningBalances: clearOpening });
      setOpen(false);
      setConfirmText('');
      setMessage(`Reset complete: ${result.entriesDeleted} records deleted. Backup file: ${fileName}`);
    } catch (error) {
      const text = error instanceof Error && !('code' in error) ? error.message : '';
      setMessage(
        `${text || getFriendlyErrorMessage(error, 'Reset failed.')} If some entries were already deleted, run Reset again to finish.`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-red-200 rounded-2xl shadow-sm p-4 space-y-3">
      <div>
        <h3 className="text-sm font-bold text-red-700">Reset all entries</h3>
        <p className="text-xs text-slate-500">
          Permanently deletes all invoices, purchases, receipts, payments, expenses, journal and stock entries of this
          business. Accounts, customers, suppliers, products, quotations, orders and settings stay. Stock goes back to
          opening stock.
        </p>
        {business?.closedThroughDate && (
          <p className="mt-2 text-xs font-semibold text-red-700">
            The books are closed through {business.closedThroughDate}. Reset also deletes the entries of that closed
            period and opens the books again.
          </p>
        )}
      </div>

      {!open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setMessage('');
          }}
          className="min-h-[40px] px-4 border border-red-300 text-red-700 text-xs font-semibold rounded-xl cursor-pointer"
        >
          Reset entries…
        </button>
      ) : (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={clearOpening} onChange={(e) => setClearOpening(e.target.checked)} />
            Also set all opening balances to zero
          </label>
          <label className="block text-xs text-slate-700">
            Type RESET to confirm. A backup file is downloaded before anything is deleted.
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              className="mt-1 block w-full max-w-xs border border-slate-300 rounded-xl px-2 py-2 text-sm"
              autoCapitalize="characters"
              autoComplete="off"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || confirmText.trim().toUpperCase() !== 'RESET'}
              onClick={() => void reset()}
              className="min-h-[40px] px-4 bg-red-600 text-white text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Resetting…' : 'Delete all entries'}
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
