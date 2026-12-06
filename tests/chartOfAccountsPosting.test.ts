/**
 * Chart of Accounts + Sales/Purchase posting regression suite.
 * Run: npx tsx tests/chartOfAccountsPosting.test.ts
 *
 * Pure-function tests (no Firestore). They pin down the accounting behaviour that the
 * Firestore transaction in postVoucher() persists.
 */
import assert from 'node:assert/strict';
import {
  buildCogsJournalLines,
  buildStockAdjustmentJournalLines,
  computeAvailablePartyCredit,
  computeWarehouseStock,
  defaultWarehouseName,
  addDaysToIsoDate,
  dueRecurringDates,
  recurringOccurrenceDate,
  computeCashClosing,
  buildCashClosingLines,
  formatDateDisplay,
  parsePaymentTermsDays,
  buildVoucherJournalLines,
  computeReportPeriod,
  generateCashFlowStatement,
  generateFinancialReports,
} from '../src/lib/accountingEngine.ts';
import { buildInvoiceHistory } from '../src/lib/invoiceHistory.ts';
import {
  SYSTEM_ACCOUNT_DEFINITIONS,
  findSystemAccount,
  isEligiblePurchaseAccount,
  isEligibleSalesAccount,
  planChartOfAccountsRepair,
} from '../src/lib/chartOfAccounts.ts';
import type { Account, JournalEntry, JournalLineInput, Product, Voucher } from '../src/types/accounting.ts';
import { code128Widths, canEncodeBarcode, generateProductCode } from '../src/lib/barcode.ts';
import { buildSalesTaxRegister } from '../src/lib/salesTax.ts';
import { parseImportTable } from '../src/lib/importData.ts';
import { parseNumericString, sanitizeNumericInput } from '../src/components/NumericInput.tsx';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Fixtures — a "separate test business" built from the canonical system chart
// ---------------------------------------------------------------------------
const BIZ = 'biz_test';
function sysAccounts(exclude: string[] = []): Account[] {
  return SYSTEM_ACCOUNT_DEFINITIONS.filter((d) => !exclude.includes(d.code)).map((d) => ({
    id: d.id,
    userId: 'u_test',
    businessId: BIZ,
    name: d.name,
    category: d.category,
    openingBalance: 0,
    openingType: d.openingType,
    isSystem: true,
    systemCode: d.code,
    accountCode: d.accountCode,
    isActive: true,
  }));
}
const supplier: Account = {
  id: 'acc_supplier_1', userId: 'u_test', businessId: BIZ, name: 'Test Supplier', category: 'Suppliers',
  openingBalance: 0, openingType: 'Cr', isSystem: false, isActive: true,
};
const customer: Account = {
  id: 'acc_customer_1', userId: 'u_test', businessId: BIZ, name: 'Test Customer', category: 'Customers',
  openingBalance: 0, openingType: 'Dr', isSystem: false, isActive: true,
};
const extraBank: Account = {
  id: 'acc_bank_hbl', userId: 'u_test', businessId: BIZ, name: 'HBL Current', category: 'Bank Accounts',
  openingBalance: 0, openingType: 'Dr', isSystem: false, isActive: true,
};
const ACCOUNTS: Account[] = [...sysAccounts(), supplier, customer, extraBank];
const acc = (code: string) => findSystemAccount(ACCOUNTS, code)!;

function sumDr(lines: JournalLineInput[]) {
  return Math.round(lines.reduce((s, l) => s + l.debit, 0) * 100) / 100;
}
function sumCr(lines: JournalLineInput[]) {
  return Math.round(lines.reduce((s, l) => s + l.credit, 0) * 100) / 100;
}
function net(lines: JournalLineInput[], accountId: string) {
  return Math.round(
    lines.filter((l) => l.accountId === accountId).reduce((s, l) => s + l.debit - l.credit, 0) * 100
  ) / 100;
}
const purchase500 = (extra: Partial<Parameters<typeof buildVoucherJournalLines>[0]> = {}) =>
  buildVoucherJournalLines({
    voucherType: 'purchase',
    accounts: ACCOUNTS,
    primaryAccount: acc('INVENTORY_MAIN'),
    subtotal: 500,
    discountAmount: 0,
    taxAmount: 0,
    otherCharges: 0,
    grandTotal: 500,
    paidAmount: 0,
    ...extra,
  });

// ---------------------------------------------------------------------------
// ROOT CAUSE regression
// ---------------------------------------------------------------------------
test('ROOT CAUSE: a Purchase no longer requires SALES_MAIN (or any sales-side account)', () => {
  // Business whose chart has NO income accounts at all — exactly the screenshot's situation.
  const noSales = [
    ...sysAccounts(['SALES_MAIN', 'OTHER_INCOME', 'DISCOUNT_RECEIVED', 'OTHER_CHARGES']),
    supplier,
  ];
  const lines = buildVoucherJournalLines({
    voucherType: 'purchase',
    accounts: noSales,
    partyAccount: supplier,
    primaryAccount: findSystemAccount(noSales, 'INVENTORY_MAIN'),
    subtotal: 500, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 500, paidAmount: 0,
  });
  assert.equal(sumDr(lines), 500);
  assert.ok(!lines.some((l) => /sales/i.test(l.accountName)));
});

test('ROOT CAUSE: missing account error names the account actually needed, never SALES_MAIN for a purchase', () => {
  const onlyCash = sysAccounts().filter((a) => a.systemCode === 'CASH_MAIN');
  assert.throws(
    () =>
      buildVoucherJournalLines({
        voucherType: 'purchase', accounts: onlyCash, subtotal: 500, discountAmount: 0, taxAmount: 0,
        otherCharges: 0, grandTotal: 500, paidAmount: 0,
      }),
    (err: Error) => /PURCHASE_MAIN/.test(err.message) && !/SALES_MAIN/.test(err.message)
  );
});

test('Purchase refuses an Income/Sales account as its debit account', () => {
  assert.throws(() => purchase500({ primaryAccount: acc('SALES_MAIN') }), /cannot be used as the Purchase account/);
  assert.equal(isEligiblePurchaseAccount(acc('SALES_MAIN')), false);
  assert.equal(isEligiblePurchaseAccount(acc('INVENTORY_MAIN')), true);
  assert.equal(isEligiblePurchaseAccount(acc('PURCHASE_MAIN')), true);
  assert.equal(isEligiblePurchaseAccount(acc('ACCOUNTS_RECEIVABLE')), false);
});

test('Sales refuses expense/inventory accounts as its revenue account', () => {
  assert.throws(
    () =>
      buildVoucherJournalLines({
        voucherType: 'sales', accounts: ACCOUNTS, primaryAccount: acc('PURCHASE_MAIN'),
        subtotal: 500, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 500, paidAmount: 500,
      }),
    /cannot be used as the Sales account/
  );
  assert.equal(isEligibleSalesAccount(acc('SALES_MAIN')), true);
  assert.equal(isEligibleSalesAccount(acc('DISCOUNT_RECEIVED')), false);
});

// ---------------------------------------------------------------------------
// TEST 3 / 4 / 5 — purchase postings
// ---------------------------------------------------------------------------
test('TEST 3: credit purchase PKR 500 → Dr Inventory 500 / Cr Supplier 500', () => {
  const lines = purchase500({ partyAccount: supplier });
  assert.equal(net(lines, acc('INVENTORY_MAIN').id), 500);
  assert.equal(net(lines, supplier.id), -500);
  assert.equal(sumDr(lines), sumCr(lines));
  assert.equal(lines.length, 2);
});

test('TEST 4: cash purchase PKR 500 → Dr Inventory 500 / Cr Cash 500', () => {
  const lines = purchase500({ paymentAccount: acc('CASH_MAIN') });
  assert.equal(net(lines, acc('INVENTORY_MAIN').id), 500);
  assert.equal(net(lines, acc('CASH_MAIN').id), -500);
  assert.equal(sumDr(lines), sumCr(lines));
});

test('TEST 5: bank purchase PKR 500 → Dr Inventory 500 / Cr selected Bank 500 (not Cash)', () => {
  const lines = purchase500({ paymentAccount: extraBank });
  assert.equal(net(lines, acc('INVENTORY_MAIN').id), 500);
  assert.equal(net(lines, extraBank.id), -500);
  assert.equal(net(lines, acc('CASH_MAIN').id), 0);
});

test('Supplier purchase partly paid by bank: payable reduced, bank credited, balanced', () => {
  const lines = purchase500({ partyAccount: supplier, paymentAccount: extraBank, paidAmount: 200 });
  assert.equal(net(lines, acc('INVENTORY_MAIN').id), 500);
  assert.equal(net(lines, supplier.id), -300); // remaining payable
  assert.equal(net(lines, extraBank.id), -200);
  assert.equal(sumDr(lines), sumCr(lines));
});

test('Expense purchase: Dr chosen expense account / Cr Cash', () => {
  const lines = purchase500({ primaryAccount: acc('OPERATING_EXPENSES'), paymentAccount: acc('CASH_MAIN') });
  assert.equal(net(lines, acc('OPERATING_EXPENSES').id), 500);
  assert.equal(net(lines, acc('CASH_MAIN').id), -500);
});

test('Purchase with input tax, discount and freight stays balanced and uses purchase-side accounts', () => {
  const lines = buildVoucherJournalLines({
    voucherType: 'purchase', accounts: ACCOUNTS, partyAccount: supplier, primaryAccount: acc('INVENTORY_MAIN'),
    subtotal: 1000, discountAmount: 100, taxAmount: 153, otherCharges: 50, grandTotal: 1103, paidAmount: 0,
  });
  assert.equal(net(lines, acc('TAX_PAYABLE').id), 153); // input tax receivable (Dr)
  assert.equal(net(lines, acc('DISCOUNT_RECEIVED').id), -100);
  assert.equal(net(lines, acc('INVENTORY_MAIN').id), 1050); // goods + capitalised freight
  assert.equal(net(lines, supplier.id), -1103);
  assert.equal(sumDr(lines), sumCr(lines));
});

test('Purchase return through Inventory credits Inventory and debits Supplier', () => {
  const lines = buildVoucherJournalLines({
    voucherType: 'purchase_return', accounts: ACCOUNTS, partyAccount: supplier, primaryAccount: acc('INVENTORY_MAIN'),
    subtotal: 100, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 100, paidAmount: 0,
  });
  assert.equal(net(lines, acc('INVENTORY_MAIN').id), -100);
  assert.equal(net(lines, supplier.id), 100);
});

// ---------------------------------------------------------------------------
// TEST 6 — sales postings use SALES_MAIN, plus COGS
// ---------------------------------------------------------------------------
test('TEST 6a: credit sale → Dr Customer / Cr SALES_MAIN', () => {
  const lines = buildVoucherJournalLines({
    voucherType: 'sales', accounts: ACCOUNTS, partyAccount: customer,
    subtotal: 800, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 800, paidAmount: 0,
  });
  assert.equal(net(lines, customer.id), 800);
  assert.equal(net(lines, acc('SALES_MAIN').id), -800);
});

test('TEST 6b: cash sale → Dr Cash / Cr SALES_MAIN; bank sale → Dr selected Bank / Cr SALES_MAIN', () => {
  const cash = buildVoucherJournalLines({
    voucherType: 'sales', accounts: ACCOUNTS, paymentAccount: acc('CASH_MAIN'),
    subtotal: 800, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 800, paidAmount: 800,
  });
  assert.equal(net(cash, acc('CASH_MAIN').id), 800);
  assert.equal(net(cash, acc('SALES_MAIN').id), -800);
  const bank = buildVoucherJournalLines({
    voucherType: 'sales', accounts: ACCOUNTS, paymentAccount: extraBank,
    subtotal: 800, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 800, paidAmount: 800,
  });
  assert.equal(net(bank, extraBank.id), 800);
  assert.equal(net(bank, acc('CASH_MAIN').id), 0);
});

test('TEST 6c: sale with output tax and discount is balanced; tax credited to TAX_PAYABLE', () => {
  const lines = buildVoucherJournalLines({
    voucherType: 'sales', accounts: ACCOUNTS, partyAccount: customer, paymentAccount: acc('CASH_MAIN'),
    subtotal: 1000, discountAmount: 50, taxAmount: 171, otherCharges: 29, grandTotal: 1150, paidAmount: 500,
  });
  assert.equal(net(lines, acc('TAX_PAYABLE').id), -171);
  assert.equal(net(lines, acc('SALES_MAIN').id), -1000);
  assert.equal(net(lines, customer.id), 650);
  assert.equal(sumDr(lines), sumCr(lines));
});

test('COGS: sale of stock items posts Dr COGS / Cr Inventory at cost; returns reverse it', () => {
  const products = new Map<string, Pick<Product, 'id' | 'purchaseRate'>>([['p1', { id: 'p1', purchaseRate: 50 }]]);
  const items = [
    { productId: 'p1', name: 'Widget', unit: 'Pcs', quantity: 10, rate: 80, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: '', taxRate: 0, taxAmount: 0, lineTotal: 800 },
    { productId: '', name: 'Delivery service', unit: 'Job', quantity: 1, rate: 100, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: '', taxRate: 0, taxAmount: 0, lineTotal: 100 },
  ];
  const sale = buildCogsJournalLines({ voucherType: 'sales', items, productsById: products, accounts: ACCOUNTS });
  assert.equal(net(sale, acc('COST_OF_GOODS_SOLD').id), 500);
  assert.equal(net(sale, acc('INVENTORY_MAIN').id), -500);
  const ret = buildCogsJournalLines({ voucherType: 'sales_return', items: [items[0]], productsById: products, accounts: ACCOUNTS });
  assert.equal(net(ret, acc('INVENTORY_MAIN').id), 500);
  const noStock = buildCogsJournalLines({ voucherType: 'credit_note', items: [items[0]], productsById: products, accounts: ACCOUNTS, returnStock: false });
  assert.equal(noStock.length, 0);
  assert.equal(buildCogsJournalLines({ voucherType: 'purchase', items, productsById: products, accounts: ACCOUNTS }).length, 0);
});

// ---------------------------------------------------------------------------
// Chart of Accounts: idempotent initialisation
// ---------------------------------------------------------------------------
test('COA: empty business → every required system account is planned exactly once', () => {
  const plan = planChartOfAccountsRepair([]);
  const required = [
    'CASH_MAIN', 'BANK_MAIN', 'ACCOUNTS_RECEIVABLE', 'INVENTORY_MAIN', 'FIXED_ASSETS',
    'ACCOUNTS_PAYABLE', 'TAX_PAYABLE', 'LOANS_PAYABLE', 'OWNER_CAPITAL', 'RETAINED_EARNINGS', 'DRAWINGS',
    'SALES_MAIN', 'OTHER_INCOME', 'PURCHASE_MAIN', 'COST_OF_GOODS_SOLD', 'OPERATING_EXPENSES', 'OTHER_EXPENSES',
  ];
  for (const code of required) assert.ok(plan.toCreate.some((d) => d.code === code), `missing ${code}`);
  assert.equal(new Set(plan.toCreate.map((d) => d.id)).size, plan.toCreate.length, 'ids unique');
  assert.equal(new Set(plan.toCreate.map((d) => d.accountCode)).size, plan.toCreate.length, 'codes unique');
  assert.equal(plan.conflicts.length, 0);
});

test('COA: legacy business with the original 8 system accounts keeps their ids; only missing ones are created', () => {
  const legacyCodes = ['CASH_MAIN', 'SALES_MAIN', 'PURCHASE_MAIN', 'TAX_PAYABLE', 'DISCOUNT_ALLOWED', 'DISCOUNT_RECEIVED', 'OTHER_CHARGES', 'INVENTORY_ADJ'];
  const legacy = sysAccounts().filter((a) => legacyCodes.includes(a.systemCode!)).map((a) => ({ ...a, isActive: undefined, accountCode: undefined }));
  const plan = planChartOfAccountsRepair(legacy);
  assert.ok(plan.toCreate.every((d) => !legacyCodes.includes(d.code)));
  assert.equal(plan.toCreate.length, SYSTEM_ACCOUNT_DEFINITIONS.length - legacyCodes.length);
  assert.deepEqual(plan.toAdopt, []);
});

test('COA: re-running after initialisation creates nothing (idempotent — no duplicates on every load)', () => {
  const plan = planChartOfAccountsRepair(ACCOUNTS);
  assert.equal(plan.toCreate.length, 0);
  assert.equal(plan.toAdopt.length, 0);
});

test('COA: the screenshot case — business with only party/cash accounts gets the missing system accounts', () => {
  const userCash: Account = { id: 'acc_cash_user', userId: 'u', name: 'Cash', category: 'Cash-in-hand', openingBalance: 2500, openingType: 'Dr', isSystem: false };
  const plan = planChartOfAccountsRepair([userCash, supplier]);
  assert.ok(plan.toCreate.some((d) => d.code === 'SALES_MAIN'));
  assert.ok(plan.toCreate.some((d) => d.code === 'PURCHASE_MAIN'));
  assert.ok(plan.toCreate.some((d) => d.code === 'INVENTORY_MAIN'));
  // The user's own "Cash" account is linked as CASH_MAIN (keeps id + opening balance), not duplicated.
  assert.deepEqual(plan.toAdopt.map((a) => [a.accountId, a.definition.code]), [['acc_cash_user', 'CASH_MAIN']]);
  assert.ok(!plan.toCreate.some((d) => d.code === 'CASH_MAIN'));
});

test('COA: ambiguous matches and wrong categories are reported, never auto-duplicated', () => {
  const a1: Account = { id: 'x1', userId: 'u', name: 'Inventory', category: 'Assets', openingBalance: 0, openingType: 'Dr', isSystem: false };
  const a2: Account = { id: 'x2', userId: 'u', name: 'Stock', category: 'Assets', openingBalance: 0, openingType: 'Dr', isSystem: false };
  const wrongCat: Account = { id: 'sys_sales_main', userId: 'u', name: 'Sales Account', category: 'Expense Accounts', openingBalance: 0, openingType: 'Cr', isSystem: true, systemCode: 'SALES_MAIN' };
  const plan = planChartOfAccountsRepair([a1, a2, wrongCat]);
  assert.ok(!plan.toCreate.some((d) => d.code === 'INVENTORY_MAIN'));
  assert.ok(plan.conflicts.some((c) => c.startsWith('INVENTORY_MAIN')));
  assert.ok(plan.conflicts.some((c) => c.startsWith('SALES_MAIN') && /should be "Income Accounts"/.test(c)));
});

test('COA: duplicate system codes resolve deterministically to the canonical document', () => {
  const dup: Account = { ...acc('SALES_MAIN'), id: 'acc_zzz_sales_copy' };
  const list = [dup, ...ACCOUNTS];
  assert.equal(findSystemAccount(list, 'SALES_MAIN')!.id, 'sys_sales_main');
  assert.ok(planChartOfAccountsRepair(list).conflicts.some((c) => c.startsWith('SALES_MAIN')));
});

test('Inactive accounts are excluded from posting lookups', () => {
  const list = ACCOUNTS.map((a) => (a.systemCode === 'PURCHASE_MAIN' ? { ...a, isActive: false } : a));
  assert.equal(findSystemAccount(list, 'PURCHASE_MAIN'), null);
  assert.equal(isEligiblePurchaseAccount(list.find((a) => a.id === 'sys_purchase_main')), false);
});

// ---------------------------------------------------------------------------
// TEST 9 / 10 — ledger integrity and reports
// ---------------------------------------------------------------------------
function toEntries(voucherId: string, type: Voucher['voucherType'], lines: JournalLineInput[]): JournalEntry[] {
  return lines.map((l, i) => ({
    id: `${voucherId}_${i}`, userId: 'u_test', voucherId, voucherNumber: voucherId, voucherType: type,
    date: '2026-11-20', accountId: l.accountId, accountName: l.accountName, accountCategory: l.accountCategory,
    debit: l.debit, credit: l.credit,
  }));
}

test('TEST 9 + reports: perpetual flow (buy 500 to Inventory, sell for 800 with COGS 500) → GP 300, TB balanced, BS balances', () => {
  const buy = purchase500({ partyAccount: supplier });
  const sell = buildVoucherJournalLines({
    voucherType: 'sales', accounts: ACCOUNTS, partyAccount: customer,
    subtotal: 800, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 800, paidAmount: 0,
  });
  const cogs = buildCogsJournalLines({
    voucherType: 'sales',
    items: [{ productId: 'p1', name: 'W', unit: 'Pcs', quantity: 10, rate: 80, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: '', taxRate: 0, taxAmount: 0, lineTotal: 800 }],
    productsById: new Map([['p1', { id: 'p1', purchaseRate: 50 }]]),
    accounts: ACCOUNTS,
  });
  const entries = [...toEntries('v_buy', 'purchase', buy), ...toEntries('v_sell', 'sales', [...sell, ...cogs])];
  const product: Product = { id: 'p1', userId: 'u', name: 'W', unit: 'Pcs', purchaseRate: 50, saleRate: 80, openingStock: 0, currentStock: 0, minStock: 0 };
  const r = generateFinancialReports({ accounts: ACCOUNTS, journalEntries: entries, vouchers: [], products: [product], taxRates: [] });
  assert.equal(r.trialTotalDebit, r.trialTotalCredit);
  assert.equal(r.grossProfit, 300);
  assert.equal(r.netProfit, 300);
  assert.equal(r.totalAssets, r.totalLiabilitiesAndCapital);
  assert.ok(!r.assets.some((a) => a.name === 'Inventory / Stock'), 'inventory ledger not double-listed');
});

test('TEST 10: legacy periodic data (Purchase Account + closing stock) reports exactly as before', () => {
  const buy = purchase500({ partyAccount: supplier, primaryAccount: acc('PURCHASE_MAIN') });
  const entries = toEntries('v_old', 'purchase', buy);
  const product: Product = { id: 'p1', userId: 'u', name: 'W', unit: 'Pcs', purchaseRate: 50, saleRate: 80, openingStock: 0, currentStock: 10, minStock: 0 };
  const r = generateFinancialReports({ accounts: ACCOUNTS, journalEntries: entries, vouchers: [], products: [product], taxRates: [] });
  // Old formula: GP = sales + closing − opening − purchases = 0 + 500 − 0 − 500 = 0
  assert.equal(r.grossProfit, 0);
  assert.equal(r.closingStockValue, 500);
  assert.equal(r.totalAssets, r.totalLiabilitiesAndCapital);
});

test('Cash flow: paying cash for inventory is Operating, not Investing', () => {
  const buy = purchase500({ paymentAccount: acc('CASH_MAIN') });
  const cf = generateCashFlowStatement({ accounts: ACCOUNTS, journalEntries: toEntries('v_cf', 'purchase', buy) });
  assert.equal(cf.netOperatingCash, -500);
  assert.equal(cf.investingCashFlow, 0);
});

// ---------------------------------------------------------------------------
// Receipts, payments, partial payments, advances (brief tests 4–7)
// ---------------------------------------------------------------------------
test('TEST 4 (brief): customer receipt → Dr Bank / Cr Customer', () => {
  const lines = buildVoucherJournalLines({
    voucherType: 'receipt', accounts: ACCOUNTS, partyAccount: customer, paymentAccount: extraBank,
    subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 300, paidAmount: 300,
  });
  assert.equal(net(lines, extraBank.id), 300);
  assert.equal(net(lines, customer.id), -300);
});

test('TEST 5 (brief): supplier payment → Dr Supplier / Cr Cash', () => {
  const lines = buildVoucherJournalLines({
    voucherType: 'payment', accounts: ACCOUNTS, partyAccount: supplier, paymentAccount: acc('CASH_MAIN'),
    subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 200, paidAmount: 200,
  });
  assert.equal(net(lines, supplier.id), 200);
  assert.equal(net(lines, acc('CASH_MAIN').id), -200);
});

test('TEST 6/7 (brief): partial payment then advance — supplier ledger goes from payable to advance', () => {
  const bill = purchase500({ partyAccount: supplier, paymentAccount: acc('CASH_MAIN'), paidAmount: 200 });
  const pay1 = buildVoucherJournalLines({
    voucherType: 'payment', accounts: ACCOUNTS, partyAccount: supplier, paymentAccount: acc('CASH_MAIN'),
    subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 300, paidAmount: 300,
  });
  const advance = buildVoucherJournalLines({
    voucherType: 'payment', accounts: ACCOUNTS, partyAccount: supplier, paymentAccount: acc('CASH_MAIN'),
    subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 100, paidAmount: 100,
  });
  const all = [...bill, ...pay1, ...advance];
  assert.equal(net([...bill], supplier.id), -300, 'after partial payment 300 still payable');
  assert.equal(net([...bill, ...pay1], supplier.id), 0, 'fully settled');
  assert.equal(net(all, supplier.id), 100, 'extra 100 is a supplier advance (debit balance)');
  assert.equal(net(all, acc('CASH_MAIN').id), -600);
  assert.equal(sumDr(all), sumCr(all));
});

test('Unbalanced manual journal is rejected', () => {
  assert.throws(
    () =>
      buildVoucherJournalLines({
        voucherType: 'journal', accounts: ACCOUNTS, subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0,
        grandTotal: 100, paidAmount: 0,
        manualLines: [
          { accountId: acc('CASH_MAIN').id, accountName: 'Cash', accountCategory: 'Cash-in-hand', debit: 100, credit: 0 },
          { accountId: acc('OWNER_CAPITAL').id, accountName: 'Capital', accountCategory: 'Capital Accounts', debit: 0, credit: 90 },
        ],
      }),
    /Unbalanced/
  );
});

test('Decimal-safe: 0.1 + 0.2 style amounts still balance exactly', () => {
  const lines = buildVoucherJournalLines({
    voucherType: 'sales', accounts: ACCOUNTS, partyAccount: customer,
    subtotal: 0.3, discountAmount: 0.1, taxAmount: 0.2, otherCharges: 0, grandTotal: 0.4, paidAmount: 0,
  });
  assert.equal(sumDr(lines), sumCr(lines));
});

// ---------------------------------------------------------------------------
// Numeric input (brief item E)
// ---------------------------------------------------------------------------
test('Numeric input: empty allowed, decimals kept, leading zero replaced, junk rejected', () => {
  assert.equal(sanitizeNumericInput(''), '');
  assert.equal(sanitizeNumericInput('0'), '0');
  assert.equal(sanitizeNumericInput('05'), '5');
  assert.equal(sanitizeNumericInput('10.50'), '10.50');
  assert.equal(sanitizeNumericInput('.75'), '.75');
  assert.equal(sanitizeNumericInput('1,250'), '1250');
  assert.equal(sanitizeNumericInput('12a'), null);
  assert.equal(sanitizeNumericInput('-5'), null);
  assert.equal(sanitizeNumericInput('-5', { allowNegative: true }), '-5');
  assert.equal(parseNumericString(''), 0);
  assert.equal(parseNumericString('10.5'), 10.5);
});

test('Stock adjustments: gain Dr Inventory / Cr Inventory Adj; loss reverse; transfer/zero none', () => {
  const gain = buildStockAdjustmentJournalLines({ deltaQty: 4, unitCost: 50, accounts: ACCOUNTS });
  assert.equal(net(gain, acc('INVENTORY_MAIN').id), 200);
  assert.equal(net(gain, acc('INVENTORY_ADJ').id), -200);
  const loss = buildStockAdjustmentJournalLines({ deltaQty: -3, unitCost: 50, accounts: ACCOUNTS });
  assert.equal(net(loss, acc('INVENTORY_MAIN').id), -150);
  assert.equal(net(loss, acc('INVENTORY_ADJ').id), 150);
  assert.equal(buildStockAdjustmentJournalLines({ deltaQty: 0, unitCost: 50, accounts: ACCOUNTS }).length, 0);
  assert.equal(buildStockAdjustmentJournalLines({ deltaQty: 5, unitCost: 0, accounts: ACCOUNTS }).length, 0);
});

test('Shrinkage posted to the ledger: balance sheet balances, loss hits net profit once', () => {
  // Buy 10 @ 50 into Inventory, then 2 damaged (stock 8, ledger posts the 100 loss).
  const buy = purchase500({ paymentAccount: acc('CASH_MAIN') });
  const loss = buildStockAdjustmentJournalLines({ deltaQty: -2, unitCost: 50, accounts: ACCOUNTS });
  const entries = [...toEntries('v_buy2', 'purchase', buy), ...toEntries('v_adj', 'journal', loss)];
  const product: Product = { id: 'p1', userId: 'u', name: 'W', unit: 'Pcs', purchaseRate: 50, saleRate: 80, openingStock: 0, currentStock: 8, minStock: 0 };
  const r = generateFinancialReports({ accounts: ACCOUNTS, journalEntries: entries, vouchers: [], products: [product], taxRates: [] });
  assert.equal(r.trialTotalDebit, r.trialTotalCredit);
  assert.equal(r.netProfit, -100);
  assert.equal(r.closingStockValue, 400);
  assert.equal(r.totalAssets, r.totalLiabilitiesAndCapital);
});

test('Stock In credited to Owner Capital: no profit, balance sheet balances; a counted gain still is profit', () => {
  const product: Product = { id: 'p1', userId: 'u', name: 'W', unit: 'Pcs', purchaseRate: 50, saleRate: 80, openingStock: 0, currentStock: 10, minStock: 0 };
  const stockIn = buildStockAdjustmentJournalLines({ deltaQty: 10, unitCost: 50, accounts: ACCOUNTS, gainFrom: 'OWNER_CAPITAL' });
  assert.equal(net(stockIn, acc('INVENTORY_MAIN').id), 500);
  assert.equal(net(stockIn, acc('OWNER_CAPITAL').id), -500);
  assert.equal(net(stockIn, acc('INVENTORY_ADJ').id), 0);
  const r = generateFinancialReports({ accounts: ACCOUNTS, journalEntries: toEntries('v_in', 'journal', stockIn), vouchers: [], products: [product], taxRates: [] });
  assert.equal(r.netProfit, 0);
  assert.equal(r.closingStockValue, 500);
  assert.equal(r.totalAssets, r.totalLiabilitiesAndCapital);
  // Without the option (a physical count that finds more stock) the gain is still reported.
  const counted = buildStockAdjustmentJournalLines({ deltaQty: 10, unitCost: 50, accounts: ACCOUNTS });
  const c = generateFinancialReports({ accounts: ACCOUNTS, journalEntries: toEntries('v_cnt', 'journal', counted), vouchers: [], products: [product], taxRates: [] });
  assert.equal(c.netProfit, 500);
});

test('Available advance: supplier pays 100 in advance, then bills 500 → 100 can be applied', () => {
  const advance = buildVoucherJournalLines({
    voucherType: 'payment', accounts: ACCOUNTS, partyAccount: supplier, paymentAccount: acc('CASH_MAIN'),
    subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 100, paidAmount: 100,
  });
  const bill = purchase500({ partyAccount: supplier });
  const entries = [...toEntries('v_adv', 'payment', advance), ...toEntries('v_bill', 'purchase', bill)];
  const billVoucher = { id: 'v_bill', voucherType: 'purchase', partyAccountId: supplier.id, status: 'unpaid', remainingAmount: 500, grandTotal: 500, paidAmount: 0 } as Voucher;
  assert.equal(computeAvailablePartyCredit({ party: supplier, side: 'supplier', vouchers: [billVoucher], journalEntries: entries }), 100);
  // After applying 100 the bill shows 400 remaining → nothing left to apply.
  const applied = { ...billVoucher, paidAmount: 100, remainingAmount: 400, status: 'partial' } as Voucher;
  assert.equal(computeAvailablePartyCredit({ party: supplier, side: 'supplier', vouchers: [applied], journalEntries: entries }), 0);
});

test('Available credit: customer with no advance has none; opening Cr balance counts as credit', () => {
  const sale = buildVoucherJournalLines({
    voucherType: 'sales', accounts: ACCOUNTS, partyAccount: customer,
    subtotal: 800, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 800, paidAmount: 0,
  });
  const inv = { id: 'v_s', voucherType: 'sales', partyAccountId: customer.id, status: 'unpaid', remainingAmount: 800, grandTotal: 800, paidAmount: 0 } as Voucher;
  const entries = toEntries('v_s', 'sales', sale);
  assert.equal(computeAvailablePartyCredit({ party: customer, side: 'customer', vouchers: [inv], journalEntries: entries }), 0);
  const withOpeningCredit = { ...customer, openingBalance: 150, openingType: 'Cr' as const };
  assert.equal(computeAvailablePartyCredit({ party: withOpeningCredit, side: 'customer', vouchers: [inv], journalEntries: entries }), 150);
});

test('Report period presets (Monday weeks, Pakistan July–June FY, configurable FY)', () => {
  assert.deepEqual(computeReportPeriod('today', '2026-11-29'), { from: '2026-11-29', to: '2026-11-29' });
  assert.deepEqual(computeReportPeriod('week', '2026-11-29'), { from: '2026-11-23', to: '2026-11-29' }); // Sunday
  assert.deepEqual(computeReportPeriod('month', '2026-02-10'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(computeReportPeriod('quarter', '2026-11-29'), { from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(computeReportPeriod('year', '2026-11-29'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(computeReportPeriod('fy', '2026-11-29'), { from: '2026-07-01', to: '2027-06-30' });
  assert.deepEqual(computeReportPeriod('fy', '2026-03-15'), { from: '2025-07-01', to: '2026-06-30' });
  assert.deepEqual(computeReportPeriod('last_fy', '2026-11-29'), { from: '2025-07-01', to: '2026-06-30' });
  assert.deepEqual(computeReportPeriod('fy', '2026-11-29', '2020-01-01'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(computeReportPeriod('all', '2026-11-29'), { from: '', to: '' });
});

console.log(`\nAll ${passed} Chart of Accounts & posting checks passed.`);

test('Payment terms → due date', () => {
  assert.equal(parsePaymentTermsDays('Net 30'), 30);
  assert.equal(parsePaymentTermsDays('45 days'), 45);
  assert.equal(parsePaymentTermsDays('Due on receipt'), 0);
  assert.equal(parsePaymentTermsDays('COD'), 0);
  assert.equal(parsePaymentTermsDays('monthly'), null);
  assert.equal(parsePaymentTermsDays(''), null);
  assert.equal(addDaysToIsoDate('2026-11-29', 30), '2026-12-29');
  assert.equal(addDaysToIsoDate('2026-02-20', 10), '2026-03-02');
});
test('Invoice history: created, payments in date order, then fully paid or cancelled', () => {
  const invoice: any = { date: '2026-01-01', status: 'paid', createdAt: { toDate: () => new Date(0) } };
  const payments: any[] = [
    { date: '2026-01-05', amount: 60, paymentMethod: 'Bank' },
    { date: '2026-01-02', amount: 40, paymentMethod: 'Cash' },
  ];
  const events = buildInvoiceHistory(invoice, payments);
  assert.deepEqual(events.map((e) => e.kind), ['created', 'payment', 'payment', 'paid']);
  assert.deepEqual(events.map((e) => e.amount), [undefined, 40, 60, undefined]);
  assert.equal(events[3].date, '2026-01-05');
  const cancelled = buildInvoiceHistory({ ...invoice, status: 'cancelled', cancelledReason: 'wrong' }, []);
  assert.deepEqual(cancelled.map((e) => e.title), ['Invoice created', 'Cancelled: wrong']);
});
console.log(`All ${passed} checks passed (incl. payment terms).`);

test('Recurring dates: month-end never drifts; only missing due dates returned', () => {
  assert.equal(recurringOccurrenceDate('2026-01-31', 'monthly', 1), '2026-02-28');
  assert.equal(recurringOccurrenceDate('2026-01-31', 'monthly', 2), '2026-03-31');
  assert.equal(recurringOccurrenceDate('2024-02-29', 'yearly', 1), '2025-02-28');
  assert.equal(recurringOccurrenceDate('2026-11-01', 'weekly', 2), '2026-11-15');
  assert.equal(recurringOccurrenceDate('2026-11-30', 'quarterly', 1), '2027-02-28');
  assert.deepEqual(
    dueRecurringDates({ anchorIso: '2026-08-31', frequency: 'monthly', todayIso: '2026-11-29', existingDates: ['2026-09-30'] }),
    ['2026-10-31']
  );
  assert.deepEqual(dueRecurringDates({ anchorIso: '2026-11-29', frequency: 'monthly', todayIso: '2026-11-29', existingDates: [] }), []);
});
console.log(`All ${passed} checks passed (incl. recurring dates).`);

test('Cash closing: opening + receipts − payments = expected; over/short journal balances', () => {
  const cash = { ...acc('CASH_MAIN'), openingBalance: 1000, openingType: 'Dr' as const };
  const je = (id: string, date: string, debit: number, credit: number): JournalEntry => ({
    id, userId: 'u', voucherId: id, voucherNumber: id, voucherType: 'receipt', date,
    accountId: cash.id, accountName: 'Cash', accountCategory: 'Cash-in-hand', debit, credit,
  });
  const entries = [je('a', '2026-11-28', 500, 0), je('b', '2026-11-29', 300, 0), je('c', '2026-11-29', 0, 120), je('d', '2026-11-30', 999, 0)];
  const s = computeCashClosing({ account: cash, journalEntries: entries, date: '2026-11-29' });
  assert.deepEqual(s, { opening: 1500, receipts: 300, payments: 120, expectedClosing: 1680, entryCount: 2 });
  const short = buildCashClosingLines({ cashAccount: cash, expected: 1680, counted: 1650, accounts: ACCOUNTS });
  assert.equal(net(short, cash.id), -30);
  assert.equal(net(short, acc('OTHER_EXPENSES').id), 30);
  const over = buildCashClosingLines({ cashAccount: cash, expected: 1680, counted: 1700.5, accounts: ACCOUNTS });
  assert.equal(net(over, cash.id), 20.5);
  assert.equal(net(over, acc('OTHER_INCOME').id), -20.5);
  assert.equal(buildCashClosingLines({ cashAccount: cash, expected: 1680, counted: 1680, accounts: ACCOUNTS }).length, 0);
});
console.log(`All ${passed} checks passed (incl. cash closing).`);

test('Date display formats (default DD-MM-YYYY)', () => {
  assert.equal(formatDateDisplay('2026-11-29'), '29-11-2026');
  assert.equal(formatDateDisplay('2026-11-29', 'YYYY-MM-DD'), '2026-11-29');
  assert.equal(formatDateDisplay('2026-11-29', 'MM/DD/YYYY'), '11/29/2026');
  assert.equal(formatDateDisplay(''), '');
});
console.log(`All ${passed} checks passed (incl. date formats).`);

test('Warehouse stock: split from movements, transfers, and totals always match current stock', () => {
  const mv = (movementType: string, quantity: number, fromLocation: string, toLocation: string, voucherNumber: string) =>
    ({ id: `${movementType}-${quantity}-${toLocation}`, userId: 'u', productId: 'p1', productName: 'W', movementType, quantity, rate: 1, date: '2026-12-01', fromLocation, toLocation, voucherNumber }) as never;
  const movements = [
    mv('in', 100, '', 'Main Warehouse', 'OPENING'),
    mv('transfer', 30, 'Main Warehouse', 'Shop', 'TRANSFER'),
    mv('purchase', 20, '', 'Shop', 'PUR-1'),
    mv('sale', 5, '', 'Shop', 'INV-1'),
    mv('damaged', 2, 'Shop', 'Shop', 'STK-ABC'),
    mv('count', -3, 'Shop', 'Shop', 'COUNT'),
    mv('out', 10, 'Main Warehouse', 'Branch', 'OUT'), // old records kept another name in toLocation
  ];
  const split = computeWarehouseStock({ product: { id: 'p1', currentStock: 100 }, movements, defaultWarehouse: 'Main Warehouse' });
  assert.equal(split.get('Shop'), 40); // 30 + 20 - 5 - 2 - 3
  assert.equal(split.get('Main Warehouse'), 60);
  assert.equal([...split.values()].reduce((a, b) => a + b, 0), 100);
  const legacy = computeWarehouseStock({ product: { id: 'p1', currentStock: 7.5 }, movements: [], defaultWarehouse: 'Main Warehouse' });
  assert.equal(legacy.get('Main Warehouse'), 7.5);
  assert.equal(defaultWarehouseName([{ name: 'A' }, { name: 'B', isDefault: true }]), 'B');
  assert.equal(defaultWarehouseName([]), 'Main Warehouse');
});
console.log(`All ${passed} checks passed (incl. warehouses).`);

test('Barcode: Code 128 structure, validation and unique generated codes', () => {
  const widths = code128Widths('HP1');
  // start + 3 characters + checksum = 5 symbols of 11 modules, stop = 13 modules
  assert.equal(widths.reduce((a, b) => a + b, 0), 5 * 11 + 13);
  assert.equal(canEncodeBarcode('اردو'), false);
  assert.throws(() => code128Widths(''), /Barcodes can only/);
  const values = [0.5, 0.5, 0.25];
  const code = generateProductCode(new Set(['HP50000000']), () => values.shift()!);
  assert.equal(code, 'HP25000000');
});

test('Sales tax register: output vs input, returns reverse, drafts and cancelled excluded', () => {
  const v = (voucherType: string, voucherNumber: string, grandTotal: number, taxAmount: number, extra: object = {}) =>
    ({ voucherType, voucherNumber, grandTotal, taxAmount, date: '2026-12-02', status: 'unpaid', partyName: 'P', partyAccountId: customer.id, ...extra }) as unknown as Voucher;
  const r = buildSalesTaxRegister({
    accounts: [{ ...customer, ntn: '1234567-8' }],
    vouchers: [
      v('sales', 'INV-1', 1180, 180),
      v('sales_return', 'SR-1', 118, 18),
      v('purchase', 'PUR-1', 590, 90),
      v('sales', 'INV-2', 999, 99, { status: 'cancelled' }),
      v('sales', 'INV-3', 999, 99, { status: 'draft' }),
      v('receipt', 'REC-1', 500, 0),
      v('sales', 'INV-4', 100, 0, { date: '2026-11-01' }),
    ],
    from: '2026-12-01',
    to: '2026-12-31',
  });
  assert.equal(r.rows.length, 3);
  assert.deepEqual([r.outputTaxable, r.outputTax, r.inputTaxable, r.inputTax, r.netTax], [900, 162, 500, 90, 72]);
  assert.equal(r.rows[0].taxNumber, '1234567-8');
});

test('Import: validates rows, reads numbers with commas, skips duplicates', () => {
  const rows = parseImportTable(
    'products',
    [
      ['name', 'Sale Rate', 'Opening Stock', 'Barcode'],
      ['Rice', '1,250.5', '10', 'A1'],
      ['Sugar', 'abc', '5', ''],
      ['Old Item', '5', '1', ''],
      ['rice', '5', '1', ''],
      ['Salt', '5', '-2', 'a1'],
      ['', '', '', ''],
      ['', '5', '1', ''],
    ],
    { names: new Set(['old item']), codes: new Set() }
  );
  assert.equal(rows.length, 6);
  assert.equal(rows[0].error, '');
  assert.equal(rows[0].numbers['Sale Rate'], 1250.5);
  assert.match(rows[1].error, /Sale Rate must be a number/);
  assert.match(rows[2].error, /already exists/);
  assert.match(rows[3].error, /repeated/);
  assert.match(rows[4].error, /Opening Stock must be a number.*Barcode is already used/);
  assert.match(rows[5].error, /Name is required/);
  assert.throws(() => parseImportTable('customers', [['Phone'], ['1']], { names: new Set() }), /"Name" column/);
});
console.log(`All ${passed} checks passed (incl. labels, tax register, import).`);
