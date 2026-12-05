import React, { useMemo, useState } from 'react';
import { useBook } from '../context/BookContext';
import { computeCashClosing, formatCurrency } from '../lib/accountingEngine';
import { isActiveAccount } from '../lib/chartOfAccounts';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { postCashClosing } from '../services/firestoreService';
import { todayISO } from '../types/accounting';
import { NumericInput } from './NumericInput';

/** Day-end cash closing: expected (from the ledger) vs counted; difference posted as a journal. */
export const CashClosingPanel: React.FC = () => {
  const { activeBusinessId, business, accounts, journalEntries, vouchers, can } = useBook();
  const currency = business?.currency || 'PKR';
  const cashAccounts = useMemo(
    () => accounts.filter((a) => isActiveAccount(a) && (a.category === 'Cash-in-hand' || a.category === 'Bank Accounts')),
    [accounts]
  );
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(todayISO());
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const account =
    cashAccounts.find((a) => a.id === accountId) ||
    cashAccounts.find((a) => a.systemCode === 'CASH_MAIN') ||
    cashAccounts[0] ||
    null;
  const summary = useMemo(
    () => (account ? computeCashClosing({ account, journalEntries, date }) : null),
    [account, journalEntries, date]
  );
  const countedNum = counted.trim() === '' ? null : Number(counted);
  const difference = summary && countedNum !== null ? Math.round((countedNum - summary.expectedClosing) * 100) / 100 : null;
  const closingNumber = account ? `CLS-${date.replace(/-/g, '')}-${account.id.slice(-6).toUpperCase()}` : '';
  const alreadyClosed = vouchers.some((v) => v.voucherNumber === closingNumber && v.status !== 'cancelled');
  const canPost = can('postJournals');

  const handlePost = async () => {
    if (!account || !business || countedNum === null || !summary) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await postCashClosing(activeBusinessId, {
        cashAccount: account,
        date,
        counted: countedNum,
        accounts,
        journalEntries,
        business,
        notes: notes.trim(),
      });
      setMessage({
        kind: 'ok',
        text: res.voucher
          ? `Closing posted (${res.voucher.voucherNumber}): ${res.difference > 0 ? 'cash over' : 'cash short'} ${formatCurrency(Math.abs(res.difference), currency)}.`
          : 'Counted cash matches the books — nothing to post.',
      });
    } catch (err) {
      setMessage({ kind: 'err', text: getFriendlyErrorMessage(err, 'Failed to post cash closing.') });
    } finally {
      setSaving(false);
    }
  };

  if (cashAccounts.length === 0) {
    return <div className="bg-white border border-slate-200 rounded-md p-4 text-sm text-slate-600">No cash or bank accounts yet.</div>;
  }

  const row = (label: string, value: number, strong = false) => (
    <div className={`flex justify-between py-1.5 ${strong ? 'font-bold text-slate-900 border-t border-slate-200 mt-1 pt-2' : 'text-slate-700'}`}>
      <span>{label}</span>
      <span className="font-mono-num">{formatCurrency(value, currency)}</span>
    </div>
  );

  return (
    <div className="bg-white border border-slate-200 rounded-md p-4 space-y-4 text-sm max-w-2xl">
      <div>
        <h3 className="font-bold text-slate-900">Day-End Cash Closing</h3>
        <p className="text-xs text-slate-500">
          Count the cash, compare with the books, and post any over/short so the ledger matches the drawer.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="entry-field">
          <span className="block text-xs font-semibold text-slate-600 mb-1">Cash / Bank account</span>
          <select
            value={account?.id || ''}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full border border-slate-300 rounded px-2.5 py-2 bg-white min-h-[40px]"
          >
            {cashAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="entry-field">
          <span className="block text-xs font-semibold text-slate-600 mb-1">Date</span>
          <input
            type="date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="w-full border border-slate-300 rounded px-2.5 py-2 min-h-[40px]"
          />
        </label>
      </div>

      {summary && (
        <div className="bg-slate-50 border border-slate-200 rounded p-3 text-xs">
          {row('Opening balance', summary.opening)}
          {row(`Received today (${summary.entryCount} entries)`, summary.receipts)}
          {row('Paid out today', summary.payments)}
          {row('Expected closing balance', summary.expectedClosing, true)}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
        <label className="entry-field">
          <span className="block text-xs font-semibold text-slate-600 mb-1">Counted amount ({currency})</span>
          <NumericInput
            value={counted}
            onValueChange={(raw) => setCounted(raw)}
            preserveZero
            placeholder="Enter counted cash"
            className="w-full border border-slate-300 rounded px-2.5 py-2 font-mono-num min-h-[40px]"
          />
        </label>
        {difference !== null && (
          <div
            className={`rounded px-3 py-2 text-xs font-semibold ${
              difference === 0 ? 'bg-emerald-50 text-emerald-800' : difference > 0 ? 'bg-blue-50 text-blue-800' : 'bg-red-50 text-red-700'
            }`}
          >
            {difference === 0
              ? 'Balanced — counted cash matches the books.'
              : difference > 0
                ? `Cash over by ${formatCurrency(difference, currency)} (posted to Other Income)`
                : `Cash short by ${formatCurrency(Math.abs(difference), currency)} (posted to Other Expenses)`}
          </div>
        )}
      </div>

      <input
        type="text"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Notes (optional), e.g. reason for difference"
        className="w-full border border-slate-300 rounded px-2.5 py-2 text-xs"
      />

      {message && (
        <div className={`text-xs rounded p-2.5 ${message.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          {message.text}
        </div>
      )}

      {alreadyClosed ? (
        <p className="text-xs font-semibold text-slate-600">This account is already closed for {date} ({closingNumber}).</p>
      ) : (
        <button
          type="button"
          disabled={!canPost || saving || countedNum === null}
          onClick={() => void handlePost()}
          className="w-full sm:w-auto px-4 py-2 bg-[#087C46] hover:bg-[#066237] text-white font-semibold rounded disabled:opacity-50 cursor-pointer min-h-[40px]"
          title={canPost ? '' : 'Requires the "Post Journals" permission'}
        >
          {saving ? 'Posting…' : difference === 0 ? 'Confirm Closing' : 'Post Cash Closing'}
        </button>
      )}
    </div>
  );
};
