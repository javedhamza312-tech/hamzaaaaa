import type { Voucher, VoucherType } from '../types/accounting';
import { confirmDelete } from './confirmDelete';
import { isManufacturing } from './manufacturing';
import { cancelVoucherWithReversal } from '../services/firestoreService';

/**
 * "Edit" for an entry that is already posted: the old entry is cancelled and reversed (stock, ledger and
 * balances go back), then the same details open in the normal form so the corrected entry is saved fresh.
 * Nothing is rewritten in place, so the books keep a clear trail of what was changed.
 */
export function canCorrectVoucher(v: Voucher): boolean {
  if (v.status === 'cancelled' || v.status === 'draft' || v.isDraft) return false;
  if (isManufacturing(v)) return false;
  // Manual stock entries are corrected from the item's own page.
  if (v.voucherType === 'journal' && String(v.voucherNumber || '').startsWith('STK-')) return false;
  return true;
}

type OpenForm = (type: VoucherType | null, prefill?: { duplicateFrom?: Voucher; keepDate?: boolean }) => void;

/** Returns an error message, or '' when the old entry was cancelled and the form opened (or the user said no). */
export async function correctVoucher(businessId: string, v: Voucher, openForm: OpenForm): Promise<string> {
  const yes = await confirmDelete(
    `Edit #${v.voucherNumber}? The old entry will be cancelled and reversed, then a copy opens for you to correct and save.`
  );
  if (!yes) return '';
  try {
    await cancelVoucherWithReversal(businessId, v, 'Edited: replaced by a corrected entry');
  } catch (e) {
    return e instanceof Error && e.message ? e.message : 'Could not cancel the old entry, so nothing was changed.';
  }
  openForm(v.voucherType, { duplicateFrom: v, keepDate: true });
  return '';
}
