import React, { useState } from 'react';
import { DateField } from './DateField';
import { addDaysToIsoDate } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { setVoucherDueDate, setVoucherPaidMark } from '../services/firestoreService';
import { todayISO, type Voucher } from '../types/accounting';

/** Invoices and bills that still have something to pay, whose due date the person may change. */
export const canChangeDueDate = (v: Voucher, can: (permission: 'recordPayments' | 'approveInvoices' | 'deleteInvoices') => boolean): boolean =>
  (v.voucherType === 'sales' || v.voucherType === 'purchase') &&
  v.remainingAmount > 0.001 &&
  v.status !== 'draft' &&
  v.status !== 'cancelled' &&
  v.status !== 'paid' &&
  !v.isDraft &&
  (can('recordPayments') || can('approveInvoices') || can('deleteInvoices'));

/** Marked as paid by the person (status only): the amounts were not changed, so some money may still be shown as left. */
export const isMarkedPaid = (v: Voucher): boolean => v.status === 'paid' && v.remainingAmount > 0.001;

/** Asks, then marks the invoice paid (or unpaid again) as a status only. Nothing in any account changes. Returns true when done. */
export async function confirmPaidMark(uid: string, v: Voucher, paid: boolean): Promise<boolean> {
  const ok = window.confirm(
    paid
      ? 'Mark this as Paid? Only its status changes. No payment is recorded and no account or amount changes.'
      : 'Take away the Paid mark? Only its status changes; no account or amount changes.'
  );
  if (!ok) return false;
  try {
    await setVoucherPaidMark(uid, v, paid);
    return true;
  } catch (e) {
    window.alert(getFriendlyErrorMessage(e));
    return false;
  }
}

export const isPastDue = (v: Voucher): boolean => Boolean(v.dueDate) && (v.dueDate as string) < todayISO();

/**
 * Lets the person choose an invoice's due date, or mark it overdue at once. A due date that has passed makes the invoice
 * overdue everywhere (Dashboard, Transactions, statements, ageing). Only the date changes: no ledger entry is made.
 */
export const DueDatePanel: React.FC<{ voucher: Voucher; uid: string; onCancel: () => void; onSaved: () => void }> = ({ voucher, uid, onCancel, onSaved }) => {
  const [value, setValue] = useState(voucher.dueDate || todayISO());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (date: string) => {
    setBusy(true);
    setError('');
    try {
      await setVoucherDueDate(uid, voucher.id, date);
      onSaved();
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Could not change the due date.'));
      setBusy(false);
    }
  };
  return (
    <div className="bg-amber-50 border-t border-amber-200 px-4 py-3 space-y-2 shrink-0 print:hidden" data-testid="due-panel">
      <div className="text-sm font-semibold text-slate-900">Due date of this {voucher.voucherType === 'sales' ? 'invoice' : 'bill'}</div>
      <div className="flex flex-wrap items-center gap-2">
        <DateField value={value} onChange={(iso) => { setValue(iso); setError(''); }} aria-label="Due date" className="border border-slate-300 rounded bg-white px-2 py-1.5 font-semibold" />
        <button type="button" disabled={busy || !value} onClick={() => void save(value)} className="px-3 py-1.5 bg-[#087C46] text-white rounded text-xs font-semibold cursor-pointer disabled:opacity-50">Save due date</button>
        {!isPastDue(voucher) && (
          <button type="button" disabled={busy} onClick={() => void save(addDaysToIsoDate(todayISO(), -1))} className="px-3 py-1.5 bg-red-600 text-white rounded text-xs font-semibold cursor-pointer disabled:opacity-50">Mark overdue now</button>
        )}
        <button type="button" onClick={onCancel} className="px-3 py-1.5 border border-slate-300 bg-white rounded text-xs font-semibold cursor-pointer">Cancel</button>
      </div>
      <p className="text-xs text-slate-600">A due date that has passed makes it overdue everywhere (Dashboard, statements, reports). Only the date changes; no ledger entry is made.</p>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
};
