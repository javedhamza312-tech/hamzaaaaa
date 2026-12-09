import type { Voucher } from '../types/accounting';

export interface DueClient {
  /** The customer's account; empty for sales with no customer chosen. */
  accountId: string;
  name: string;
  /** Open invoices of this customer in the list. */
  count: number;
  /** What is still to be received on them. */
  amount: number;
  /** The earliest due date among them ('' when none has one). */
  oldestDue: string;
  /** The open invoices behind this row. */
  vouchers: Voucher[];
}

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const remaining = (v: Voucher): number => {
  if (v.status === 'paid' || v.status === 'cancelled' || v.status === 'draft' || v.isDraft) return 0;
  const rem =
    typeof v.remainingAmount === 'number'
      ? v.remainingAmount
      : Math.max(0, (Number(v.grandTotal) || 0) - (Number(v.paidAmount) || 0));
  return rem > 0.001 ? money(rem) : 0;
};

/** True when the invoice still has money to receive and its due date has passed. */
export const isOverdueInvoice = (v: Voucher, today: string): boolean =>
  v.voucherType === 'sales' && remaining(v) > 0.001 && typeof v.dueDate === 'string' && v.dueDate !== '' && v.dueDate < today;

/**
 * The customers behind the Dashboard's Overdue / Unpaid numbers, biggest amount first.
 * Same rules as those numbers: sales invoices that are posted and still have something to receive.
 */
export function dueClients(vouchers: Voucher[], mode: 'overdue' | 'unpaid', today: string): DueClient[] {
  const byClient = new Map<string, DueClient & { cents: number }>();
  for (const v of vouchers) {
    if (v.voucherType !== 'sales') continue;
    const rem = remaining(v);
    if (rem <= 0.001) continue;
    if (mode === 'overdue' && !isOverdueInvoice(v, today)) continue;
    const key = v.partyAccountId || `name:${(v.partyName || '').trim().toLowerCase()}`;
    const row = byClient.get(key) || {
      accountId: v.partyAccountId || '',
      name: (v.partyName || '').trim() || 'No customer',
      count: 0,
      amount: 0,
      oldestDue: '',
      vouchers: [] as Voucher[],
      cents: 0,
    };
    row.count += 1;
    row.vouchers.push(v);
    row.cents += Math.round(rem * 100);
    if (v.dueDate && (!row.oldestDue || v.dueDate < row.oldestDue)) row.oldestDue = v.dueDate;
    byClient.set(key, row);
  }
  return [...byClient.values()]
    .map(({ cents, ...row }) => ({ ...row, amount: cents / 100 }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}
