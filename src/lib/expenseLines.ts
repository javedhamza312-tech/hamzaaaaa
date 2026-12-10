/**
 * One expense entry can pay for several things at once (gas, electricity, phone). It is a single payment
 * voucher with no one party: each item is its own debit line, and the cash or bank account gets one credit.
 */
import { fromMinor, toMinor, type JournalLineInput, type Voucher } from '../types/accounting';

/** The item lines of such an entry; empty for every other voucher. */
export function splitLines(v: Voucher): JournalLineInput[] {
  if (v.voucherType !== 'payment' || v.partyAccountId) return [];
  const debits = (v.journalLines || []).filter((l) => l.debit > 0);
  return debits.length > 1 ? debits : [];
}

/** What this voucher is worth to one account: its own lines of a many-item expense, otherwise the voucher total. */
export function amountForAccount(v: Voucher, accountId: string): number {
  const own = splitLines(v).filter((l) => l.accountId === accountId);
  return own.length ? fromMinor(own.reduce((sum, l) => sum + toMinor(l.debit), 0)) : v.grandTotal;
}

/** "Sui Gas, Home Electric +3": shown where a voucher names its party. */
export function splitLabel(names: string[]): string {
  const label = names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '');
  return label.slice(0, 120);
}
