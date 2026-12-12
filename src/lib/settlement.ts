import { round2, type Account, type JournalLineInput, type PaymentRecord, type Voucher } from '../types/accounting';
import { isEditedOut } from './correctVoucher';
import { lineTaxableValues } from './invoiceTotals';

/** Marks the record that shows, on an edited invoice, the money received against the entry it replaced. */
export const CARRIED_PAYMENTS = 'Earlier payments';

const isMoney = (category: string) => category === 'Cash-in-hand' || category === 'Bank Accounts';

/**
 * Money given back on a cash sale or cash purchase is saved as a payment or receipt, but its lines turn the sale
 * (or purchase) itself back. Sales, tax and register reports must see it that way: value returned, no goods.
 * Everything else is passed through untouched. `all` is where the refunded invoice is looked up.
 */
export function reportVouchers(list: Voucher[], all: Voucher[] = list): Voucher[] {
  let byId: Map<string, Voucher> | undefined;
  return list.map((v) => {
    if ((v.voucherType !== 'payment' && v.voucherType !== 'receipt') || v.partyAccountId || !v.linkedVoucherId) return v;
    // Old refunds only moved money from cash to cash; they changed no sale and stay as they are.
    if (!(v.journalLines || []).some((l) => !isMoney(l.accountCategory))) return v;
    byId ||= new Map(all.map((x) => [x.id, x]));
    const src = byId.get(v.linkedVoucherId);
    if (!src || src.voucherType !== (v.voucherType === 'payment' ? 'sales' : 'purchase') || !(src.grandTotal > 0)) return v;
    const part = (n: number | undefined) => round2(((Number(n) || 0) * v.grandTotal) / src.grandTotal);
    const taxable = lineTaxableValues(src);
    return {
      ...v,
      voucherType: src.voucherType === 'sales' ? 'sales_return' : 'purchase_return',
      partyName: src.partyName || v.partyName,
      subtotal: part(src.subtotal),
      discountAmount: part(src.discountAmount),
      invoiceDiscountAmount: part(src.invoiceDiscountAmount),
      taxAmount: part(src.taxAmount),
      taxMode: src.taxMode,
      taxScope: src.taxScope,
      taxRatePercent: src.taxRatePercent,
      taxableAmount: src.taxableAmount === undefined ? undefined : part(src.taxableAmount),
      taxBreakdown: (src.taxBreakdown || []).map((t) => ({ ...t, taxAmount: part(t.taxAmount), taxableAmount: part(t.taxableAmount) })),
      items: (src.items || []).map((i, n) => ({
        ...i,
        quantity: 0,
        discountAmount: part(i.discountAmount),
        taxAmount: part(i.taxAmount),
        taxableAmount: part(taxable[n]),
        lineTotal: part(i.lineTotal),
      })),
      paidAmount: v.grandTotal,
      remainingAmount: 0,
      returnStock: false,
    };
  });
}

/**
 * How much of each linked return or note went into reducing what was still due on its invoice. The invoice already
 * counts that as settled, so the return must not take it off the outstanding a second time.
 */
export function appliedReturnCredit(vouchers: Voucher[]): Map<string, number> {
  const live = vouchers.filter((v) => v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft);
  const byId = new Map(vouchers.map((v) => [v.id, v]));
  const linked = new Map<string, { invoice: Voucher; entries: Voucher[] }>();
  for (const v of live) {
    const first = byId.get(v.linkedVoucherId || '');
    if (!first || (first.voucherType !== 'sales' && first.voucherType !== 'purchase')) continue;
    const invoice = liveSuccessor(first, vouchers);
    if (!invoice) continue;
    const group = linked.get(invoice.id) || { invoice, entries: [] };
    group.entries.push(v);
    linked.set(invoice.id, group);
  }
  const out = new Map<string, number>();
  for (const { invoice, entries } of linked.values()) {
    const sales = invoice.voucherType === 'sales';
    const money = sales ? 'receipt' : 'payment';
    const refund = sales ? 'payment' : 'receipt';
    let room = (invoice.paidAmount || 0) - paidOnEntry(invoice);
    for (const v of entries) room += v.voucherType === money ? -v.grandTotal : v.voucherType === refund && v.partyAccountId ? v.grandTotal : 0;
    const returns = entries
      .filter((v) => (sales ? ['sales_return', 'credit_note'] : ['purchase_return', 'debit_note']).includes(v.voucherType))
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const v of returns) {
      const used = round2(Math.max(0, Math.min(room, v.remainingAmount || 0)));
      if (used > 0) out.set(v.id, used);
      room -= used;
    }
  }
  return out;
}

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
  directPayments: Pick<PaymentRecord, 'amount' | 'recordType' | 'paymentAccountName'>[]
): number {
  const refundType = invoice.voucherType === 'sales' ? 'payment' : 'receipt';
  if (removed.voucherType === refundType) {
    return round2(Math.min(invoice.grandTotal, invoice.paidAmount + removed.grandTotal));
  }

  let others = directPayments
    // Carried-over money comes from receipts that are themselves entries; counting its record too would count it twice.
    .filter((p) => p.recordType !== 'refund' && p.paymentAccountName !== CARRIED_PAYMENTS)
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  for (const v of linkedVouchers) {
    if (v.id === removed.id || v.status === 'cancelled' || v.status === 'draft') continue;
    others += v.voucherType === refundType ? -v.grandTotal : v.grandTotal;
  }

  return round2(
    Math.max(0, invoice.paidAmount - removed.grandTotal, Math.min(invoice.paidAmount, others))
  );
}

/**
 * The money taken on the entry itself, from its own cash and bank lines. `paidAmount` also counts receipts, notes and
 * advances booked later; those are separate entries and must not be posted a second time when the invoice is edited.
 */
export function paidOnEntry(v: Voucher): number {
  const lines = v.journalLines || [];
  if (lines.length === 0) return round2(v.paidAmount || 0);
  const money = lines
    .filter((l) => l.accountCategory === 'Cash-in-hand' || l.accountCategory === 'Bank Accounts')
    .reduce((sum, l) => sum + Math.abs((Number(l.debit) || 0) - (Number(l.credit) || 0)), 0);
  return round2(Math.min(v.paidAmount || 0, money));
}

/** The entry that stands in the books for this one now: itself, or the corrected copy that replaced it. */
export function liveSuccessor(v: Voucher, vouchers: Voucher[]): Voucher | null {
  if (!isEditedOut(v)) return v.status === 'cancelled' ? null : v;
  const number = (x: Voucher) => (x.voucherNumber || '').trim().toLowerCase();
  return (
    vouchers.find((x) => x.id !== v.id && x.voucherType === v.voucherType && number(x) === number(v) && x.status !== 'cancelled' && x.status !== 'draft' && !x.isDraft) || null
  );
}

/**
 * Money given back on a cash sale or cash purchase (no customer or supplier). The invoice's own entry is turned
 * around in proportion: the sales (or purchase), tax, discount and charge lines go back, against the cash or bank
 * account paying. Stock does not move, so cost of goods is left as it is.
 */
export function cashRefundLines(
  invoice: Voucher,
  amount: number,
  accounts: Account[],
  moneyAccount: Account,
  narration: string
): JournalLineInput[] {
  const sales = invoice.voucherType === 'sales';
  const system = (code: string) => accounts.find((a) => a.systemCode === code);
  const stockPair = new Set(sales ? [system('COST_OF_GOODS_SOLD')?.id, system('INVENTORY_MAIN')?.id] : []);
  let source = (invoice.journalLines || []).filter((l) => !isMoney(l.accountCategory) && !stockPair.has(l.accountId));
  if (source.length === 0) {
    const main = accounts.find((a) => a.id === invoice.primaryAccountId) || system(sales ? 'SALES_MAIN' : 'PURCHASE_MAIN');
    if (!main) throw new Error('The sales or purchase account of this invoice was not found.');
    source = [{ accountId: main.id, accountName: main.name, accountCategory: main.category, debit: sales ? 0 : 1, credit: sales ? 1 : 0 }];
  }
  // What each line added to the sale (or the purchase); together they make the invoice amount.
  const signed = source.map((l) => (sales ? l.credit - l.debit : l.debit - l.credit));
  const total = signed.reduce((s, x) => s + x, 0);
  if (!(total > 0)) throw new Error('This invoice cannot be refunded from here. Cancel it instead.');
  const parts = signed.map((x) => round2((x * amount) / total));
  const biggest = parts.reduce((best, x, i) => (Math.abs(x) > Math.abs(parts[best]) ? i : best), 0);
  parts[biggest] = round2(parts[biggest] + amount - parts.reduce((s, x) => s + x, 0));

  const lines: JournalLineInput[] = source.flatMap((l, i) => {
    if (parts[i] === 0) return [];
    // A positive part is taken back: a debit on a sale, a credit on a purchase.
    const debit = sales === parts[i] > 0;
    const value = Math.abs(parts[i]);
    return [{ accountId: l.accountId, accountName: l.accountName, accountCategory: l.accountCategory, debit: debit ? value : 0, credit: debit ? 0 : value, narration }];
  });
  lines.push({
    accountId: moneyAccount.id,
    accountName: moneyAccount.name,
    accountCategory: moneyAccount.category,
    debit: sales ? 0 : amount,
    credit: sales ? amount : 0,
    narration,
  });
  return lines;
}
