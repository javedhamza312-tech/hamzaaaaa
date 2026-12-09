import type { Voucher } from '../types/accounting';

/**
 * "Edit" on a manual stock entry in Transactions: the entry is corrected from the item's page, so the voucher is
 * handed over here and the Inventory screen picks it up when it opens.
 */
let pending: Voucher | null = null;

export const isStockEntryVoucher = (v: Voucher): boolean =>
  v.voucherType === 'journal' && String(v.voucherNumber || '').startsWith('STK-') && v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft;

export const requestStockEntryEdit = (v: Voucher): void => {
  pending = v;
};

export const takeStockEntryEdit = (): Voucher | null => {
  const v = pending;
  pending = null;
  return v;
};
