import { round2, type PaymentRecord, type Voucher } from '../types/accounting';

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
  directPayments: Pick<PaymentRecord, 'amount' | 'recordType'>[]
): number {
  const refundType = invoice.voucherType === 'sales' ? 'payment' : 'receipt';
  if (removed.voucherType === refundType) {
    return round2(Math.min(invoice.grandTotal, invoice.paidAmount + removed.grandTotal));
  }

  let others = directPayments
    .filter((p) => p.recordType !== 'refund')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  for (const v of linkedVouchers) {
    if (v.id === removed.id || v.status === 'cancelled' || v.status === 'draft') continue;
    others += v.voucherType === refundType ? -v.grandTotal : v.grandTotal;
  }

  return round2(
    Math.max(0, invoice.paidAmount - removed.grandTotal, Math.min(invoice.paidAmount, others))
  );
}
