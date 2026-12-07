import type { Account, BusinessProfile, JournalEntry, Voucher } from '../types/accounting';
import { fromMinor, toMinor } from '../types/accounting';
import type { InstallmentPlan } from './installments';
import { computeProgress, planReceipts } from './installments';

/** What a customer may see through their link. Nothing else from the business is ever copied into it. */
export interface PortalRow {
  /** YYYY-MM-DD */
  d: string;
  /** Safe label: kind of entry and its number, never the private narration. */
  v: string;
  dr: number;
  cr: number;
}

export interface PortalPlan {
  title: string;
  lines: Array<{ dueDate: string; amount: number; paid: number }>;
}

export interface PortalSnapshot {
  businessName: string;
  businessPhone: string;
  currency: string;
  language: 'en' | 'ur';
  customerName: string;
  /** YYYY-MM-DD the data was taken on. */
  asOf: string;
  /** Signed, minus is "in your favour". Debit positive: the customer owes. */
  openingBalance: number;
  closingBalance: number;
  /** True when older rows were folded into the opening balance. */
  truncated: boolean;
  rows: PortalRow[];
  plans: PortalPlan[];
}

export const MAX_PORTAL_ROWS = 200;
export const MAX_PORTAL_PLANS = 3;
export const PORTAL_VALID_DAYS = [30, 90, 365] as const;

const TYPE_LABEL: Record<string, string> = {
  sales: 'Sales invoice',
  purchase: 'Purchase bill',
  receipt: 'Receipt',
  payment: 'Payment',
  sales_return: 'Sales return',
  purchase_return: 'Purchase return',
  credit_note: 'Credit note',
  debit_note: 'Debit note',
  journal: 'Journal entry',
  contra: 'Transfer',
};
export const portalEntryLabel = (voucherType: string, voucherNumber: string): string =>
  `${TYPE_LABEL[voucherType] || 'Entry'}${voucherNumber ? ` ${voucherNumber}` : ''}`.slice(0, 80);

/**
 * The customer's statement from the books: opening balance, then each entry in date order. Entries of cancelled
 * vouchers (the entry and its reversal cancel each other out) are left out, so an edited or cancelled entry never
 * shows up as two confusing lines. The closing balance always equals the customer's balance in the ledger.
 */
export function buildPortalSnapshot(params: {
  account: Account;
  business: Pick<BusinessProfile, 'businessName' | 'phone' | 'currency' | 'language'>;
  journalEntries: JournalEntry[];
  vouchers: Voucher[];
  plans: InstallmentPlan[];
  today: string;
}): PortalSnapshot {
  const { account, business, vouchers, today } = params;
  const cancelled = new Set(vouchers.filter((v) => v.status === 'cancelled').map((v) => v.id));
  const entries = params.journalEntries
    .filter((e) => e.accountId === account.id && !cancelled.has(e.voucherId))
    .sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : a.voucherNumber.localeCompare(b.voucherNumber)));

  let balance = account.openingType === 'Dr' ? toMinor(account.openingBalance) : -toMinor(account.openingBalance);
  const rows: PortalRow[] = entries.map((e) => {
    balance += toMinor(e.debit) - toMinor(e.credit);
    return { d: e.date, v: portalEntryLabel(e.voucherType, e.voucherNumber), dr: fromMinor(toMinor(e.debit)), cr: fromMinor(toMinor(e.credit)) };
  });
  const closing = balance;

  // Keep the newest rows; the older ones move into the opening balance so the arithmetic still holds.
  let opening = account.openingType === 'Dr' ? toMinor(account.openingBalance) : -toMinor(account.openingBalance);
  let kept = rows;
  let truncated = false;
  if (rows.length > MAX_PORTAL_ROWS) {
    truncated = true;
    const dropped = rows.slice(0, rows.length - MAX_PORTAL_ROWS);
    for (const r of dropped) opening += toMinor(r.dr) - toMinor(r.cr);
    kept = rows.slice(rows.length - MAX_PORTAL_ROWS);
  }

  const plans: PortalPlan[] = params.plans
    .filter((p) => p.partyAccountId === account.id && p.status === 'active')
    .slice(0, MAX_PORTAL_PLANS)
    .map((p) => {
      const progress = computeProgress(p, planReceipts(p, vouchers).map((v) => v.grandTotal), today);
      return { title: (p.title || '').slice(0, 120), lines: progress.lines.map((l) => ({ dueDate: l.dueDate, amount: l.amount, paid: l.paid })) };
    });

  return {
    businessName: (business.businessName || '').slice(0, 120),
    businessPhone: (business.phone || '').slice(0, 40),
    currency: business.currency || 'PKR',
    language: business.language === 'ur' ? 'ur' : 'en',
    customerName: account.name.slice(0, 120),
    asOf: today,
    openingBalance: fromMinor(opening),
    closingBalance: fromMinor(closing),
    truncated,
    rows: kept,
    plans,
  };
}

export interface PortalViewRow extends PortalRow {
  /** Running balance, signed (debit positive). */
  balance: number;
}

/** The rows with a running balance, worked out here (not stored), from the opening balance. */
export function portalRunningRows(snapshot: Pick<PortalSnapshot, 'openingBalance' | 'rows'>): PortalViewRow[] {
  let run = toMinor(snapshot.openingBalance);
  return snapshot.rows.map((r) => {
    run += toMinor(r.dr) - toMinor(r.cr);
    return { ...r, balance: fromMinor(run) };
  });
}

/** Does the data on the page agree with itself? The last running balance must be the closing balance. */
export function portalIsConsistent(snapshot: PortalSnapshot): boolean {
  const rows = portalRunningRows(snapshot);
  const last = rows.length ? rows[rows.length - 1].balance : snapshot.openingBalance;
  return toMinor(last) === toMinor(snapshot.closingBalance);
}

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** An unguessable link token: 32 random characters of base 62 (about 190 bits). */
export function newPortalToken(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  let out = '';
  // Reject bytes ≥ 248 so every character is equally likely.
  while (out.length < 32) {
    for (const b of random(48)) {
      if (b < 248 && out.length < 32) out += BASE62[b % 62];
    }
  }
  return out;
}
export const isPortalToken = (s: string): boolean => /^[0-9A-Za-z]{32}$/.test(s);
