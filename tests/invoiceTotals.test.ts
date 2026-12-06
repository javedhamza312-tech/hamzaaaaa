/**
 * The invoice calculation (lines, discount, tax, charges, payment) checked on thousands of random invoices.
 * Seeds are fixed, so a failure can be repeated: npx tsx tests/invoiceTotals.test.ts
 */
import assert from 'node:assert/strict';
import { computeInvoiceTotals, type InvoiceTotalsInput } from '../src/lib/invoiceTotals.ts';
import type { VoucherLineItem } from '../src/types/accounting.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const near = (a: number, b: number, tol: number, msg: string) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

const CASES = Number(process.env.INVOICE_CASES) || 20000;
let checked = 0;
for (let seed = 1; seed <= CASES; seed++) {
  const rand = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const money = () => r2(int(1, 200000) / 100);
  const n = int(1, 6);
  const taxScope = rand() < 0.5 ? 'item' : 'invoice';
  const items = Array.from({ length: n }, (_, i) => ({
    productId: `p${i}`, name: `Item ${i}`, unit: 'Pcs',
    quantity: rand() < 0.3 ? r2(int(1, 5000) / 100) : int(1, 40),
    rate: money(),
    discountPercent: 0,
    discountAmount: rand() < 0.3 ? money() : 0,
    taxRateId: '', taxName: 'GST', taxRate: rand() < 0.7 ? pick(rand, [5, 13, 17, 18, 0.5, 7.5]) : 0, taxAmount: 0, taxableAmount: 0, lineTotal: 0,
  })) as unknown as VoucherLineItem[];
  const input: InvoiceTotalsInput = {
    items,
    applyDiscount: rand() < 0.5,
    discountType: rand() < 0.5 ? 'percent' : 'fixed',
    discountPercentInput: String(int(0, 120)),
    discountFixedInput: String(money()),
    taxEnabled: rand() < 0.7,
    taxScope,
    taxMode: rand() < 0.5 ? 'inclusive' : 'exclusive',
    customTaxRateInput: String(pick(rand, [0, 5, 13, 17, 18, 2.5])),
    selectedTaxIds: [],
    activeTaxes: [],
    otherChargesList: Array.from({ length: int(0, 2) }, () => ({ label: 'x', category: 'custom' as const, amount: money() })),
    partySelectionMode: pick(rand, ['cash', 'customer'] as const),
    partyAccountId: 'c1',
    paidAmountInput: rand() < 0.5 ? '' : String(money()),
  };
  const label = `seed ${seed}`;
  try {
    const c = computeInvoiceTotals(input);
    for (const [k, v] of Object.entries(c)) if (typeof v === 'number') { assert.ok(Number.isFinite(v) && v >= 0, `${k} is ${v}`); }
    const gross = r2(items.reduce((s, it) => s + r2(it.quantity * it.rate), 0));
    assert.equal(c.grossSubtotal, gross, 'gross subtotal');
    assert.ok(c.totalDiscount <= c.grossSubtotal + 0.001, 'discount larger than the goods');
    const net = r2(c.grossSubtotal - c.totalDiscount);
    const charges = r2(input.otherChargesList.reduce((s, x) => s + x.amount, 0));
    assert.equal(c.otherCharges, charges, 'other charges');
    near(c.grandTotal, r2(c.taxableAmount + c.taxAmount + charges), 0.001, 'grand total = taxable + tax + charges');
    const taxed = input.taxEnabled && net > 0;
    if (!taxed) {
      assert.equal(c.taxAmount, 0, 'tax while tax is off');
      near(c.grandTotal, r2(net + charges), 0.001, 'grand total without tax');
      near(c.computedItems.reduce((s, it) => s + (it.taxableAmount ?? 0), 0), net, 0.011, 'line shares add up to the net');
    } else if (input.taxMode === 'inclusive') {
      // Tax inside the price: the customer pays the discounted price, nothing more.
      const inclusiveTotal = taxScope === 'invoice' ? net : net;
      near(c.taxableAmount + c.taxAmount, inclusiveTotal, 0.011 * n + 0.011, 'inclusive: taxable + tax = discounted price');
    } else {
      const rate = taxScope === 'invoice' ? Number(input.customTaxRateInput) : undefined;
      if (rate !== undefined) near(c.taxAmount, r2((net * rate) / 100), 0.011, 'invoice tax');
      assert.ok(c.taxableAmount <= net + 0.011 * n, 'taxable more than the discounted goods');
    }
    // Every line reads the same way: quantity x rate minus the line's own discount.
    c.computedItems.forEach((line, i) => {
      const g = r2(items[i].quantity * items[i].rate);
      assert.equal(line.lineTotal, r2(g - Math.min(g, items[i].discountAmount)), `line ${i} total`);
    });
    if (taxScope === 'item' && taxed) {
      near(c.computedItems.reduce((s, it) => s + it.taxAmount, 0), c.taxAmount, 0.011, 'line taxes add up to the invoice tax');
      near(c.taxBreakdown.reduce((s, b) => s + b.taxAmount, 0), c.taxAmount, 0.011, 'tax breakdown adds up');
    }
    if (c.isCustomerCredit) {
      near(c.balanceDue, Math.max(0, r2(c.grandTotal - c.paidAmount)), 0.001, 'balance due');
    } else {
      assert.equal(c.paidAmount, c.grandTotal, 'a cash sale is paid in full');
      assert.equal(c.balanceDue, 0, 'a cash sale owes nothing');
    }
    // A fixed discount equal to the percent discount's amount gives the same invoice.
    if (input.applyDiscount && input.discountType === 'percent') {
      const same = computeInvoiceTotals({ ...input, discountType: 'fixed', discountFixedInput: String(c.invoiceDiscountAmount) });
      near(same.grandTotal, c.grandTotal, 0.011, 'percent discount vs the same amount as a fixed discount');
    }
    checked++;
  } catch (e) {
    console.log(`${label}: ${(e as Error).message.split('\n')[0]}`);
    console.log(JSON.stringify({ ...input, items: items.map((i) => ({ q: i.quantity, r: i.rate, d: i.discountAmount, t: i.taxRate })) }));
    process.exit(1);
  }
}
console.log(`invoiceTotals: ${checked} random invoices, every total adds up`);

function pick<T>(rand: () => number, xs: readonly T[]): T { return xs[Math.floor(rand() * xs.length)]; }
