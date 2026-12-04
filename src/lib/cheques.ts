import type { Voucher } from '../types/accounting';

/**
 * A receipt or payment only moves the cheque's money, so a bounce can reverse the whole voucher.
 * An invoice paid by cheque also holds goods and tax, which must stay.
 */
export function isReversibleCheque(voucher: Voucher | undefined): boolean {
  if (!voucher || voucher.status === 'cancelled' || voucher.status === 'draft' || voucher.isDraft) return false;
  return voucher.voucherType === 'receipt' || voucher.voucherType === 'payment';
}
