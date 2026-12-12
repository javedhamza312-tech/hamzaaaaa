/** Returns against an invoice, cash refunds and restored drafts. Run: npx tsx tests/returns.test.ts */
import assert from 'node:assert/strict';
import {
  computeInvoiceTotals,
  computeReturnTotals,
  restoredDraftHeader,
  returnLimitError,
  salesDraftKey,
  savedInvoiceDiscount,
  type InvoiceTotalsInput,
} from '../src/lib/invoiceTotals.ts';
import { cashRefundLines } from '../src/lib/settlement.ts';
import type { Account, Voucher, VoucherLineItem } from '../src/types/accounting.ts';

let n = 0;
const check = (name: string, actual: unknown, expected: unknown) => {
  assert.deepEqual(actual, expected, name);
  n++;
  console.log('PASS: ' + name);
};
const line = (productId: string, quantity: number, rate: number, extra: Partial<VoucherLineItem> = {}) =>
  ({ productId, name: productId, unit: 'Pcs', quantity, rate, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: 0, ...extra }) as VoucherLineItem;

/** An invoice exactly as the Add Invoice screen would save it. */
const invoice = (items: VoucherLineItem[], opts: Partial<InvoiceTotalsInput>): Voucher => {
  const c = computeInvoiceTotals({
    items, applyDiscount: false, discountType: 'percent', discountPercentInput: '0', discountFixedInput: '0',
    taxEnabled: true, taxScope: 'item', taxMode: 'exclusive', customTaxRateInput: '0', selectedTaxIds: [], activeTaxes: [],
    otherChargesList: [], partySelectionMode: 'cash', partyAccountId: '', paidAmountInput: '', ...opts,
  });
  return {
    id: 'inv', voucherType: 'sales', voucherNumber: 'INV-1', status: 'paid', items: c.computedItems,
    discountAmount: c.totalDiscount, invoiceDiscountAmount: c.invoiceDiscountAmount, taxAmount: c.taxAmount,
    taxScope: opts.taxScope || 'item', taxMode: opts.taxMode || 'exclusive', taxRatePercent: c.effectiveTaxRate,
    taxBreakdown: c.taxBreakdown, grandTotal: c.grandTotal,
  } as unknown as Voucher;
};

const goods = () => [line('a', 2, 100, { taxRate: 18 }), line('b', 1, 300, { taxRate: 5 })];
for (const taxScope of ['item', 'invoice'] as const) {
  for (const taxMode of ['exclusive', 'inclusive'] as const) {
    const inv = invoice(goods(), { taxScope, taxMode, customTaxRateInput: '17', applyDiscount: true, discountPercentInput: '10' });
    const full = computeReturnTotals(inv, inv.items!, 0, 0);
    check(`full return equals the invoice (${taxScope}, ${taxMode})`, [full.grandTotal, full.taxAmount, full.discountAmount], [inv.grandTotal, inv.taxAmount, inv.discountAmount]);
    const half = computeReturnTotals(inv, [{ ...inv.items![0], quantity: 1 }], 0, 0);
    const rest = computeReturnTotals(inv, [{ ...inv.items![0], quantity: 1 }, inv.items![1]], 0, 0);
    check(`the parts add up to the invoice (${taxScope}, ${taxMode})`, Math.abs(half.grandTotal + rest.grandTotal - inv.grandTotal) <= 0.02, true);
  }
}
const inclusive = invoice([line('a', 10, 118, { taxRate: 18 })], { taxMode: 'inclusive' });
const one = computeReturnTotals(inclusive, [{ ...inclusive.items![0], quantity: 1 }], 0, 0);
check('tax-inclusive price is not taxed again', [one.grandTotal, one.taxAmount, one.taxableAmount, one.taxMode], [118, 18, 100, 'inclusive']);

// A purchase bill from the voucher form: tax per line, the extra discount not reducing it.
const bill = {
  id: 'b', voucherType: 'purchase', voucherNumber: 'P-1', items: [line('a', 2, 100, { taxRate: 10, taxAmount: 20 })],
  discountAmount: 30, taxAmount: 20, grandTotal: 190, taxScope: 'invoice', taxRatePercent: 0,
} as unknown as Voucher;
const back = computeReturnTotals(bill, bill.items!, 0, 0);
check('old bill without a stored discount field', [savedInvoiceDiscount(bill), back.grandTotal, back.taxAmount], [30, 190, 20]);
const untaxed = invoice([line('a', 1, 100, { taxRate: 18 })], { taxEnabled: false });
check('no tax comes back when none was charged', computeReturnTotals(untaxed, untaxed.items!, 0, 0).grandTotal, 100);

const sold = { id: 'inv', voucherType: 'sales', voucherNumber: 'INV-1', grandTotal: 500, items: [line('a', 5, 100)] } as unknown as Voucher;
const note = (id: string, grandTotal: number, qty: number, extra: Partial<Voucher> = {}) =>
  ({ id, voucherType: 'sales_return', grandTotal, status: 'posted', linkedVoucherId: 'inv', items: [line('a', qty, 100)], returnStock: true, ...extra }) as unknown as Voucher;
check('a return that fits', returnLimitError(sold, [note('r1', 300, 3)], [line('a', 2, 100)], 200, true), null);
check('several returns cannot exceed the invoice', returnLimitError(sold, [note('r1', 300, 3)], [line('a', 3, 100)], 300, true), { kind: 'amount', already: 300 });
check('goods cannot come back twice', returnLimitError(sold, [note('r1', 90, 3)], [line('a', 3, 30)], 90, true), { kind: 'quantity', name: 'a', left: 2 });
check('the note being edited does not count', returnLimitError(sold, [note('r1', 300, 3)], [line('a', 5, 100)], 500, true, 'r1'), null);
check('cancelled notes do not count', returnLimitError(sold, [note('r1', 500, 5, { status: 'cancelled' })], [line('a', 5, 100)], 500, true), null);
const oldCopy = { ...sold, id: 'old', status: 'cancelled', cancelledReason: 'Edited: replaced by a corrected entry' } as Voucher;
check('returns against the earlier copy of an edited invoice count', returnLimitError(sold, [oldCopy, note('r1', 400, 4, { linkedVoucherId: 'old' })], [line('a', 2, 100)], 200, true), { kind: 'amount', already: 400 });

const acc = (id: string, category: string, systemCode = '') => ({ id, name: id, category, systemCode }) as unknown as Account;
const cash = acc('cash', 'Cash-in-hand', 'CASH_MAIN');
const accounts = [cash, acc('sales', 'Income Accounts', 'SALES_MAIN'), acc('tax', 'Liabilities', 'TAX_PAYABLE'), acc('disc', 'Expense Accounts', 'DISCOUNT_ALLOWED'), acc('cogs', 'Expense Accounts', 'COST_OF_GOODS_SOLD'), acc('stock', 'Assets', 'INVENTORY_MAIN')];
const jl = (accountId: string, debit: number, credit: number) => ({ accountId, accountName: accountId, accountCategory: accounts.find((a) => a.id === accountId)!.category, debit, credit });
const cashSale = { voucherType: 'sales', grandTotal: 108, journalLines: [jl('cash', 108, 0), jl('disc', 10, 0), jl('sales', 0, 100), jl('tax', 0, 18), jl('cogs', 60, 0), jl('stock', 0, 60)] } as unknown as Voucher;
for (const amount of [108, 33.33]) {
  const lines = cashRefundLines(cashSale, amount, accounts, cash, 'refund');
  const dr = Math.round(lines.reduce((s, l) => s + l.debit, 0) * 100) / 100;
  const cr = Math.round(lines.reduce((s, l) => s + l.credit, 0) * 100) / 100;
  check(`cash refund of ${amount} balances and pays from cash`, [dr === cr, lines.find((l) => l.accountId === 'cash')!.credit], [true, amount]);
  check(`cash refund of ${amount} leaves cost of goods alone`, lines.some((l) => l.accountId === 'cogs' || l.accountId === 'stock'), false);
}
check('full cash refund takes the sale and its tax back', cashRefundLines(cashSale, 108, accounts, cash, '').map((l) => [l.accountId, l.debit, l.credit]), [['disc', 0, 10], ['sales', 100, 0], ['tax', 18, 0], ['cash', 0, 108]]);

check('drafts of different customers are kept apart', new Set([salesDraftKey('u'), salesDraftKey('u', 'c1'), salesDraftKey('u', 'c2'), salesDraftKey('u', undefined, 'p')]).size, 4);
const draft = { voucherNumber: 'INV-7', date: '2026-01-01', dueDate: '2026-01-31', savedOn: '2026-01-05' };
check('an older draft starts with a fresh number and date', restoredDraftHeader(draft, '2026-01-06', []), { voucherNumber: undefined, date: undefined, dueDate: undefined });
check("today's draft keeps its dates", restoredDraftHeader(draft, '2026-01-05', []).date, '2026-01-01');
check('a typed number is kept while free', restoredDraftHeader({ ...draft, numberTyped: true }, '2026-02-01', []).voucherNumber, 'INV-7');
check('a typed number since used is dropped', restoredDraftHeader({ ...draft, numberTyped: true }, '2026-02-01', ['inv-7']).voucherNumber, undefined);

console.log(`All ${n} return, refund and draft checks passed.`);
