/** A product with opening stock and one sale: the trial balance must show the stock as a debit, not a credit. */
import assert from 'node:assert/strict';
import { buildCogsJournalLines, buildVoucherJournalLines, generateFinancialReports } from '../src/lib/accountingEngine.ts';
import { SYSTEM_ACCOUNT_DEFINITIONS, findSystemAccount } from '../src/lib/chartOfAccounts.ts';
import type { Account, JournalEntry, Product, StockMovement, VoucherLineItem } from '../src/types/accounting.ts';

const accounts: Account[] = SYSTEM_ACCOUNT_DEFINITIONS.map((d) => ({
  id: d.id, userId: 'u', businessId: 'b', name: d.name, category: d.category, openingBalance: 0, openingType: d.openingType,
  isSystem: true, systemCode: d.code, accountCode: d.accountCode, isActive: true,
}));
const a = (c: string) => findSystemAccount(accounts, c)!;
const product = { id: 'p1', userId: 'u', name: 'Mat', unit: 'Pcs', purchaseRate: 400, saleRate: 900, openingStock: 50, currentStock: 49, minStock: 0 } as Product;
const movements = [{ id: 'm0', userId: 'u', productId: 'p1', productName: 'Mat', movementType: 'in', quantity: 50, rate: 400, voucherNumber: 'OPENING', date: '2026-12-01', notes: 'Opening Stock' }] as StockMovement[];
const item = { productId: 'p1', name: 'Mat', unit: 'Pcs', quantity: 1, rate: 900, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, taxableAmount: 900, lineTotal: 900 } as VoucherLineItem;
const lines = [
  ...buildVoucherJournalLines({ voucherType: 'sales', accounts, primaryAccount: a('SALES_MAIN'), paymentAccount: a('CASH_MAIN'), subtotal: 900, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 900, paidAmount: 900 }),
  ...buildCogsJournalLines({ voucherType: 'sales', items: [item], productsById: new Map([['p1', product]]), accounts }),
];
const entries = lines.map((l, i) => ({ id: `j${i}`, userId: 'u', voucherId: 'v1', voucherNumber: 'INV-1', voucherType: 'sales', date: '2026-12-02', ...l })) as unknown as JournalEntry[];

const fin = generateFinancialReports({ accounts, journalEntries: entries, vouchers: [], products: [product], taxRates: [], stockMovements: movements });
const row = (name: string) => fin.trialBalance.find((r) => r.accountName === name);

assert.equal(fin.trialTotalDebit, fin.trialTotalCredit, 'trial balance must balance');
assert.equal(row('Inventory / Stock')?.debit, 19600, 'inventory = 50 x 400 opening - 1 x 400 sold');
assert.equal(row('Inventory / Stock')?.credit, 0);
assert.equal(row('Opening Balance Equity')?.credit, 20000, 'the opening stock sits in opening balance equity');
assert.equal(fin.netProfit, 500);
console.log('trial balance with opening stock: all checks passed');
