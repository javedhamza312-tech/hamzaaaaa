/**
 * Browser test (against the Firebase EMULATORS, never the real project) of the harder bookkeeping cases, using the
 * app's own posting functions: editing and cancelling old entries, refunds, and recurring invoices.
 * Same set-up as installments.e2e.mjs; run: node tests/e2e/ledgerEdges.e2e.mjs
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
  const s = h.service;
  const uid = h.uid();
  const out = [];
  const books = async () => {
    const [accounts, journal, vouchers, products] = await Promise.all([h.all('accounts'), h.all('journalEntries'), h.all('vouchers'), h.all('products')]);
    return { accounts, journal, vouchers, products, business: await h.business() };
  };
  const sys = (b, code) => b.accounts.find((a) => a.systemCode === code);
  const total = (b, accountId, from = '0000', to = '9999') =>
    Math.round(b.journal.filter((e) => e.accountId === accountId && e.date >= from && e.date <= to).reduce((n, e) => n + e.debit - e.credit, 0) * 100) / 100;
  const check = (name, got, want) => out.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got: JSON.stringify(got), want: JSON.stringify(want) });

  const customer = async (name) => (await s.createCustomerWithAccount(uid, { customerName: name, phone: '03001234567', openingBalance: 0, source: 'manual' })).account;
  const sale = async (party, number, date, amount, paid = 0, extra = {}) => {
    const b = await books();
    return s.postVoucher(uid, {
      voucherType: 'sales', voucherNumber: number, date, dueDate: date, partyAccount: party, primaryAccount: sys(b, 'SALES_MAIN'), paymentAccount: sys(b, 'CASH_MAIN'),
      items: [{ productId: '', name: 'Work', itemType: 'service', unit: 'Job', quantity: 1, rate: amount, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: amount }],
      subtotal: amount, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: amount, paidAmount: paid, accounts: b.accounts, products: b.products, business: b.business, ...extra,
    });
  };
  const get = async (id) => (await books()).vouchers.find((v) => v.id === id);

  // 1. Cancelling an older invoice must take it out of the month it was in.
  const a = await customer('Edit Co');
  const june = await sale(a, 'T-1', '2026-06-10', 500);
  await s.cancelVoucherWithReversal(uid, june, 'Cancelled by user');
  let b = await books();
  check('cancelled June invoice leaves June sales at 0', total(b, sys(b, 'SALES_MAIN').id, '2026-06-01', '2026-06-30'), 0);
  check('...and adds nothing to later months', total(b, sys(b, 'SALES_MAIN').id, '2026-07-01'), 0);

  // 2. A bounced cheque is a real later event: it stays dated the day it bounced.
  const bounce = await sale(a, 'T-2', '2026-06-11', 40, 40);
  await s.cancelVoucherWithReversal(uid, bounce, 'Cheque bounced', { datedToday: true });
  b = await books();
  check('bounced cheque keeps June as it was', total(b, sys(b, 'CASH_MAIN').id, '2026-06-01', '2026-06-30'), 40);

  // 3. Refunding a payment and then cancelling it would give the money back twice.
  const r = await customer('Refund Co');
  const inv = await sale(r, 'T-3', '2026-07-01', 100);
  b = await books();
  const pay = await s.recordInvoicePayment(uid, { invoice: inv, amount: 100, date: '2026-07-02', paymentMethod: 'Cash', paymentAccount: sys(b, 'CASH_MAIN'), accounts: b.accounts, business: b.business });
  b = await books();
  await s.refundPaymentRecord(uid, { payment: (await h.all('payments')).find((p) => p.id === pay.id), invoice: await get(inv.id), accounts: b.accounts, business: b.business });
  let refused = false;
  try { await s.cancelVoucherWithReversal(uid, await get(pay.voucherId), 'Cancelled by user'); } catch { refused = true; }
  b = await books();
  check('a refunded receipt cannot also be cancelled', [refused, total(b, r.id)], [true, 100]);

  // 4. Two schedules due on the same day, both given the same (not yet refreshed) business profile.
  const q = await customer('Rent Co');
  const rule = async (title, startDate, frequency = 'monthly') => {
    const bz = await h.business();
    await s.saveRecurringRule(uid, { ruleNumber: title, title, partyAccount: q, items: [{ productId: '', name: title, itemType: 'service', unit: 'Month', quantity: 1, rate: 10, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: 10 }], subtotal: 10, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 10, frequency, startDate, nextRunDate: startDate, autoMode: 'draft', business: bz });
    return (await h.all('recurringInvoices')).find((x) => x.title === title);
  };
  const one = await rule('R-A', '2027-01-31');
  const two = await rule('R-B', '2027-01-31');
  b = await books();
  const stale = { accounts: b.accounts, products: b.products, business: b.business };
  const made = [];
  for (const x of [one, two]) {
    try { made.push((await s.generateInvoiceFromRecurringRule(uid, x, stale)).voucherNumber); } catch (e) { made.push(e.message); }
  }
  check('both schedules get their own invoice', [made.length, new Set(made).size, made.every((n) => /^INV-/.test(n))], [2, 2, true]);

  // 5. A schedule that starts on the 31st must not skip February or drift to the 3rd.
  const first = (await h.all('recurringInvoices')).find((x) => x.title === 'R-A');
  check('after 31 January comes 28 February', first.nextRunDate, '2027-02-28');
  b = await books();
  await s.generateInvoiceFromRecurringRule(uid, first, { accounts: b.accounts, products: b.products, business: b.business });
  check('and after that 31 March', (await h.all('recurringInvoices')).find((x) => x.title === 'R-A').nextRunDate, '2027-03-31');

  return out;
});

// The same through the real forms: an invoice that was paid later is edited, then its receipt is edited and cancelled.
const setUp = await page.evaluate(async () => {
  const h = await import('/tests/e2e/ledgerHarness.ts');
  const s = h.service;
  const uid = h.uid();
  const party = (await s.createCustomerWithAccount(uid, { customerName: 'Form Co', phone: '03007654321', openingBalance: 0, source: 'manual' })).account;
  const read = async () => ({ accounts: await h.all('accounts'), business: await h.business() });
  let b = await read();
  const sys = (code) => b.accounts.find((a) => a.systemCode === code);
  const invoice = await s.postVoucher(uid, {
    voucherType: 'sales', voucherNumber: 'F-1', date: '2026-08-01', dueDate: '2026-08-01', partyAccount: party, primaryAccount: sys('SALES_MAIN'), paymentAccount: sys('CASH_MAIN'),
    items: [{ productId: '', name: 'Work', itemType: 'service', unit: 'Job', quantity: 1, rate: 100, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: 100 }],
    subtotal: 100, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: 100, paidAmount: 10, accounts: b.accounts, products: [], business: b.business,
  });
  b = await read();
  await s.recordInvoicePayment(uid, { invoice, amount: 60, date: '2026-08-02', paymentMethod: 'Cash', paymentAccount: sys('CASH_MAIN'), accounts: b.accounts, business: b.business });
  return { party: party.id, cash: sys('CASH_MAIN').id };
});

const formBooks = () =>
  page.evaluate(async ({ party, cash }) => {
    const h = await import('/tests/e2e/ledgerHarness.ts');
    const [vouchers, journal] = await Promise.all([h.all('vouchers'), h.all('journalEntries')]);
    const live = vouchers.filter((v) => v.partyAccountId === party && v.status !== 'cancelled');
    const invoice = live.find((v) => v.voucherType === 'sales');
    const receipts = live.filter((v) => v.voucherType === 'receipt');
    const net = (id, mine) => Math.round(journal.filter((e) => e.accountId === id && (!mine || mine.has(e.voucherId))).reduce((n, e) => n + e.debit - e.credit, 0) * 100) / 100;
    const mine = new Set(vouchers.filter((v) => v.partyAccountId === party).map((v) => v.id));
    return { paid: invoice.paidAmount, left: invoice.remainingAmount, receipts: receipts.map((r) => r.grandTotal), customerOwes: net(party), cash: net(cash, mine) };
  }, setUp);

const editThroughForm = async (number) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Dashboard').waitFor({ timeout: 45000 });
  await page.waitForTimeout(4000);
  await button('Accounts').click();
  await page.waitForTimeout(1000);
  await page.getByText('Form Co', { exact: true }).filter({ visible: true }).first().click();
  await page.waitForTimeout(1500);
  await page.locator(`[data-voucher="${number}"]`).filter({ visible: true }).first().getByRole('button', { name: 'Edit entry' }).click();
  await page.waitForTimeout(2500);
  await button('Save').click();
  await page.waitForTimeout(5000);
};

const expect = async (name, want) => {
  const got = await formBooks();
  results.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got: JSON.stringify(got), want: JSON.stringify(want) });
};
const before = { paid: 70, left: 30, receipts: [60], customerOwes: 30, cash: 70 };
await expect('an invoice paid partly at once and partly by receipt', before);
await editThroughForm('F-1');
await expect('editing that invoice does not count the receipt twice', before);
const receiptNo = await page.evaluate(async (party) => {
  const h = await import('/tests/e2e/ledgerHarness.ts');
  return (await h.all('vouchers')).find((v) => v.partyAccountId === party && v.voucherType === 'receipt' && v.status !== 'cancelled').voucherNumber;
}, setUp.party);
await editThroughForm(receiptNo);
await expect('editing the receipt keeps its amount and the invoice stays paid by it', before);
await page.evaluate(async (party) => {
  const h = await import('/tests/e2e/ledgerHarness.ts');
  const receipt = (await h.all('vouchers')).find((v) => v.partyAccountId === party && v.voucherType === 'receipt' && v.status !== 'cancelled');
  await h.service.cancelVoucherWithReversal(h.uid(), receipt, 'Cancelled by user');
}, setUp.party);
await expect('cancelling the receipt afterwards takes it off the corrected invoice', { paid: 10, left: 90, receipts: [], customerOwes: 90, cash: 10 });

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(r.ok ? 'OK  ' : 'FAIL', r.name, r.ok ? '' : `- got ${r.got}, expected ${r.want}`);
}
console.log(`${results.length - failed} of ${results.length} checks passed`);
await browser.close();
process.exit(failed ? 1 : 0);
