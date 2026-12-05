/** What the account screen lists: the vouchers of one account, grouped by financial year. */
import type { AccountWithBalance, BusinessProfile, JournalEntry, Voucher } from '../types/accounting';
import { formatCurrency } from './accountingEngine';

/**
 * Every voucher that touches the account: as party or sales/purchase account, or through a ledger
 * line (cash, bank, expenses, tax, journals). Newest first.
 */
export function accountVouchers(accountId: string, vouchers: Voucher[], journalEntries: JournalEntry[]): Voucher[] {
  const posted = new Set(journalEntries.filter((e) => e.accountId === accountId).map((e) => e.voucherId));
  return vouchers
    .filter(
      (v) =>
        posted.has(v.id) ||
        v.partyAccountId === accountId ||
        v.primaryAccountId === accountId ||
        ((v.isDraft || v.status === 'draft') && v.paymentAccountId === accountId)
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.voucherNumber.localeCompare(a.voucherNumber, undefined, { numeric: true }));
}

/** "2026-2027" for a year starting in July; just "2026" when the year starts in January. */
export function financialYearLabel(date: string, financialYearStart?: string): string {
  const match = /^\d{4}-(\d{2})-\d{2}$/.exec((financialYearStart || '').trim());
  const startMonth = match ? Number(match[1]) : 7;
  const year = Number(date.slice(0, 4));
  if (startMonth === 1) return String(year);
  const first = Number(date.slice(5, 7)) >= startMonth ? year : year - 1;
  return `${first}-${first + 1}`;
}

export function matchesVoucher(v: Voucher, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return [
    v.voucherNumber,
    v.partyName,
    v.paymentAccountName,
    v.primaryAccountName,
    v.narration,
    v.voucherType.replace('_', ' '),
    v.date,
    v.date.split('-').reverse().join('-'),
    String(v.grandTotal),
    ...(v.items || []).map((i) => i.name),
  ].some((text) => String(text || '').toLowerCase().includes(q));
}

/** A sale or purchase that still has money due. */
export const isUnpaid = (v: Voucher): boolean =>
  (v.voucherType === 'sales' || v.voucherType === 'purchase') &&
  !v.isDraft &&
  v.status !== 'draft' &&
  v.status !== 'cancelled' &&
  v.remainingAmount > 0.001;

export function reminderText(
  account: AccountWithBalance,
  unpaid: Voucher[],
  business: BusinessProfile | null,
  formatDate: (date: string) => string
): string {
  const currency = business?.currency || 'PKR';
  return [
    `Dear ${account.name},`,
    `This is a polite account statement reminder from ${business?.businessName || 'HISABPRO'}.`,
    `Current Outstanding Balance: ${formatCurrency(account.netBalance, currency)} (${account.balanceSide})`,
    ...(unpaid.length
      ? [
          `Open Documents (${unpaid.length}):`,
          ...unpaid
            .slice(0, 5)
            .map((v) => `• #${v.voucherNumber} (${formatDate(v.date)}): Due ${formatCurrency(v.remainingAmount, currency)}`),
        ]
      : []),
    ...(business?.phone ? [`For queries call: ${business.phone}`] : []),
    'Thank you for your business.',
  ].join('\n');
}

/** A local 03xx number is sent to WhatsApp as 923xx; without a number WhatsApp asks for the contact. */
export function whatsAppUrl(account: AccountWithBalance, text: string): string {
  const raw = (account.whatsappNumber || account.phone || '').replace(/[^0-9]/g, '');
  const number = raw.startsWith('0') && raw.length === 11 ? `92${raw.slice(1)}` : raw;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
