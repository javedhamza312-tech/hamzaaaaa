import React, { useMemo, useState } from 'react';
import { isActiveAccount } from '../lib/chartOfAccounts';
import {
  Banknote,
  CheckCircle2,
  CreditCard,
  FileDown,
  Landmark,
  RotateCcw,
  Wallet,
  X,
} from 'lucide-react';
import { computeAvailablePartyCredit, formatCurrency, formatNumber } from '../lib/accountingEngine';
import { useBook, useFormatDate } from '../context/BookContext';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportPaymentReceiptPDF } from '../lib/exportUtils';
import { applyPartyCreditToInvoice, recordInvoicePayment, refundPaymentRecord } from '../services/firestoreService';
import {
  Account,
  BusinessProfile,
  PAYMENT_METHODS,
  PaymentMethod,
  PaymentRecord,
  Voucher,
  round2,
  todayISO,
} from '../types/accounting';
import { NumericInput } from './NumericInput';

interface PartialPaymentModalProps {
  uid: string;
  invoice: Voucher;
  business: BusinessProfile | null;
  accounts: Account[];
  payments: PaymentRecord[];
  onClose: () => void;
}

export const PartialPaymentModal: React.FC<PartialPaymentModalProps> = ({
  uid,
  invoice,
  business,
  accounts,
  payments,
  onClose,
}) => {
  const formatDate = useFormatDate();
  const currency = business?.currency || 'PKR';
  const isSalesSide = invoice.voucherType === 'sales';

  const cashBankAccounts = useMemo(
    () => accounts.filter((a) => isActiveAccount(a) && (a.category === 'Cash-in-hand' || a.category === 'Bank Accounts')),
    [accounts]
  );

  const [amountInput, setAmountInput] = useState<string>(
    invoice.remainingAmount > 0 ? String(round2(invoice.remainingAmount)) : ''
  );
  const [date, setDate] = useState<string>(todayISO());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [paymentAccountId, setPaymentAccountId] = useState<string>(
    () => accounts.find((a) => a.systemCode === 'CASH_MAIN')?.id || cashBankAccounts[0]?.id || ''
  );
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [allowAdvance, setAllowAdvance] = useState(false);

  const [saving, setSaving] = useState(false);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [refundReason, setRefundReason] = useState('Customer / Billing refund');
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const invoicePayments = useMemo(
    () =>
      payments.filter(
        (p) => p.voucherId === invoice.id || p.linkedVoucherId === invoice.id
      ),
    [payments, invoice.id]
  );

  const handleSelectMethod = (method: PaymentMethod) => {
    setPaymentMethod(method);
    if (method === 'Cash') {
      const cashAcc =
        cashBankAccounts.find((a) => a.systemCode === 'CASH_MAIN') ||
        cashBankAccounts.find((a) => a.category === 'Cash-in-hand');
      if (cashAcc) setPaymentAccountId(cashAcc.id);
    } else if (method !== 'Other') {
      const bankAcc = cashBankAccounts.find((a) => a.category === 'Bank Accounts');
      if (bankAcc) setPaymentAccountId(bankAcc.id);
    }
  };

  const { vouchers, journalEntries, offerMessage } = useBook();
  const [applyingCredit, setApplyingCredit] = useState(false);
  const partyAccount = useMemo(
    () => accounts.find((a) => a.id === invoice.partyAccountId) || null,
    [accounts, invoice.partyAccountId]
  );
  const availableCredit = useMemo(
    () =>
      partyAccount && (invoice.voucherType === 'sales' || invoice.voucherType === 'purchase')
        ? computeAvailablePartyCredit({
            party: partyAccount,
            side: isSalesSide ? 'customer' : 'supplier',
            vouchers,
            journalEntries,
          })
        : 0,
    [partyAccount, invoice.voucherType, isSalesSide, vouchers, journalEntries]
  );

  const handleApplyCredit = async () => {
    if (!uid) return;
    setError(null);
    setSuccessMsg(null);
    const amt = round2(Math.min(availableCredit, invoice.remainingAmount));
    setApplyingCredit(true);
    try {
      await applyPartyCreditToInvoice(uid, { invoice, amount: amt, date, accounts, vouchers, journalEntries });
      setSuccessMsg(`Applied ${formatCurrency(amt, currency)} of existing advance/credit.`);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to apply advance.'));
    } finally {
      setApplyingCredit(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !business) return;
    setError(null);
    setSuccessMsg(null);

    const amt = round2(Number(amountInput) || 0);
    if (amt <= 0) {
      setError('Enter a payment amount greater than zero.');
      return;
    }
    const paymentAcc = cashBankAccounts.find((a) => a.id === paymentAccountId) || cashBankAccounts[0];
    if (!paymentAcc) {
      setError('No Cash or Bank account available.');
      return;
    }

    setSaving(true);
    try {
      const rec = await recordInvoicePayment(uid, {
        invoice,
        amount: amt,
        date,
        paymentMethod,
        paymentAccount: paymentAcc,
        reference,
        notes,
        allowAdvance,
        accounts,
        business,
      });
      setSuccessMsg(
        `Recorded ${formatCurrency(rec.amount, currency)} via ${rec.paymentMethod}.`
      );
      offerMessage({
        voucher: {
          ...invoice,
          voucherType: isSalesSide ? 'receipt' : 'payment',
          voucherNumber: rec.voucherNumber,
          date: rec.date,
          dueDate: '',
          grandTotal: rec.amount,
          paidAmount: rec.amount,
          remainingAmount: 0,
          narration: notes,
          items: [],
          status: 'paid',
          isDraft: false,
        },
      });
      const nextRem = round2(Math.max(0, invoice.remainingAmount - amt));
      setAmountInput(String(nextRem));
      setReference('');
      setNotes('');
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to record payment.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmRefund = async (p: PaymentRecord) => {
    if (!uid || !business) return;
    setError(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      await refundPaymentRecord(uid, {
        payment: p,
        invoice,
        accounts,
        business,
        reason: refundReason,
      });
      setRefundingId(null);
      setSuccessMsg(`Refunded ${formatCurrency(p.amount, currency)} and restored invoice balance.`);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'Failed to refund payment.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-md w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Wallet className="w-4 h-4" />
              {isSalesSide ? 'Receive Invoice Payment' : 'Pay Supplier Bill'} — #{invoice.voucherNumber}
            </h3>
            <p className="text-[11px] text-emerald-100">
              {invoice.partyName || 'Cash'} · Date: {formatDate(invoice.date)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 hover:bg-white/15 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded p-2.5">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="bg-emerald-50 border border-emerald-200 text-[#087C46] text-xs rounded p-2.5 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Invoice Balance Summary */}
          <div className="grid grid-cols-3 gap-2 bg-[#F5F8F6] border border-slate-200 rounded p-3 text-center">
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-500">Invoice Total</div>
              <div className="text-sm font-bold font-mono-num text-slate-900">
                {formatCurrency(invoice.grandTotal, currency)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-500">Paid So Far</div>
              <div className="text-sm font-bold font-mono-num text-[#087C46]">
                {formatCurrency(invoice.paidAmount, currency)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-500">Balance Due</div>
              <div
                className={`text-sm font-bold font-mono-num ${
                  invoice.remainingAmount > 0 ? 'text-red-600' : 'text-[#087C46]'
                }`}
              >
                {formatCurrency(invoice.remainingAmount, currency)}
              </div>
            </div>
          </div>

          {/* Apply an existing advance / credit (no cash moves) */}
          {availableCredit > 0.004 && invoice.remainingAmount > 0.004 && (
            <div className="border border-blue-200 bg-blue-50 rounded p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-blue-900">
                {invoice.partyName} has{' '}
                <span className="font-bold font-mono-num">{formatCurrency(availableCredit, currency)}</span>{' '}
                {isSalesSide ? 'customer credit / advance' : 'supplier advance'} available.
              </span>
              <button
                type="button"
                disabled={applyingCredit}
                onClick={() => void handleApplyCredit()}
                className="px-3 py-1.5 bg-blue-700 text-white rounded font-semibold disabled:opacity-60 cursor-pointer"
              >
                {applyingCredit
                  ? 'Applying…'
                  : `Apply ${formatCurrency(Math.min(availableCredit, invoice.remainingAmount), currency)}`}
              </button>
            </div>
          )}

          {/* New Payment Form */}
          <form onSubmit={handleRecordPayment} className="space-y-3 border border-slate-200 rounded p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#087C46]">Record Payment Allocation</span>
              {invoice.remainingAmount > 0 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setAmountInput(String(round2(invoice.remainingAmount * 0.25)))}
                    className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 rounded hover:bg-slate-200 cursor-pointer"
                  >
                    25%
                  </button>
                  <button
                    type="button"
                    onClick={() => setAmountInput(String(round2(invoice.remainingAmount * 0.5)))}
                    className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 rounded hover:bg-slate-200 cursor-pointer"
                  >
                    50%
                  </button>
                  <button
                    type="button"
                    onClick={() => setAmountInput(String(round2(invoice.remainingAmount)))}
                    className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-50 text-[#087C46] border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer"
                  >
                    Full Due
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Payment Amount ({currency}) *
                </label>
                <NumericInput
                  min={0}
                  value={amountInput}
                  onValueChange={(raw) => setAmountInput(raw)}
                  placeholder="0.00"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Payment Date
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Payment Method
              </label>
              <div className="flex flex-wrap gap-1.5">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleSelectMethod(m)}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold border flex items-center gap-1 cursor-pointer ${
                      paymentMethod === m
                        ? 'bg-[#087C46] text-white border-[#087C46]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {m === 'Cash' ? (
                      <Banknote className="w-3 h-3" />
                    ) : m === 'Card' ? (
                      <CreditCard className="w-3 h-3" />
                    ) : (
                      <Landmark className="w-3 h-3" />
                    )}
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {isSalesSide ? 'Deposit To Account' : 'Pay From Account'}
                </label>
                <select
                  value={paymentAccountId}
                  onChange={(e) => setPaymentAccountId(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white"
                >
                  {cashBankAccounts.map((cb) => (
                    <option key={cb.id} value={cb.id}>
                      {cb.name} ({cb.category})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Reference # (Cheque / TXN / Auth)
                </label>
                <input
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="Optional reference number"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Payment notes / memo"
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowAdvance}
                  onChange={(e) => setAllowAdvance(e.target.checked)}
                  className="accent-[#087C46]"
                />
                Allow Advance / Overpayment Credit
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 bg-[#087C46] hover:bg-[#066237] text-white rounded text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Posting Payment...' : 'Record & Post Payment'}
              </button>
            </div>
          </form>

          {/* Payment History with Receipt PDF & Refund */}
          <div>
            <div className="text-xs font-bold text-slate-700 mb-1.5">
              Payment History ({invoicePayments.length})
            </div>
            {invoicePayments.length === 0 ? (
              <div className="text-xs text-slate-500 border border-slate-200 rounded p-3 text-center">
                No payments recorded for this invoice yet.
              </div>
            ) : (
              <div className="border border-slate-200 rounded divide-y divide-slate-100">
                {invoicePayments.map((p) => (
                  <div key={p.id} className="p-2.5 text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <span>{p.paymentMethod}</span>
                          {p.recordType === 'refund' && (
                            <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold">
                              REFUND
                            </span>
                          )}
                          {p.recordType === 'advance_applied' && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-bold">
                              ADVANCE APPLIED
                            </span>
                          )}
                          {p.recordType === 'advance' && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-bold">
                              ADVANCE
                            </span>
                          )}
                          {p.isReversed && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[10px] font-bold">
                              REVERSED
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatDate(p.date)} · {p.paymentAccountName || 'Cash-in-Hand'}
                          {p.reference ? ` · Ref: ${p.reference}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-mono-num font-bold ${
                            p.recordType === 'refund' ? 'text-red-600' : 'text-[#087C46]'
                          }`}
                        >
                          {p.recordType === 'refund' ? '-' : ''}
                          {currency} {formatNumber(p.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => exportPaymentReceiptPDF(p, invoice, business)}
                          title="Download Payment Receipt PDF"
                          className="p-1.5 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                        </button>
                        {!p.isReversed && p.recordType !== 'refund' && p.recordType !== 'advance_applied' && (
                          <button
                            type="button"
                            onClick={() => setRefundingId(refundingId === p.id ? null : p.id)}
                            title="Refund / Reverse Payment"
                            className="p-1.5 border border-red-200 rounded text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {refundingId === p.id && (
                      <div className="bg-red-50 border border-red-200 rounded p-2 flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={refundReason}
                          onChange={(e) => setRefundReason(e.target.value)}
                          placeholder="Reason for refund / reversal"
                          className="flex-1 min-w-[160px] border border-red-300 rounded px-2 py-1 text-xs bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setRefundingId(null)}
                          className="px-2 py-1 text-xs bg-white border border-slate-300 rounded cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleConfirmRefund(p)}
                          className="px-2.5 py-1 text-xs font-bold bg-red-600 text-white rounded cursor-pointer"
                        >
                          Confirm Refund
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="bg-slate-50 border-t border-slate-200 px-4 py-2.5 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 border border-slate-300 bg-white text-slate-700 rounded text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
