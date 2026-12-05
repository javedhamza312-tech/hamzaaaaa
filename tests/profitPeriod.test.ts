/**
 * Profit & Loss for a chosen period counts only that period, with its own opening and closing stock.
 * Run: npx tsx tests/profitPeriod.test.ts
 */
import assert from 'node:assert/strict';
import { generateFinancialReports } from '../src/lib/accountingEngine.ts';
import { productsAsOf } from '../src/lib/stockAsOf.ts';
import { buildProfitAndLoss, buildTradingAccount, statementRows } from '../src/lib/statements.ts';
import type { Account, AccountCategory, JournalEntry, Product, StockMovement } from '../src/types/accounting.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const account = (id: string, category: AccountCategory, systemCode?: string, openingBalance = 0) =>
  ({ id, name: id, category, systemCode, openingBalance, openingType: 'Dr', isActive: true }) as Account;
const accounts = [
  account('cash', 'Cash-in-hand', 'CASH_MAIN', 5000),
  account('sales', 'Income Accounts', 'SALES_MAIN'),
  account('inventory', 'Assets', 'INVENTORY_MAIN'),
  account('cogs', 'Expense Accounts', 'COST_OF_GOODS_SOLD'),
  account('rent', 'Expense Accounts'),
  account('purchase', 'Expense Accounts', 'PURCHASE_MAIN'),
];
let n = 0;
const entry = (date: string, dr: string, cr: string, amount: number) =>
  [
    { id: `e${n++}`, date, accountId: dr, debit: amount, credit: 0 },
    { id: `e${n++}`, date, accountId: cr, debit: 0, credit: amount },
  ] as JournalEntry[];
const move = (date: string, movementType: string, quantity: number, rate: number, extra: Partial<StockMovement> = {}) =>
  ({ id: `m${n++}`, productId: 'p', date, movementType, quantity, rate, voucherNumber: 'V', notes: '', ...extra }) as StockMovement;

// 10 opening @50. June: buy 10 @70 (average 60), sell 5. July: sell 5, pay rent.
const product = { id: 'p', name: 'Item', openingStock: 10, currentStock: 10, purchaseRate: 60 } as Product;
const movements = [
  move('2026-05-01', 'in', 10, 50, { voucherNumber: 'OPENING' }),
  move('2026-06-05', 'purchase', 10, 70, { voucherId: 'b1', notes: 'Bill | cost 70' }),
  move('2026-06-20', 'sale', 5, 100),
  move('2026-07-10', 'sale', 5, 100),
];
const journal = [
  ...entry('2026-06-05', 'inventory', 'cash', 700),
  ...entry('2026-06-20', 'cash', 'sales', 500),
  ...entry('2026-06-20', 'cogs', 'inventory', 300),
  ...entry('2026-07-10', 'cash', 'sales', 500),
  ...entry('2026-07-10', 'cogs', 'inventory', 300),
  ...entry('2026-07-15', 'rent', 'cash', 80),
];
const report = (dateFrom?: string, dateTo?: string) =>
  generateFinancialReports({ accounts, journalEntries: journal, vouchers: [], products: [product], taxRates: [], stockMovements: movements, dateFrom, dateTo });

test('stock and average cost are rewound to the date', () => {
  const [before] = productsAsOf([product], movements, '2026-05-31').products;
  assert.equal(before.currentStock, 10);
  assert.equal(before.purchaseRate, 50);
});
test('June and July each count only their own entries', () => {
  const june = report('2026-06-01', '2026-06-30');
  const july = report('2026-07-01', '2026-07-31');
  assert.equal(june.netSales, 500);
  assert.equal(june.netProfit, 200);
  assert.equal(july.netSales, 500);
  assert.equal(july.operatingExpenses, 80);
  assert.equal(july.netProfit, 120);
  assert.equal(june.netProfit + july.netProfit, report().netProfit);
});
test('a period shows the stock it opened and closed with', () => {
  const july = report('2026-07-01', '2026-07-31');
  assert.equal(july.openingStockValue, 900); // 15 units @60
  assert.equal(july.closingStockValue, 600);
  assert.equal(report('2026-06-01', '2026-06-30').openingStockValue, 500);
});
test('a cancelled purchase gives its cost back when rewinding', () => {
  const cancelled = [
    ...movements.slice(0, 1),
    move('2026-06-05', 'in', 10, 70, { voucherId: 'b2', notes: 'Bill | cost 70' }),
    move('2026-06-06', 'out', 10, 70, { voucherId: 'b2', notes: 'Cancelled #B2: wrong' }),
  ];
  const [after] = productsAsOf([{ ...product, currentStock: 10, purchaseRate: 50 }], cancelled, '2026-06-05').products;
  assert.equal(after.currentStock, 20);
  assert.equal(after.purchaseRate, 60);
});
test('purchase-account (periodic) books also split by period', () => {
  const periodic = [...entry('2026-06-05', 'purchase', 'cash', 700), ...entry('2026-06-20', 'cash', 'sales', 500), ...entry('2026-07-10', 'cash', 'sales', 500)];
  const run = (dateFrom?: string, dateTo?: string) =>
    generateFinancialReports({ accounts, journalEntries: periodic, vouchers: [], products: [product], taxRates: [], stockMovements: movements, dateFrom, dateTo });
  assert.equal(run('2026-06-01', '2026-06-30').netProfit + run('2026-07-01', '2026-07-31').netProfit, run().netProfit);
});
test('the Profit & Loss and Trading Account statements add up', () => {
  for (const [from, to] of [['2026-06-01', '2026-06-30'], ['2026-07-01', '2026-07-31'], [undefined, undefined]]) {
    const fin = report(from, to);
    const pl = buildProfitAndLoss(fin, { accounts, journalEntries: journal, dateFrom: from, dateTo: to });
    const total = (title: string) => pl.sections.find((s) => s.title === title)!.total!.amount;
    const gross = total('Sales') - total('Cost of Sales');
    assert.equal(gross, fin.grossProfit);
    assert.equal(gross + total('Other Income') - total('Operating Expenses'), pl.result.amount);
    assert.equal(pl.result.amount, fin.netProfit);
    for (const title of ['Other Income', 'Operating Expenses']) {
      const section = pl.sections.find((s) => s.title === title)!;
      assert.equal(section.lines.reduce((sum, l) => sum + l.amount, 0), section.total!.amount);
    }
    assert.equal(buildTradingAccount(fin).result.amount, fin.grossProfit);
    assert.equal(statementRows(pl, String).at(-1)![2], String(fin.netProfit));
  }
});
console.log(`\n${passed} tests passed`);
