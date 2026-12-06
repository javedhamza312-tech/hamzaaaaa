/**
 * Many random small businesses: each gets a different mix of sales, purchases, returns, receipts,
 * payments, expenses and stock changes. After each one, the reports must agree with the ledger and each
 * other. Seeds are fixed so a failure can be repeated: npx tsx tests/randomBooks.test.ts
 */
import assert from 'node:assert/strict';
import {
  buildCogsJournalLines, buildStockAdjustmentJournalLines, buildVoucherJournalLines, generateFinancialReports,
} from '../src/lib/accountingEngine.ts';
import { buildBalanceSheet } from '../src/lib/balanceSheet.ts';
import { SYSTEM_ACCOUNT_DEFINITIONS, findSystemAccount } from '../src/lib/chartOfAccounts.ts';
import { reviseCost, withCostNote } from '../src/lib/costing.ts';
import type { Account, JournalEntry, JournalLineInput, Product, StockMovement, Voucher, VoucherLineItem } from '../src/types/accounting.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function oneBusiness(seed: number) {
  const rand = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

  const accounts: Account[] = SYSTEM_ACCOUNT_DEFINITIONS.map((d) => ({
    id: d.id, userId: 'u', businessId: 'b', name: d.name, category: d.category,
    openingBalance: d.code === 'CASH_MAIN' ? int(0, 5000) : 0, openingType: d.openingType,
    isSystem: true, systemCode: d.code, accountCode: d.accountCode, isActive: true,
  }));
  const party = (id: string, name: string, category: Account['category'], ob: number, t: 'Dr' | 'Cr'): Account =>
    ({ id, userId: 'u', businessId: 'b', name, category, openingBalance: ob, openingType: t, isSystem: false, isActive: true } as Account);
  const customer = party('c1', 'Customer', 'Customers', int(0, 2000), 'Dr');
  const supplier = party('s1', 'Supplier', 'Suppliers', int(0, 2000), 'Cr');
  const bank = party('bk1', 'Bank', 'Bank Accounts', 0, 'Dr');
  const rent = party('e1', 'Rent', 'Expense Accounts', 0, 'Dr');
  accounts.push(customer, supplier, bank, rent);
  const a = (code: string) => findSystemAccount(accounts, code)!;
  const cash = a('CASH_MAIN');

  const entries: JournalEntry[] = [];
  const vouchers: Voucher[] = [];
  const movements: StockMovement[] = [];
  let n = 0;
  const day = () => `2026-${String(int(10, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}`;
  const dates: string[] = [];
  const post = (date: string, type: Voucher['voucherType'], lines: JournalLineInput[]) => {
    const id = `v${++n}`;
    dates.push(date);
    lines.forEach((l, i) => entries.push({ id: `${id}_${i}`, userId: 'u', voucherId: id, voucherNumber: id, voucherType: type, date, accountId: l.accountId, accountName: l.accountName, accountCategory: l.accountCategory, debit: l.debit, credit: l.credit } as JournalEntry));
    return id;
  };

  const openQty = int(0, 30);
  const openRate = int(10, 80);
  const product: Product = { id: 'p1', userId: 'u', name: 'Item', unit: 'Pcs', purchaseRate: openRate, saleRate: 120, openingStock: openQty, currentStock: openQty, minStock: 0 } as Product;
  if (openQty > 0) movements.push({ id: 'm0', userId: 'u', productId: 'p1', productName: 'Item', movementType: 'in', quantity: openQty, rate: openRate, voucherNumber: 'OPENING', date: '2026-10-01', notes: 'Opening Stock' } as StockMovement);
  const mv = (date: string, type: StockMovement['movementType'], quantity: number, rate: number, no: string, note = '') =>
    movements.push({ id: `m${movements.length}`, userId: 'u', productId: 'p1', productName: 'Item', movementType: type, quantity, rate, voucherNumber: no, date, notes: note } as StockMovement);

  const item = (qty: number, rate: number, taxRate: number, discount: number): VoucherLineItem => {
    const taxable = qty * rate - discount;
    const tax = r2((taxable * taxRate) / 100);
    return { productId: 'p1', name: 'Item', unit: 'Pcs', quantity: qty, rate, discountPercent: 0, discountAmount: discount, taxRateId: '', taxName: 'GST', taxRate, taxAmount: tax, taxableAmount: taxable, lineTotal: r2(taxable + tax) } as VoucherLineItem;
  };
  const byId = () => new Map([['p1', product]]);
  const add = (v: Record<string, unknown>) => vouchers.push(v as unknown as Voucher);

  const steps = Number(process.env.RANDOM_BOOK_STEPS) || int(8, 22);
  for (let i = 0; i < steps; i++) {
    const date = day();
    const kind = pick(['sale', 'sale', 'credit-sale', 'buy', 'credit-buy', 'sale-return', 'buy-return', 'receipt', 'payment', 'expense', 'stock-in', 'damage', 'contra']);
    const tax = pick([0, 0, 10, 17]);
    const stockQty = product.currentStock;
    if (kind === 'sale' || kind === 'credit-sale') {
      if (stockQty < 1) continue;
      const qty = int(1, Math.min(5, Math.floor(stockQty)));
      const it = item(qty, 120, tax, pick([0, 0, 10]));
      const total = r2(it.taxableAmount! + it.taxAmount!);
      const credit = kind === 'credit-sale';
      const lines = buildVoucherJournalLines({ voucherType: 'sales', accounts, partyAccount: credit ? customer : undefined, primaryAccount: a('SALES_MAIN'), paymentAccount: credit ? undefined : cash, subtotal: r2(qty * 120), discountAmount: it.discountAmount, taxAmount: it.taxAmount, otherCharges: 0, grandTotal: total, paidAmount: credit ? 0 : total });
      const cogs = buildCogsJournalLines({ voucherType: 'sales', items: [it], productsById: byId(), accounts });
      const id = post(date, 'sales', [...lines, ...cogs]);
      add({ id, voucherType: 'sales', voucherNumber: id, date, dueDate: date, status: credit ? 'issued' : 'paid', grandTotal: total, subtotal: r2(qty * 120), discountAmount: it.discountAmount, paidAmount: credit ? 0 : total, remainingAmount: credit ? total : 0, partyAccountId: credit ? 'c1' : undefined, items: [it] });
      mv(date, 'sale', qty, product.purchaseRate, id);
      product.currentStock = r2(stockQty - qty);
    } else if (kind === 'buy' || kind === 'credit-buy') {
      const qty = int(1, 12);
      const rate = int(20, 90);
      const it = item(qty, rate, tax, 0);
      const total = r2(it.taxableAmount! + it.taxAmount!);
      const credit = kind === 'credit-buy';
      const lines = buildVoucherJournalLines({ voucherType: 'purchase', accounts, partyAccount: credit ? supplier : undefined, primaryAccount: a('INVENTORY_MAIN'), paymentAccount: credit ? undefined : cash, subtotal: r2(qty * rate), discountAmount: 0, taxAmount: it.taxAmount, otherCharges: 0, grandTotal: total, paidAmount: credit ? 0 : total });
      const id = post(date, 'purchase', lines);
      add({ id, voucherType: 'purchase', voucherNumber: id, date, dueDate: date, status: credit ? 'issued' : 'paid', grandTotal: total, subtotal: r2(qty * rate), paidAmount: credit ? 0 : total, remainingAmount: credit ? total : 0, partyAccountId: credit ? 's1' : undefined, items: [it] });
      mv(date, 'purchase', qty, rate, id, withCostNote('Purchase', rate));
      product.purchaseRate = reviseCost(stockQty, product.purchaseRate, [{ quantity: qty, unitCost: rate }]);
      product.currentStock = r2(stockQty + qty);
    } else if (kind === 'sale-return') {
      const qty = int(1, 3);
      const it = item(qty, 120, tax, 0);
      const total = r2(it.taxableAmount! + it.taxAmount!);
      const lines = buildVoucherJournalLines({ voucherType: 'sales_return', accounts, partyAccount: customer, primaryAccount: a('SALES_MAIN'), subtotal: r2(qty * 120), discountAmount: 0, taxAmount: it.taxAmount, otherCharges: 0, grandTotal: total, paidAmount: 0 });
      const cogs = buildCogsJournalLines({ voucherType: 'sales_return', items: [it], productsById: byId(), accounts });
      const id = post(date, 'sales_return', [...lines, ...cogs]);
      add({ id, voucherType: 'sales_return', voucherNumber: id, date, status: 'issued', grandTotal: total, subtotal: r2(qty * 120), paidAmount: 0, remainingAmount: 0, partyAccountId: 'c1', items: [it] });
      mv(date, 'sales_return', qty, product.purchaseRate, id);
      product.currentStock = r2(stockQty + qty);
    } else if (kind === 'buy-return') {
      if (stockQty < 1) continue;
      const qty = int(1, Math.min(3, Math.floor(stockQty)));
      const cost = r2(qty * product.purchaseRate);
      const it = item(qty, product.purchaseRate, 0, 0);
      const lines = buildVoucherJournalLines({ voucherType: 'purchase_return', accounts, partyAccount: supplier, primaryAccount: a('INVENTORY_MAIN'), subtotal: cost, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: cost, paidAmount: 0 });
      const id = post(date, 'purchase_return', lines);
      add({ id, voucherType: 'purchase_return', voucherNumber: id, date, status: 'issued', grandTotal: cost, subtotal: cost, paidAmount: 0, remainingAmount: 0, partyAccountId: 's1', items: [it] });
      mv(date, 'purchase_return', qty, product.purchaseRate, id);
      product.currentStock = r2(stockQty - qty);
    } else if (kind === 'receipt' || kind === 'payment') {
      const amt = int(10, 800);
      const id = post(date, kind, buildVoucherJournalLines({ voucherType: kind, accounts, partyAccount: kind === 'receipt' ? customer : supplier, paymentAccount: pick([cash, bank]), subtotal: amt, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: amt, paidAmount: amt }));
      add({ id, voucherType: kind, voucherNumber: id, date, status: 'paid', grandTotal: amt, paidAmount: amt, remainingAmount: 0 });
    } else if (kind === 'expense') {
      const amt = int(10, 400);
      post(date, 'payment', buildVoucherJournalLines({ voucherType: 'payment', accounts, partyAccount: rent, paymentAccount: pick([cash, bank]), subtotal: amt, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: amt, paidAmount: amt }));
    } else if (kind === 'contra') {
      const amt = int(10, 300);
      post(date, 'contra', buildVoucherJournalLines({ voucherType: 'contra', accounts, primaryAccount: bank, paymentAccount: cash, subtotal: amt, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: amt, paidAmount: amt }));
    } else if (kind === 'stock-in') {
      const qty = int(1, 6);
      const rate = int(20, 90);
      post(date, 'journal', buildStockAdjustmentJournalLines({ deltaQty: qty, unitCost: rate, accounts, gainFrom: 'OWNER_CAPITAL' }));
      mv(date, 'in', qty, rate, 'IN', withCostNote('Stock in', rate));
      product.purchaseRate = reviseCost(stockQty, product.purchaseRate, [{ quantity: qty, unitCost: rate }]);
      product.currentStock = r2(stockQty + qty);
    } else if (kind === 'damage') {
      if (stockQty < 1) continue;
      const qty = int(1, Math.min(3, Math.floor(stockQty)));
      post(date, 'journal', buildStockAdjustmentJournalLines({ deltaQty: -qty, unitCost: product.purchaseRate, accounts }));
      mv(date, 'damaged', qty, product.purchaseRate, 'DAMAGED');
      product.currentStock = r2(stockQty - qty);
    }
  }
  return { accounts, entries, vouchers, movements, product, a, dates };
}

let checked = 0;
const problems: string[] = [];
const books = Number(process.env.RANDOM_BOOKS) || 150;
for (let seed = 1; seed <= books; seed++) {
  const b = oneBusiness(seed);
  const net = (id: string, upTo?: string) => r2(b.entries.filter((e) => e.accountId === id && (!upTo || e.date <= upTo)).reduce((s, e) => s + e.debit - e.credit, 0));
  const cat = (c: string) => r2(b.accounts.filter((x) => x.category === c).reduce((s, x) => s + net(x.id), 0));
  const ledgerProfit = r2(-cat('Income Accounts') - cat('Expense Accounts'));
  const args = { accounts: b.accounts, journalEntries: b.entries, vouchers: b.vouchers, products: [b.product], taxRates: [], stockMovements: b.movements };
  try {
    const fin = generateFinancialReports(args);
    assert.equal(fin.trialTotalDebit, fin.trialTotalCredit, 'trial balance does not balance');
    // The average cost is kept to 2 decimals, so stock valued from quantities can differ from the ledger by cents.
    assert.ok(Math.abs(fin.netProfit - ledgerProfit) <= Math.max(0.5, b.entries.length * 0.02), `net profit ${fin.netProfit} vs ledger ${ledgerProfit}`);
    const bs = buildBalanceSheet(args);
    assert.equal(bs.difference, 0, `balance sheet difference ${bs.difference}`);
    const bsProfit = bs.equity.flatMap((g) => g.lines).find((l) => /Net (Profit|Loss)/.test(l.name))?.amount ?? 0;
    assert.equal(bsProfit, fin.netProfit, 'balance sheet profit differs from the profit and loss profit');
    // Stock value: the reports and the ledger agree to within rounding of the average cost (1 per transaction).
    const tol = Math.max(1, b.entries.length * 0.05);
    assert.ok(Math.abs(fin.closingStockValue - r2(b.product.currentStock * b.product.purchaseRate)) <= tol, `stock value ${fin.closingStockValue} vs ${r2(b.product.currentStock * b.product.purchaseRate)}`);
    for (const d of [b.dates[Math.floor(b.dates.length / 3)], b.dates[Math.floor(b.dates.length / 2)]].filter(Boolean)) {
      const early = buildBalanceSheet({ ...args, journalEntries: b.entries.filter((e) => e.date <= d), asOf: d });
      assert.equal(early.difference, 0, `balance sheet on ${d}: difference ${early.difference}`);
    }
    checked++;
  } catch (e) {
    problems.push(`seed ${seed}: ${(e as Error).message.split('\n')[0]}`);
  }
}
if (problems.length) {
  console.log(problems.slice(0, 12).join('\n'));
  console.log(`FAILED: ${problems.length} of ${books} books`);
  process.exit(1);
}
console.log(`randomBooks: ${checked} random books, all reports agree with the ledger`);
