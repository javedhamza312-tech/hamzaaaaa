import type { Voucher, VoucherType } from '../types/accounting';
import { isManufacturing } from './manufacturing';

/**
 * "Edit" for an entry that is already posted: the entry opens in the normal form with all its details,
 * ready to change (party, accounts, items, amounts, date). When the user saves, the old entry is cancelled
 * and reversed and the corrected one is posted in its place, so the books keep a clear trail.
 * Closing the form without saving changes nothing.
 */
export function canCorrectVoucher(v: Voucher): boolean {
  if (v.status === 'cancelled' || v.status === 'draft' || v.isDraft) return false;
  if (isManufacturing(v)) return false;
  // Manual stock entries are corrected from the item's own page.
  if (v.voucherType === 'journal' && String(v.voucherNumber || '').startsWith('STK-')) return false;
  return true;
}

type OpenForm = (
  type: VoucherType | null,
  prefill?: { duplicateFrom?: Voucher; keepDate?: boolean; replaces?: Voucher }
) => void;

/** Opens the form on the entry. Kept async and string-returning so callers can show a message if one is ever needed. */
export async function correctVoucher(_businessId: string, v: Voucher, openForm: OpenForm): Promise<string> {
  openForm(v.voucherType, { duplicateFrom: v, keepDate: true, replaces: v });
  return '';
}

/** Written on the old entry when its edited copy is saved. The old record stays in the books (and its reversal), but screens do not list it again. */
export const EDIT_REASON = 'Edited: replaced by a corrected entry';
export const isEditedOut = (v: Voucher): boolean => v.status === 'cancelled' && v.cancelledReason === EDIT_REASON;
