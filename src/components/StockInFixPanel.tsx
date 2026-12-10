import React, { useMemo, useState } from 'react';
import { useBook } from '../context/BookContext';
import { formatCurrency } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { buildStockInFixLines, findStockInCountedAsProfit, STOCK_IN_FIX_PREFIX } from '../lib/stockInFix';
import { postVoucher } from '../services/firestoreService';
import { todayISO } from '../types/accounting';

/**
 * Shown only when old "Stock In" entries were counted as profit. Nothing changes until the owner taps
 * the button and agrees: then one journal moves that amount from profit to the owner's capital.
 */
export const StockInFixPanel: React.FC = () => {
  const { activeBusinessId, business, accounts, journalEntries, stockMovements, can } = useBook();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const finding = useMemo(() => findStockInCountedAsProfit(accounts, journalEntries, stockMovements), [accounts, journalEntries, stockMovements]);

  if (!activeBusinessId || !business || !can('postJournals')) return null;
  if (finding.remaining <= 0.009 && !message) return null;
  const currency = business.currency || 'PKR';

  const fix = async () => {
    const ok = window.confirm(
      `Move ${formatCurrency(finding.remaining, currency)} from profit to owner capital?\n\nThis posts one journal dated today. Nothing is deleted, and your invoices and stock are not touched.`
    );
    if (!ok) return;
    setBusy(true);
    setMessage('');
    try {
      const today = todayISO();
      await postVoucher(activeBusinessId, {
        voucherType: 'journal',
        voucherNumber: `${STOCK_IN_FIX_PREFIX}-${today.replace(/-/g, '')}-${Date.now().toString(36).toUpperCase().slice(-4)}`,
        date: today,
        manualLines: buildStockInFixLines(accounts, finding.remaining),
        subtotal: 0,
        discountAmount: 0,
        taxAmount: 0,
        otherCharges: 0,
        grandTotal: finding.remaining,
        paidAmount: 0,
        narration: 'Stock added with Stock In moved from profit to owner capital',
        accounts,
        products: [],
        business,
        allowClosedPeriod: true,
      });
      setMessage('Done. The profit no longer includes stock you added with Stock In.');
    } catch (error) {
      setMessage(getFriendlyErrorMessage(error, 'Could not post the correction.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-amber-300 rounded-2xl shadow-sm p-4 space-y-2" data-testid="stockin-fix">
      <h3 className="text-sm font-bold text-amber-800">Stock In counted as profit</h3>
      {finding.remaining > 0.009 && (
        <p className="text-xs text-slate-700">
          {finding.entries.length} older Stock In {finding.entries.length === 1 ? 'entry' : 'entries'} worth{' '}
          <b>{formatCurrency(finding.remaining, currency)}</b> were counted as profit. Stock you add is not profit, it is
          your own capital. Tap below to move it. Nothing is deleted.
        </p>
      )}
      {finding.remaining > 0.009 && (
        <button
          type="button"
          onClick={() => void fix()}
          disabled={busy}
          className="min-h-[40px] px-4 rounded-xl bg-amber-600 text-white text-sm font-semibold disabled:opacity-60 cursor-pointer"
        >
          {busy ? 'Posting…' : 'Move to owner capital'}
        </button>
      )}
      {message && (
        <p className="text-xs text-slate-700" role="status">
          {message}
        </p>
      )}
    </div>
  );
};
