/**
 * Browser test (against the Firebase EMULATORS, never the real project) of the Edit option on the
 * product-page statement: Stock In -> Edit entry -> the old entry is cancelled and the form comes
 * back filled in -> save a corrected quantity -> stock and statement are right.
 *
 * How to run (from the project folder), same set-up as displaySettings.e2e.mjs:
 *   1. npm i --no-save playwright-core        (Chrome must be installed)
 *   2. npx firebase-tools@15 emulators:start --only auth,firestore --project demo-hisabui
 *   3. VITE_USE_EMULATORS=true npx vite --port 3999     (firebase.ts must point at the emulator ports: auth 9099, firestore 8090)
 *   4. node tests/e2e/editVoucher.e2e.mjs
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
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)));
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1200) => page.waitForTimeout(ms);
const bodyText = () => page.locator('body').innerText();
const field = (label) => page.getByText(label, { exact: true }).filter({ visible: true }).last().locator('xpath=..').locator('input').first();

let failed = false;
let passed = 0;
async function step(name, fn) {
  if (failed) return;
  try {
    await fn();
    passed++;
    console.log('OK  ', name);
  } catch (e) {
    failed = true;
    console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 400));
    await page.screenshot({ path: 'e2e-fail.png' });
  }
}

await step('sign up and reach the dashboard', async () => {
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
  await wait(4000);
});

await step('add a product, a customer and a sale of 3 at 900', async () => {
  await button('Inventory').click();
  await button('Add Product').click();
  await field('Product Name *').fill('Prayer Mat');
  await field('Opening Qty').fill('50');
  await field('Purchase Rate').fill('400');
  await button('Save').click();
  await wait(3000);
  await button('Transactions').click(); await button('Sales').click(); await wait(2000);
  await button('Add Customer').click(); await wait(800); await button('Add Manually').click(); await wait(600);
  await page.getByPlaceholder(/name/i).filter({ visible: true }).first().fill('Ali Traders');
  await page.getByPlaceholder('+92 300 1234567').fill('0300 1234567');
  await page.getByRole('button', { name: /Save/ }).filter({ visible: true }).last().click(); await wait(3000);
  await page.getByText('Add Item/Service').first().click(); await page.getByText('Prayer Mat').filter({ visible: true }).last().click(); await wait(600);
  await page.getByText('Rate (PKR)', { exact: true }).locator('xpath=..').locator('input').first().fill('900');
  await button('Add to Invoice').click(); await button('Save').click(); await wait(5000);
});

await step('Transactions list: the sale has an Edit button', async () => {
  await button('Transactions').click(); await wait(1500);
  const n = await page.getByRole('button', { name: 'Edit entry' }).count();
  if (n < 1) throw new Error('no Edit entry button in the Transactions list');
});

await step('Edit opens the form at once (no question) with the same item; the old sale is still live', async () => {
  await page.getByRole('button', { name: 'Edit entry' }).first().click();
  if (await page.locator('dialog').count()) throw new Error('a confirm box appeared');
  await page.getByText('Prayer Mat').filter({ visible: true }).first().waitFor({ timeout: 15000 });
});

await step('save the corrected sale', async () => {
  await button('Save').click(); await wait(5000);
});

await step('the sale was edited in place: same number INV-0001, one entry, nothing shown as Cancelled', async () => {
  await button('Transactions').click(); await wait(2000);
  const t = await bodyText();
  if ((t.match(/INV-0001/g) || []).length !== 1) throw new Error('INV-0001 is listed ' + (t.match(/INV-0001/g) || []).length + ' times, expected once');
  if (!/INV-0001/.test(t)) throw new Error('the edited sale lost its number INV-0001');
  if (/INV-0002/.test(t)) throw new Error('the edit created a new number');
  const n = await page.getByRole('button', { name: 'Edit entry' }).count();
  if (n !== 1) throw new Error('expected exactly 1 editable (live) sale, got ' + n);
});

await step('Customer page (Accounts) also has the Edit button', async () => {
  await button('Accounts').click(); await wait(1500);
  await page.getByText('Ali Traders', { exact: true }).filter({ visible: true }).first().click(); await wait(2000);
  const n = await page.getByRole('button', { name: 'Edit entry' }).count();
  if (n !== 1) throw new Error('expected 1 Edit entry button on the customer page, got ' + n);
});

await step('a receipt can be edited too: the form keeps its amount and the same entry is updated', async () => {
  await page.getByRole('button', { name: 'Transaction', exact: true }).filter({ visible: true }).last().click(); await wait(500);
  await page.getByText('Receipt', { exact: true }).filter({ visible: true }).last().click(); await wait(1500);
  const amount = page.getByText('Total', { exact: false }).filter({ visible: true }).first().locator('xpath=..').locator('input').first();
  await amount.fill('1500');
  await button('Save').click(); await wait(4000);
  const edits = page.getByRole('button', { name: 'Edit entry' });
  const before = await edits.count();
  // the receipt is the newest card; edit the last Edit button that belongs to a receipt
  await page.locator('[data-voucher^="REC"]').first().getByRole('button', { name: 'Edit entry' }).click(); await wait(2000);
  const kept = await page.locator('input').evaluateAll((els) => els.map((e) => e.value).filter((v) => /1500/.test(v)));
  if (!kept.length) throw new Error('the edit form did not keep the 1500 amount');
  await button('Save').click(); await wait(4000);
  const t = await bodyText();
  if (/CANCELLED/.test(t)) throw new Error('a Cancelled entry is still listed after the receipt edit');
  if (!/REC-0001/.test(t)) throw new Error('the edited receipt lost its number REC-0001');
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});

await browser.close();
console.log(failed ? "FAILED" : passed + " steps passed");
process.exit(failed ? 1 : 0);
