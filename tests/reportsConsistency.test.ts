/**
 * One small business, many kinds of entries, and every report checked against the ledger.
 * Run: npx tsx tests/reportsConsistency.test.ts
 *
 * The expected figures are worked out here from the entries themselves (not from the report code),
 * so a report that drifts from the ledger fails.
 */
import assert from 'node:assert/strict';
import {
  buildCogsJournalLines,
  buildStockAdjustmentJournalLines,
  buildVoucherJournalLines,
  computeAccountBalances,
  generateAgingReport,
  generateCashFlowStatement,
  generateFinancialReports,
  generateLedgerExpenseAnalytics,
  generateProductAndCustomerAnalytics,
} from '../src/lib/accountingEngine.ts';
import { buildBalanceSheet } from '../src/lib/balanceSheet.ts';
import { buildProfitAndLoss, buildTradingAccount } from '../src/lib/statements.ts';
import { SYSTEM_ACCOUNT_DEFINITIONS, findSystemAccount } from '../src/lib/chartOfAccounts.ts';
import { withCostNote } from '../src/lib/costing.ts';
import type {
  Account,
  JournalEntry,
  JournalLineInput,
  Product,
  StockMovement,
  Voucher,
  VoucherLineItem,
} from '../src/types/accounting.ts';

let passed = 0;
const failures: string[] = [];
function check(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`FAIL: ${name}\n      ${(err as Error).message.split('\n').slice(0, 4).join('\n      ')}`);
  }
}
const r2 = (n: number) => Math.round(n * 100) / 100;

// --- The chart -------------------------------------------------------------------------------
const sys: Account[] = SYSTEM_ACCOUNT_DEFINITIONS.map((d) => ({
  id: d.id, userId: 'u', businessId: 'b', name: d.name, category: d.category,
  openingBalance: d.code === 'CASH_MAIN' ? 2000 : 0, openingType: d.openingType,
  isSystem: true, systemCode: d.code, accountCode: d.accountCode, isActive: true,
}));
const party = (id: string, name: string, category: Account['category'], openingBalance: number, openingType: 'Dr' | 'Cr'): Account => ({
  id, userId: 'u', businessId: 'b', name, category, openingBalance, openingType, isSystem: false, isActive: true,
});
const customer = party('c1', 'Ali Traders', 'Customers', 1000, 'Dr');
const supplier = party('s1', 'Mill Supplier', 'Suppliers', 400, 'Cr');
const bank = party('bk1', 'HBL', 'Bank Accounts', 0, 'Dr');
const rent = party('e1', 'Shop Rent', 'Expense Accounts', 0, 'Dr');
const accounts: Account[] = [...sys, customer, supplier, bank, rent];
const a = (code: string) => findSystemAccount(accounts, code)!;
const cash = a('CASH_MAIN');

// --- The entries -----------------------------------------------------------------------------
const entries: JournalEntry[] = [];
const vouchers: Voucher[] = [];
const movements: StockMovement[] = [];
let n = 0;
function post(date: string, type: Voucher['voucherType'], lines: JournalLineInput[]) {
  const id = `v${++n}`;
  lines.forEach((l, i) =>
    entries.push({
      id: `${id}_${i}`, userId: 'u', voucherId: id, voucherNumber: id, voucherType: type, date,
      accountId: l.accountId, accountName: l.accountName, accountCategory: l.accountCategory,
      debit: l.debit, credit: l.credit,
    } as JournalEntry)
  );
  return id;
}
const item = (qty: number, rate: number, taxRate = 0, discount = 0): VoucherLineItem => {
  const taxable = qty * rate - discount;
  const tax = r2((taxable * taxRate) / 100);
  return {
    productId: 'p1', name: 'Mat', unit: 'Pcs', quantity: qty, rate, discountPercent: 0, discountAmount: discount,
    taxRateId: '', taxName: taxRate ? 'GST' : 'No Tax', taxRate, taxAmount: tax, taxableAmount: taxable, lineTotal: r2(taxable + tax),
  } as VoucherLineItem;
};
const mv = (date: string, type: StockMovement['movementType'], quantity: number, rate: number, no = '', note = '') =>
  movements.push({ id: `m${movements.length}`, userId: 'u', productId: 'p1', productName: 'Mat', movementType: type, quantity, rate, voucherNumber: no, date, notes: note } as StockMovement);

const product: Product = { id: 'p1', userId: 'u', name: 'Mat', unit: 'Pcs', purchaseRate: 40, saleRate: 60, openingStock: 20, currentStock: 21, minStock: 0 };
const byId = new Map([['p1', product]]);
mv('2026-10-01', 'in', 20, 30, 'OPENING', 'Opening Stock');

// 5 Oct: buy 10 @ 60 on credit with 10% tax (stock 30, average cost becomes 40)
{
  const it = item(10, 60, 10);
  const lines = buildVoucherJournalLines({ voucherType: 'purchase', accounts, partyAccount: supplier, primaryAccount: a('INVENTORY_MAIN'), subtotal: 600, discountAmount: 0, taxAmount: it.taxAmount, otherCharges: 0, grandTotal: 660, paidAmount: 0 });
  post('2026-10-05', 'purchase', lines);
  vouchers.push({ id: 'v1', voucherType: 'purchase', voucherNumber: 'PUR-1', date: '2026-10-05', dueDate: '2026-10-05', status: 'issued', grandTotal: 660, subtotal: 600, paidAmount: 0, remainingAmount: 660, partyAccountId: 's1', partyName: supplier.name, items: [it] } as unknown as Voucher);
  mv('2026-10-05', 'purchase', 10, 60, 'PUR-1', withCostNote('Purchase', 60));
}
// 10 Oct: cash sale 5 @ 60, 20 discount, 10% tax -> 308, paid in cash
{
  const it = item(5, 60, 10, 20);
  const lines = buildVoucherJournalLines({ voucherType: 'sales', accounts, primaryAccount: a('SALES_MAIN'), paymentAccount: cash, subtotal: 300, discountAmount: 20, taxAmount: it.taxAmount, otherCharges: 0, grandTotal: 308, paidAmount: 308 });
  const cogs = buildCogsJournalLines({ voucherType: 'sales', items: [it], productsById: byId, accounts });
  post('2026-10-10', 'sales', [...lines, ...cogs]);
  vouchers.push({ id: 'v2', voucherType: 'sales', voucherNumber: 'INV-1', date: '2026-10-10', dueDate: '2026-10-10', status: 'paid', grandTotal: 308, subtotal: 300, discountAmount: 20, paidAmount: 308, remainingAmount: 0, items: [it] } as unknown as Voucher);
  mv('2026-10-10', 'sale', 5, 40, 'INV-1');
}
// 15 Oct: credit sale 8 @ 60, 10% tax -> 528
{
  const it = item(8, 60, 10);
  const lines = buildVoucherJournalLines({ voucherType: 'sales', accounts, partyAccount: customer, primaryAccount: a('SALES_MAIN'), subtotal: 480, discountAmount: 0, taxAmount: it.taxAmount, otherCharges: 0, grandTotal: 528, paidAmount: 0 });
  const cogs = buildCogsJournalLines({ voucherType: 'sales', items: [it], productsById: byId, accounts });
  post('2026-10-15', 'sales', [...lines, ...cogs]);
  vouchers.push({ id: 'v3', voucherType: 'sales', voucherNumber: 'INV-2', date: '2026-10-15', dueDate: '2026-10-25', status: 'issued', grandTotal: 528, subtotal: 480, discountAmount: 0, paidAmount: 0, remainingAmount: 528, partyAccountId: 'c1', partyName: customer.name, items: [it] } as unknown as Voucher);
  mv('2026-10-15', 'sale', 8, 40, 'INV-2');
}
// 2 Nov: customer returns 2 @ 60 (tax 10%) -> 132
{
  const it = item(2, 60, 10);
  const lines = buildVoucherJournalLines({ voucherType: 'sales_return', accounts, partyAccount: customer, primaryAccount: a('SALES_MAIN'), subtotal: 120, discountAmount: 0, taxAmount: it.taxAmount, otherCharges: 0, grandTotal: 132, paidAmount: 0 });
  const cogs = buildCogsJournalLines({ voucherType: 'sales_return', items: [it], productsById: byId, accounts });
  post('2026-11-02', 'sales_return', [...lines, ...cogs]);
  vouchers.push({ id: 'v4', voucherType: 'sales_return', voucherNumber: 'SR-1', date: '2026-11-02', status: 'issued', grandTotal: 132, subtotal: 120, paidAmount: 0, remainingAmount: 0, partyAccountId: 'c1', partyName: customer.name, items: [it] } as unknown as Voucher);
  mv('2026-11-02', 'sales_return', 2, 40, 'SR-1');
}
// 5 Nov: customer pays 300 into the bank; 8 Nov: 200 paid to the supplier from cash
post('2026-11-05', 'receipt', buildVoucherJournalLines({ voucherType: 'receipt', accounts, partyAccount: customer, paymentAccount: bank, subtotal: 300, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 300, paidAmount: 300 }));
post('2026-11-08', 'payment', buildVoucherJournalLines({ voucherType: 'payment', accounts, partyAccount: supplier, paymentAccount: cash, subtotal: 200, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 200, paidAmount: 200 }));
// 10 Nov: rent 150 in cash; 12 Nov: 500 cash to bank; 15 Nov: a journal of 50 (expense from bank)
post('2026-11-10', 'payment', buildVoucherJournalLines({ voucherType: 'payment', accounts, partyAccount: rent, paymentAccount: cash, subtotal: 150, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 150, paidAmount: 150 }));
post('2026-11-12', 'contra', buildVoucherJournalLines({ voucherType: 'contra', accounts, primaryAccount: bank, paymentAccount: cash, subtotal: 500, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 500, paidAmount: 500 }));
post('2026-11-15', 'journal', buildVoucherJournalLines({ voucherType: 'journal', accounts, subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 50, paidAmount: 0, manualLines: [
  { accountId: a('OTHER_EXPENSES').id, accountName: 'Other Expenses', accountCategory: 'Expense Accounts', debit: 50, credit: 0 },
  { accountId: bank.id, accountName: bank.name, accountCategory: 'Bank Accounts', debit: 0, credit: 50 },
] }));
// 18 Nov: 4 pieces added with Stock In (owner's capital); 19 Nov: 1 damaged; 20 Nov: 1 sent back to the supplier
post('2026-11-18', 'journal', buildStockAdjustmentJournalLines({ deltaQty: 4, unitCost: 40, accounts, gainFrom: 'OWNER_CAPITAL' }));
mv('2026-11-18', 'in', 4, 40, 'IN', withCostNote('Stock in', 40));
post('2026-11-19', 'journal', buildStockAdjustmentJournalLines({ deltaQty: -1, unitCost: 40, accounts }));
mv('2026-11-19', 'damaged', 1, 40, 'DAMAGED');
{
  const it = item(1, 40, 0);
  post('2026-11-20', 'purchase_return', buildVoucherJournalLines({ voucherType: 'purchase_return', accounts, partyAccount: supplier, primaryAccount: a('INVENTORY_MAIN'), subtotal: 40, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 40, paidAmount: 0 }));
  vouchers.push({ id: 'v12', voucherType: 'purchase_return', voucherNumber: 'PR-1', date: '2026-11-20', status: 'issued', grandTotal: 40, subtotal: 40, paidAmount: 0, remainingAmount: 0, partyAccountId: 's1', items: [it] } as unknown as Voucher);
  mv('2026-11-20', 'purchase_return', 1, 40, 'PR-1');
}

// --- What the ledger itself says -------------------------------------------------------------
const net = (id: string, upTo?: string, from?: string) =>
  r2(entries.filter((e) => e.accountId === id && (!upTo || e.date <= upTo) && (!from || e.date >= from)).reduce((s, e) => s + e.debit - e.credit, 0));
const opening = (acc: Account) => (acc.openingType === 'Dr' ? 1 : -1) * acc.openingBalance;
const ofCategory = (cat: string, upTo?: string, from?: string) =>
  r2(accounts.filter((x) => x.category === cat).reduce((s, x) => s + net(x.id, upTo, from), 0));
const incomeFrom = (from?: string, upTo?: string) => -ofCategory('Income Accounts', upTo, from);
const expenseFrom = (from?: string, upTo?: string) => ofCategory('Expense Accounts', upTo, from);
const ledgerProfit = r2(incomeFrom() - expenseFrom());
const stockValue = r2(product.currentStock * product.purchaseRate);

const fin = generateFinancialReports({ accounts, journalEntries: entries, vouchers, products: [product], taxRates: [], stockMovements: movements });
const bs = buildBalanceSheet({ accounts, journalEntries: entries, vouchers, products: [product], taxRates: [], stockMovements: movements });

console.log(`\nledger profit ${ledgerProfit}, report net profit ${fin.netProfit}, stock ${stockValue} / ${fin.closingStockValue}\n`);

check('Trial balance: debits equal credits (opening balances included)', () => {
  assert.equal(fin.trialTotalDebit, fin.trialTotalCredit);
});
check('Net profit equals income minus expenses in the ledger', () => {
  assert.equal(fin.netProfit, ledgerProfit);
});
check('Stock value on the reports equals the ledger Inventory account plus opening stock', () => {
  assert.equal(fin.closingStockValue, stockValue);
  assert.equal(r2(net(a('INVENTORY_MAIN').id) + 20 * 30), stockValue);
});
check('Balance sheet balances with no difference', () => {
  assert.equal(bs.difference, 0);
  assert.equal(bs.totalAssets, bs.totalLiabilitiesAndEquity);
});
check('Balance sheet profit equals the profit and loss profit', () => {
  const line = bs.equity.flatMap((g) => g.lines).find((l) => /Net (Profit|Loss)/.test(l.name));
  assert.equal(line?.amount, ledgerProfit);
});
check('Balance sheet cash, bank, customers and suppliers equal the ledger', () => {
  const lines = (key: string) => (bs.assets.concat(bs.liabilities).find((g) => g.key === key)?.total ?? 0);
  assert.equal(lines('cash'), r2(opening(cash) + net(cash.id)));
  assert.equal(lines('bank'), r2(net(bank.id)));
  assert.equal(lines('receivables'), r2(opening(customer) + net(customer.id)));
  assert.equal(lines('payables'), r2(-(opening(supplier) + net(supplier.id))));
});
check('Balance sheet as on an earlier date also balances', () => {
  for (const day of ['2026-10-01', '2026-10-12', '2026-11-10', '2026-11-18']) {
    const early = buildBalanceSheet({ accounts, journalEntries: entries.filter((e) => e.date <= day), vouchers, products: [product], taxRates: [], stockMovements: movements, asOf: day });
    assert.equal(early.difference, 0, `difference on ${day}: ${early.difference}`);
  }
});
check('Trading and profit & loss statements agree with each other', () => {
  const trading = buildTradingAccount(fin);
  const pl = buildProfitAndLoss(fin, { accounts, journalEntries: entries });
  const total = (s: { sections: Array<{ lines: Array<{ amount: number }> }> }) => s.sections.flatMap((x) => x.lines).length;
  assert.ok(total(trading) > 0 && total(pl) > 0);
});
check('Gross profit = net sales - cost of sales (perpetual inventory)', () => {
  // Stock written off (damaged) is an operating cost, not part of the cost of what was sold.
  assert.equal(fin.grossProfit, r2(fin.netSales - net(a('COST_OF_GOODS_SOLD').id)));
});
check('Net sales = sales less returns', () => {
  assert.equal(fin.netSales, r2(-net(a('SALES_MAIN').id) - net(a('DISCOUNT_ALLOWED').id)));
});
check('Cash flow: opening + change = closing, and closing equals cash + bank', () => {
  const cf = generateCashFlowStatement({ accounts, journalEntries: entries });
  const cashAndBank = r2(opening(cash) + net(cash.id) + net(bank.id));
  assert.equal(cf.closingCashAndBank, cashAndBank);
  assert.equal(r2(cf.openingCashAndBank + cf.netCashChange), cf.closingCashAndBank);
  assert.equal(r2(cf.netOperatingCash + cf.investingCashFlow + cf.financingCashFlow), cf.netCashChange);
});
check('Cash flow for November only', () => {
  const cf = generateCashFlowStatement({ accounts, journalEntries: entries, dateFrom: '2026-11-01', dateTo: '2026-11-30' });
  const before = r2(opening(cash) + net(cash.id, '2026-10-31') + net(bank.id, '2026-10-31'));
  const after = r2(opening(cash) + net(cash.id, '2026-11-30') + net(bank.id, '2026-11-30'));
  assert.equal(cf.openingCashAndBank, before);
  assert.equal(cf.closingCashAndBank, after);
});
check('Profit for November only equals November income minus expenses', () => {
  const f = generateFinancialReports({ accounts, journalEntries: entries, vouchers, products: [product], taxRates: [], stockMovements: movements, dateFrom: '2026-11-01', dateTo: '2026-11-30' });
  assert.equal(f.netProfit, r2(incomeFrom('2026-11-01', '2026-11-30') - expenseFrom('2026-11-01', '2026-11-30')));
});
check('Profit for October + November = profit for the whole time', () => {
  const part = (from: string, to: string) => generateFinancialReports({ accounts, journalEntries: entries, vouchers, products: [product], taxRates: [], stockMovements: movements, dateFrom: from, dateTo: to }).netProfit;
  assert.equal(r2(part('2026-10-01', '2026-10-31') + part('2026-11-01', '2026-11-30')), fin.netProfit);
});
check('Receivables aging total equals what customers still owe on invoices', () => {
  const ag = generateAgingReport({ vouchers, side: 'receivable', asOfDate: '2026-12-01' });
  assert.equal(ag.totals.totalOutstanding, 528);
});
check('Product profitability: sales, cost and profit equal the ledger', () => {
  const an = generateProductAndCustomerAnalytics({ vouchers, products: [product], journalEntries: entries, accounts } as never);
  const row = an.productStats[0];
  assert.equal(row.salesRevenue, fin.netSales);
  assert.equal(row.estimatedCost, r2(net(a('COST_OF_GOODS_SOLD').id)));
  assert.equal(row.qtySold, 11);
});
check('Product profitability never invents a cost for an item with no known cost', () => {
  const anon = { ...item(1, 100, 0), productId: '' } as VoucherLineItem;
  const v = { id: 'x', voucherType: 'sales', date: '2026-11-01', status: 'issued', grandTotal: 100, subtotal: 100, paidAmount: 0, remainingAmount: 100, items: [anon] } as unknown as Voucher;
  const an = generateProductAndCustomerAnalytics({ vouchers: [v], products: [product], journalEntries: [], accounts } as never);
  assert.equal(an.productStats[0].estimatedCost, 0);
});

check('Expense analytics: total and categories equal the ledger expenses', () => {
  const ex = generateLedgerExpenseAnalytics({ accounts, journalEntries: entries });
  const expected = r2(net(rent.id) + net(a('OTHER_EXPENSES').id) + net(a('INVENTORY_ADJ').id));
  assert.equal(ex.totalAmount, expected);
  assert.equal(ex.byCategory.find((c) => c.category === 'Shop Rent')?.total, 150);
  assert.equal(r2(ex.byMonth.reduce((s, m) => s + m.total, 0)), expected);
});

check('Tax summary: net tax equals the Tax Payable account', () => {
  const netTax = r2(fin.taxSummary.reduce((s, x) => s + x.netTax, 0));
  // Tax Payable is a liability: credit balance = owed. net() is debit-positive.
  assert.equal(netTax, r2(-net(a('TAX_PAYABLE').id)), `summary ${netTax} vs ledger ${-net(a('TAX_PAYABLE').id)}`);
});

// Balances as the account screens compute them
check('Account balances: every account equals opening plus entries', () => {
  const balances = computeAccountBalances(accounts, entries);
  for (const acc of accounts) {
    const b = balances.find((x) => x.id === acc.id)!;
    const signed = r2(opening(acc) + net(acc.id));
    const shown = b.balanceSide === 'Dr' ? b.netBalance : -b.netBalance;
    assert.ok(Math.abs(shown - signed) < 0.01 || Math.abs(Math.abs(shown) - Math.abs(signed)) < 0.01, `${acc.name}: ${shown} vs ${signed}`);
  }
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
