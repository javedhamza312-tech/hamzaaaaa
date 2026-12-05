/**
 * Balance Sheet grouping and totals.
 * Run: npx tsx tests/balanceSheet.test.ts
 */
import assert from 'node:assert/strict';
import { buildBalanceSheet } from '../src/lib/balanceSheet.ts';
import type { Account, AccountCategory, JournalEntry, Product, StockMovement } from '../src/types/accounting.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function account(id: string, category: AccountCategory, openingBalance = 0, openingType: 'Dr' | 'Cr' = 'Dr', systemCode?: string): Account {
  return { id, userId: 'u', businessId: 'b', name: id, category, openingBalance, openingType, systemCode, isActive: true } as Account;
}

const accounts = [
  account('cash', 'Cash-in-hand', 1000),
  account('customer', 'Customers'),
  account('supplier', 'Suppliers', 0, 'Cr'),
  account('capital', 'Capital Accounts', 400, 'Cr'),
  account('sales', 'Income Accounts', 0, 'Cr', 'SALES_MAIN'),
  account('inventory', 'Assets', 0, 'Dr', 'INVENTORY_MAIN'),
  account('cogs', 'Expense Accounts', 0, 'Dr', 'COST_OF_GOODS_SOLD'),
  account('rent', 'Expense Accounts'),
];

let n = 0;
function entry(date: string, dr: string, cr: string, amount: number): JournalEntry[] {
  return [
    { id: `e${n++}`, date, accountId: dr, debit: amount, credit: 0 },
    { id: `e${n++}`, date, accountId: cr, debit: 0, credit: amount },
  ] as JournalEntry[];
}

// 10 units of opening stock at 50; 4 more bought in June; 6 sold in July.
const product = { id: 'p', name: 'Item', category: 'General', openingStock: 10, currentStock: 8, purchaseRate: 50 } as Product;
const move = (date: string, movementType: string, quantity: number, voucherNumber = 'V') =>
  ({ id: `m${n++}`, productId: 'p', date, movementType, quantity, rate: 50, voucherNumber }) as StockMovement;
const stockMovements = [
  move('2026-08-01', 'in', 10, 'OPENING'),
  move('2026-06-10', 'purchase', 4),
  move('2026-07-10', 'sale', 6),
];
const journalEntries = [
  ...entry('2026-06-10', 'inventory', 'supplier', 200),
  ...entry('2026-07-10', 'customer', 'sales', 600),
  ...entry('2026-07-10', 'cogs', 'inventory', 300),
  ...entry('2026-07-15', 'rent', 'cash', 100),
];

const build = (asOf?: string, entries = journalEntries, accts = accounts) =>
  buildBalanceSheet({ accounts: accts, journalEntries: entries, vouchers: [], products: [product], taxRates: [], stockMovements, asOf });
const groupTotal = (sheet: ReturnType<typeof build>, key: string) =>
  [...sheet.assets, ...sheet.liabilities, ...sheet.equity].find((g) => g.key === key)?.total || 0;

test('balances, with opening cash, capital and stock explained by Opening Balance Equity', () => {
  const s = build();
  assert.equal(s.difference, 0);
  assert.equal(groupTotal(s, 'cash'), 900);
  assert.equal(groupTotal(s, 'receivables'), 600);
  assert.equal(groupTotal(s, 'stock'), 400);
  assert.equal(groupTotal(s, 'payables'), 200);
  assert.equal(groupTotal(s, 'capital'), 400);
  assert.equal(groupTotal(s, 'profit'), 200); // 600 sales - 300 cost - 100 rent
  assert.equal(groupTotal(s, 'opening'), 1100); // 1000 cash + 500 stock - 400 capital
  assert.equal(s.totalAssets, 1900);
  assert.equal(s.totalLiabilitiesAndEquity, 1900);
});

test('as on an earlier date: later sales and stock movements are left out', () => {
  const s = build('2026-06-30');
  assert.equal(s.difference, 0);
  assert.equal(groupTotal(s, 'stock'), 700); // 14 units
  assert.equal(groupTotal(s, 'cash'), 1000);
  assert.equal(groupTotal(s, 'receivables'), 0);
  assert.equal(groupTotal(s, 'profit'), 0);
});

test('advances are shown on the opposite side', () => {
  const s = build(undefined, [...journalEntries, ...entry('2026-07-20', 'cash', 'customer', 900), ...entry('2026-07-21', 'supplier', 'cash', 250)]);
  assert.equal(s.difference, 0);
  assert.equal(groupTotal(s, 'receivables'), 0);
  assert.equal(groupTotal(s, 'customerAdvances'), 300);
  assert.equal(groupTotal(s, 'payables'), 0);
  assert.equal(groupTotal(s, 'supplierAdvances'), 50);
});

test('an entry with one side missing is reported as a difference, not hidden', () => {
  const s = build(undefined, [...journalEntries, { id: 'x', date: '2026-07-22', accountId: 'cash', debit: 75, credit: 0 } as JournalEntry]);
  assert.equal(s.difference, 75);
});

console.log(`\n${passed} tests passed`);
