/**
 * Moving average item cost. Purchases (and returns to suppliers) change `product.purchaseRate`;
 * the unit cost used is written on the stock movement so that cancelling or deleting the bill can
 * take exactly the same amount back. Movements without it never changed the cost.
 */
import type { Voucher } from '../types/accounting';
import { averageCost } from './manufacturing';

const COST_MARK = ' | cost ';
/** The average cost goods left (or came back) at on a sale or sales return. It does not revise the average itself. */
const ISSUE_MARK = ' | issued ';
const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

export const changesItemCost = (voucherType: Voucher['voucherType']) =>
  voucherType === 'purchase' || voucherType === 'purchase_return' || voucherType === 'debit_note';

/** What one unit adds to inventory: the entered rate, without the tax when the rate includes it. */
export function purchaseUnitCost(
  rate: number,
  bill: { subtotal: number; taxAmount: number; taxMode?: string }
): number {
  const gross = Number(bill.subtotal) || 0;
  const factor =
    bill.taxMode === 'inclusive' && gross > 0 ? Math.max(0, gross - (Number(bill.taxAmount) || 0)) / gross : 1;
  return round4(Math.max(0, Number(rate) || 0) * factor);
}

export const withCostNote = (note: string, unitCost: number) => `${note}${COST_MARK}${unitCost}`;

/** The note the person typed, without the cost mark added behind it. */
export function stripCostNote(notes: string | undefined): string {
  let text = notes || '';
  for (const mark of [COST_MARK, ISSUE_MARK]) {
    const at = text.lastIndexOf(mark);
    if (at >= 0) text = text.slice(0, at);
  }
  return text;
}

export const withIssueNote = (note: string, unitCost: number) => `${note}${ISSUE_MARK}${round4(Math.max(0, unitCost))}`;

function markedCost(notes: string | undefined, mark: string): number | null {
  const at = (notes || '').lastIndexOf(mark);
  if (at < 0) return null;
  const value = Number((notes as string).slice(at + mark.length));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export const noteUnitCost = (notes: string | undefined) => markedCost(notes, COST_MARK);
export const noteIssueCost = (notes: string | undefined) => markedCost(notes, ISSUE_MARK);

/** Applies stock changes (positive in, negative out), each at its own unit cost, to the average. */
export function reviseCost(stock: number, rate: number, changes: { quantity: number; unitCost: number }[]): number {
  let held = Number(stock) || 0;
  let average = Number(rate) || 0;
  for (const c of changes) {
    average = averageCost(held, average, c.quantity, c.unitCost);
    held += c.quantity;
  }
  return average;
}
