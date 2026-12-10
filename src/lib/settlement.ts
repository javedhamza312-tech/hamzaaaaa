import { round2, type PaymentRecord, type Voucher } from '../types/accounting';
import { isEditedOut } from './correctVoucher';

/** Marks the record that shows, on an edited invoice, the money received against the entry it replaced. */
export const CARRIED_PAYMENTS = 'Earlier payments';

/**
 * What an invoice/bill has still received once one linked receipt, payment, note or refund is
 * cancelled. A receipt or note can be larger than what it settled (advance, or a note on an already
 * paid invoice), so the money that came from elsewhere must stay counted.
 */
export function paidAfterRemoving(
  invoice: Voucher,
  removed: Voucher,
  linkedVouchers: Voucher[],
  /** Payment records booked on the invoice itself: paid while saving it, or advance applied. */
  directPayments: Pick<PaymentRecord, 'amount' | 'recordType' | 'paymentAccountName'>[]
): number {
  const refundType = invoice.voucherType === 'sales' ? 'payment' : 'receipt';
  if (removed.voucherType === refundType) {
    return round2(Math.min(invoice.grandTotal, invoice.paidAmount + removed.grandTotal));
  }

  let others = directPayments
    // Carried-over money comes from receipts that are themselves entries; counting its record too would count it twice.
    .filter((p) => p.recordType !== 'refund' && p.paymentAccountName !== CARRIED_PAYMENTS)
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  for (const v of linkedVouchers) {
    if (v.id === removed.id || v.status === 'cancelled' || v.status === 'draft') continue;
    others += v.voucherType === refundType ? -v.grandTotal : v.grandTotal;
  }

  return round2(
    Math.max(0, invoice.paidAmount - removed.grandTotal, Math.min(invoice.paidAmount, others))
  );
}

/**
 * The money taken on the entry itself, from its own cash and bank lines. `paidAmount` also counts receipts, notes and
 * advances booked later; those are separate entries and must not be posted a second time when the invoice is edited.
 */
export function paidOnEntry(v: Voucher): number {
  const lines = v.journalLines || [];
  if (lines.length === 0) return round2(v.paidAmount || 0);
  const money = lines
    .filter((l) => l.accountCategory === 'Cash-in-hand' || l.accountCategory === 'Bank Accounts')
    .reduce((sum, l) => sum + Math.abs((Number(l.debit) || 0) - (Number(l.credit) || 0)), 0);
  return round2(Math.min(v.paidAmount || 0, money));
}

/** The entry that stands in the books for this one now: itself, or the corrected copy that replaced it. */
export function liveSuccessor(v: Voucher, vouchers: Voucher[]): Voucher | null {
  if (!isEditedOut(v)) return v.status === 'cancelled' ? null : v;
  const number = (x: Voucher) => (x.voucherNumber || '').trim().toLowerCase();
  return (
    vouchers.find((x) => x.id !== v.id && x.voucherType === v.voucherType && number(x) === number(v) && x.status !== 'cancelled' && x.status !== 'draft' && !x.isDraft) || null
  );
}
