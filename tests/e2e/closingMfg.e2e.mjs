/**
 * Browser test (against the Firebase EMULATORS, never the real project) of manufacturing, day-end cash closing and
 * the year-end close, using the app's own posting functions and report code.
 * Same set-up as installments.e2e.mjs; run: node tests/e2e/closingMfg.e2e.mjs
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8090';

const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();

const email = `e2e-${Date.now()}@example.com`;
await page.goto(APP, { waitUntil: 'domcontentloaded' });
await page.getByText('Create a new account').click({ timeout: 90000 });
await page.getByLabel('Email address').fill(email);
await page.getByLabel('Password').fill('Emulator-only-123');
await button('Create account').click();
await page.getByText('Verify your email').waitFor({ timeout: 30000 });
const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
await button('I have verified my email').click();
await button('Dashboard').waitFor({ timeout: 45000 });
await page.waitForTimeout(5000);

const results = await page.evaluate(async () => {
  const h = await import('/tests/e2e/ledgerHarness.ts');
  const engine = await import('/src/lib/accountingEngine.ts');
  const sheet = await import('/src/lib/balanceSheet.ts');
  const s = h.service;
  const uid = h.uid();
  const out = [];
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const check = (name, got, want) => out.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got: JSON.stringify(got), want: JSON.stringify(want) });
  const books = async () => {
    const [accounts, journalEntries, vouchers, products, stockMovements] = await Promise.all(['accounts', 'journalEntries', 'vouchers', 'products', 'stockMovements'].map((n) => h.all(n)));
    return { accounts, journalEntries, vouchers, products, stockMovements, business: await h.business() };
  };
  const sys = (b, code) => b.accounts.find((a) => a.systemCode === code);
  const reports = (b, extra = {}) => engine.generateFinancialReports({ ...b, taxRates: [], ...extra });
  const balanceSheet = (b, asOf) => sheet.buildBalanceSheet({ ...b, taxRates: [], asOf });
  const balance = (b, id) => r2(b.journalEntries.filter((e) => e.accountId === id).reduce((n, e) => n + e.debit - e.credit, 0));

  const item = async (name, rate, saleRate) => {
    await s.saveProduct(uid, { name, unit: 'Pcs', purchaseRate: rate, saleRate, openingStock: 0, currentStock: 0, minStock: 0, category: 'General' });
    return (await h.all('products')).find((p) => p.name === name);
  };
  const trade = async (type, number, date, product, quantity, rate) => {
    const b = await books();
    const amount = quantity * rate;
    const live = b.products.find((p) => p.id === product.id);
    return s.postVoucher(uid, {
      voucherType: type, voucherNumber: number, date, dueDate: date, primaryAccount: sys(b, type === 'sales' ? 'SALES_MAIN' : 'INVENTORY_MAIN'), paymentAccount: sys(b, 'CASH_MAIN'),
      items: [{ productId: live.id, name: live.name, itemType: 'product', unit: 'Pcs', quantity, rate, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: amount }],
      subtotal: amount, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: amount, paidAmount: amount, accounts: b.accounts, products: b.products, business: b.business,
    });
  };

  // The owner puts money into the business, so the cash drawer does not go below zero.
  {
    const x = await books();
    const line = (acc, debit, credit) => ({ accountId: acc.id, accountName: acc.name, accountCategory: acc.category, debit, credit });
    await s.postVoucher(uid, { voucherType: 'journal', voucherNumber: 'J-1', date: '2026-01-01', manualLines: [line(sys(x, 'CASH_MAIN'), 100000, 0), line(x.accounts.find((a) => a.category === 'Capital Accounts'), 0, 100000)], subtotal: 0, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 100000, paidAmount: 0, accounts: x.accounts, products: [], business: x.business });
  }

  // 1. Manufacturing cancelled after the material became dearer.
  const cloth = await item('Cloth', 50, 80);
  const bag = await item('Bag', 0, 200);
  await trade('purchase', 'P-1', '2026-03-01', cloth, 10, 50);
  let b = await books();
  await s.postManufacturingJournal(uid, { voucherId: 'mfg_test_1', voucherNumber: 'MFG1', date: '2026-03-02', consumed: [{ productId: cloth.id, quantity: 5, rate: 50 }], produced: [{ productId: bag.id, quantity: 5 }], expenses: [], accounts: b.accounts });
  await trade('purchase', 'P-2', '2026-03-03', cloth, 10, 100);
  b = await books();
  await s.cancelVoucherWithReversal(uid, b.vouchers.find((v) => v.id === 'mfg_test_1'), 'Cancelled by user');
  b = await books();
  const clothNow = b.products.find((p) => p.id === cloth.id);
  check('cancelled manufacturing gives material back at its own cost', [clothNow.currentStock, r2(clothNow.purchaseRate)], [20, 75]);
  check('...stock value then agrees with the inventory ledger', r2(reports(b).closingStockValue), balance(b, sys(b, 'INVENTORY_MAIN').id));

  // 2. A cancelled sale, after the item became dearer.
  const pen = await item('Pen', 10, 20);
  await trade('purchase', 'P-3', '2026-03-04', pen, 10, 10);
  const sold = await trade('sales', 'S-1', '2026-03-05', pen, 5, 20);
  await trade('purchase', 'P-4', '2026-03-06', pen, 10, 20);
  await s.cancelVoucherWithReversal(uid, sold, 'Cancelled by user');
  b = await books();
  const penNow = b.products.find((p) => p.id === pen.id);
  check('cancelled sale gives goods back at the cost they left with', [penNow.currentStock, r2(penNow.purchaseRate)], [20, 15]);

  // 3. Day-end cash closing, cancelled and counted again.
  const close = async (counted) => {
    const x = await books();
    return s.postCashClosing(uid, { cashAccount: sys(x, 'CASH_MAIN'), date: '2026-03-10', counted, accounts: x.accounts, journalEntries: x.journalEntries, business: x.business });
  };
  b = await books();
  const cashId = sys(b, 'CASH_MAIN').id;
  const before = balance(b, cashId);
  const first = await close(before + 50);
  b = await books();
  await s.cancelVoucherWithReversal(uid, b.vouchers.find((v) => v.id === first.voucher.id), 'Cancelled by user');
  await close(before + 70);
  b = await books();
  check('cash counted again after a cancelled closing is posted', balance(b, cashId), r2(before + 70));

  // 4. Year-end close: the closed year keeps its profit, and the books still balance.
  const sold2 = await trade('sales', 'S-2', '2026-06-01', pen, 10, 40);
  b = await books();
  const year = { dateFrom: '2026-01-01', dateTo: '2026-06-30' };
  const pl = (x) => { const f = reports(x, year); return [r2(f.netSales), r2(f.netProfit)]; };
  const plBefore = pl(b);
  const bsBefore = balanceSheet(b, '2026-06-30');
  const equity = b.accounts.find((a) => a.category === 'Capital Accounts');
  await s.closeFinancialYear(uid, { closingDate: '2026-06-30', equityAccount: equity, accounts: b.accounts, journalEntries: b.journalEntries, business: b.business });
  b = await books();
  check('the closed year still shows its sales and profit', pl(b), plBefore);
  const bsAfter = balanceSheet(b, '2026-06-30');
  check('balance sheet totals do not change by closing', [r2(bsAfter.totalAssets), r2(bsAfter.totalLiabilitiesAndEquity), bsAfter.difference], [r2(bsBefore.totalAssets), r2(bsBefore.totalLiabilitiesAndEquity), bsBefore.difference]);
  const next = reports(b, { dateFrom: '2026-07-01', dateTo: '2026-12-31' });
  check('the new year starts at zero', [r2(next.netSales), r2(next.netProfit)], [0, 0]);
  const profitInSheet = (x) => x.equity.find((g) => g.key === 'profit')?.total || 0;
  check('after closing, the profit sits in capital, not in profit to date', r2(profitInSheet(bsAfter)), 0);

  return out;
});

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(r.ok ? 'OK  ' : 'FAIL', r.name, r.ok ? '' : `- got ${r.got}, expected ${r.want}`);
}
console.log(`${results.length - failed} of ${results.length} checks passed`);
await browser.close();
process.exit(failed ? 1 : 0);
