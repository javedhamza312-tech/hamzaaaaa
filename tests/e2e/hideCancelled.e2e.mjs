/**
 * Browser test (against the Firebase EMULATORS, never the real project): a cancelled entry is not shown on any screen,
 * and a bounced cheque stays in the cheque register.
 * Same set-up as installments.e2e.mjs; run: node tests/e2e/hideCancelled.e2e.mjs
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

const results = [];
const check = (name, ok, got = '') => results.push({ name, ok, got });

await page.evaluate(async () => {
  const h = await import('/tests/e2e/ledgerHarness.ts');
  const s = h.service;
  const uid = h.uid();
  const party = (await s.createCustomerWithAccount(uid, { customerName: 'Hide Co', phone: '03001234567', openingBalance: 0, source: 'manual' })).account;
  const read = async () => ({ accounts: await h.all('accounts'), business: await h.business() });
  const post = async (extra) => {
    const b = await read();
    const sys = (code) => b.accounts.find((a) => a.systemCode === code);
    return s.postVoucher(uid, {
      date: '2026-12-01', dueDate: '2026-12-01', partyAccount: party, primaryAccount: sys('SALES_MAIN'), paymentAccount: sys('CASH_MAIN'),
      discountAmount: 0, taxAmount: 0, otherCharges: 0, paidAmount: 0, accounts: b.accounts, products: [], business: b.business, ...extra,
    });
  };
  const sale = (number, amount) => post({
    voucherType: 'sales', voucherNumber: number, subtotal: amount, grandTotal: amount,
    items: [{ productId: '', name: 'Work', itemType: 'service', unit: 'Job', quantity: 1, rate: amount, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: amount }],
  });
  await sale('HID-1', 777);
  await sale('KEEP-1', 111);
  const cheque = (number, chequeNumber, amount) => post({ voucherType: 'receipt', voucherNumber: number, subtotal: amount, grandTotal: amount, paidAmount: amount, paymentMethod: 'Cheque', chequeNumber, chequeDate: '2026-12-01' });
  const bounced = await cheque('RCT-B', 'CHQ-BOUNCE', 55);
  await s.cancelVoucherWithReversal(uid, bounced, 'Cheque bounced', { datedToday: true });
  await s.updateChequeStatus(uid, 'bounced', [], bounced.id);
  const dropped = await cheque('RCT-X', 'CHQ-DROPPED', 66);
  await s.cancelVoucherWithReversal(uid, dropped, 'Cancelled by user');
});

const fresh = async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Dashboard').waitFor({ timeout: 45000 });
  await page.waitForTimeout(4000);
};
const screen = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ');
const absent = (text, name, ...words) => {
  const found = words.filter((w) => text.includes(w));
  check(name, found.length === 0, `shows ${found.join(', ')}`);
};

// Cancel through the screen itself.
await fresh();
await button('Transactions').click();
await page.waitForTimeout(2000);
check('before cancelling the invoice is listed', (await screen()).includes('HID-1'));
await page.getByText('HID-1').filter({ visible: true }).first().click();
await page.waitForTimeout(1000);
await button('Cancel & Reverse').click();
await button('Confirm Cancel & Reverse').click();
await page.waitForTimeout(5000);
await fresh();
await button('Transactions').click();
await page.waitForTimeout(2000);
let text = await screen();
check('the other invoice is still listed', text.includes('KEEP-1'));
absent(text, 'Transactions shows no cancelled entry and no Cancelled filter', 'HID-1', 'RCT-X', 'RCT-B', 'Cancelled');

await button('Dashboard').click();
await page.waitForTimeout(2000);
absent(await screen(), 'Dashboard does not list it', 'HID-1', 'RCT-X', 'RCT-B');

await button('Accounts').click();
await page.waitForTimeout(1000);
await page.getByText('Hide Co', { exact: true }).filter({ visible: true }).first().click();
await page.waitForTimeout(2000);
text = await screen();
check('the customer page lists the live invoice', text.includes('KEEP-1'));
absent(text, 'the customer page shows no cancelled entry', 'HID-1', 'RCT-X', 'RCT-B', 'Cancelled', '777');
await button('Ledger').click();
await page.waitForTimeout(1500);
text = await screen();
check('the ledger lists the live invoice', text.includes('KEEP-1'), text.slice(0, 400));
absent(text, 'the ledger shows neither the entry nor its reversal', 'HID-1', 'RCT-X', 'RCT-B', 'REVERSAL', '777');

await fresh();
await button('Accounts').click();
await page.waitForTimeout(1000);
await page.getByText('Cheque Register', { exact: true }).filter({ visible: true }).first().click();
await page.waitForTimeout(2000);
text = await screen();
check('a bounced cheque stays in the register', text.includes('CHQ-BOUNCE'));
absent(text, 'a cancelled cheque leaves the register', 'CHQ-DROPPED');

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(r.ok ? 'OK  ' : 'FAIL', r.name, r.ok ? '' : `- ${r.got}`);
}
console.log(`${results.length - failed} of ${results.length} checks passed`);
await browser.close();
process.exit(failed ? 1 : 0);
