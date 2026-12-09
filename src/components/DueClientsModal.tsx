import React, { useEffect } from 'react';
import { useBackToClose } from '../lib/useBackToClose';
import { X } from 'lucide-react';
import { formatCurrency } from '../lib/accountingEngine';
import type { DueClient } from '../lib/dueClients';

interface Props {
  kind: 'overdue' | 'unpaid';
  rows: DueClient[];
  currency: string;
  isUrdu?: boolean;
  formatDate: (iso: string) => string;
  /** Open the customer's statement. */
  onOpenClient: (accountId: string) => void;
  /** Show the same invoices in Transactions. */
  onViewInvoices: () => void;
  /** Mark all of this customer's listed invoices as paid (status only). Omitted when the person may not. */
  onMarkPaid?: (row: DueClient) => void;
  onClose: () => void;
}

/** The customers behind the Dashboard's Overdue / Unpaid numbers. Tapping one opens that customer's statement. */
export const DueClientsModal: React.FC<Props> = ({ kind, rows, currency, isUrdu, formatDate, onOpenClient, onViewInvoices, onMarkPaid, onClose }) => {
  useBackToClose(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const overdue = kind === 'overdue';
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const title = overdue ? (isUrdu ? 'تاخیر والے گاہک' : 'Overdue customers') : isUrdu ? 'بقایا والے گاہک' : 'Unpaid customers';
  const tone = overdue ? 'text-red-600' : 'text-amber-600';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white rounded-t-xl sm:rounded-xl shadow-xl flex flex-col max-h-[85dvh]"
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200">
          <h2 className="flex-1 min-w-0 text-base font-bold text-slate-900 truncate">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-100 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-4 py-2 text-sm text-slate-600 border-b border-slate-100">
          {rows.length} {isUrdu ? 'گاہک' : rows.length === 1 ? 'customer' : 'customers'} ·{' '}
          <span className={`font-bold font-mono-num ${tone}`}>{formatCurrency(total, currency)}</span>
        </div>
        <ul className="flex-1 overflow-y-auto divide-y divide-slate-100" data-testid="due-clients">
          {rows.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-slate-500">
              {overdue ? (isUrdu ? 'کوئی انوائس تاخیر سے نہیں۔' : 'No overdue invoices.') : isUrdu ? 'کوئی بقایا انوائس نہیں۔' : 'No unpaid invoices.'}
            </li>
          )}
          {rows.map((r) => (
            <li key={r.accountId || r.name} className="flex items-center">
              <button
                type="button"
                disabled={!r.accountId}
                onClick={() => onOpenClient(r.accountId)}
                className="flex-1 min-w-0 text-start px-4 py-3 flex items-center gap-3 hover:bg-slate-50 disabled:hover:bg-white cursor-pointer disabled:cursor-default"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-900 truncate">{r.name}</span>
                  <span className="block text-xs text-slate-500 truncate">
                    {r.count} {isUrdu ? 'انوائس' : r.count === 1 ? 'invoice' : 'invoices'}
                    {r.oldestDue ? ` · ${isUrdu ? 'پرانی تاریخ' : 'oldest due'} ${formatDate(r.oldestDue)}` : ''}
                  </span>
                </span>
                <span className={`shrink-0 text-sm font-bold font-mono-num ${tone}`}>{formatCurrency(r.amount, currency)}</span>
              </button>
              {onMarkPaid && (
                <button
                  type="button"
                  data-testid="due-mark-paid"
                  onClick={() => onMarkPaid(r)}
                  className="shrink-0 me-3 px-3 min-h-[36px] rounded-md bg-[#087C46] text-white text-xs font-semibold cursor-pointer"
                >
                  {isUrdu ? 'ادا شدہ' : 'Paid'}
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="p-3 border-t border-slate-200">
          <button type="button" onClick={onViewInvoices} className="w-full min-h-[44px] rounded-md border border-slate-300 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
            {isUrdu ? 'تمام انوائس دیکھیں' : 'View these invoices'}
          </button>
        </div>
      </div>
    </div>
  );
};
