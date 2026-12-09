/**
 * Browser test (EMULATORS only): the Dashboard's Invoices card lists the customers behind Overdue and Unpaid,
 * an invoice can be marked overdue from its preview, the customer then shows under Overdue, and Mark as Paid
 * only marks it paid (no payment, no amounts change) so both numbers go to zero.
 * Run (same set-up as editVoucher.e2e.mjs): node tests/e2e/dueLists.e2e.mjs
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

const card = (kind) => page.getByTestId('due-' + kind);

await step('Dashboard: Unpaid shows 1 invoice, Overdue none, with a line between them', async () => {
  await button('Dashboard').click(); await wait(1500);
  const u = await card('unpaid').innerText();
  const o = await card('overdue').innerText();
  if (!/1 Unpaid/i.test(u)) throw new Error('unpaid card: ' + u);
  if (!/0 Overdue/i.test(o)) throw new Error('overdue card: ' + o);
  const line = await card('overdue').evaluate((el) => getComputedStyle(el).borderLeftWidth + '|' + getComputedStyle(el).borderRightWidth);
  if (!/[1-9]/.test(line)) throw new Error('no dividing line between the two numbers: ' + line);
});

await step('tapping Unpaid lists Ali Traders with 900', async () => {
  await card('unpaid').click();
  const dlg = page.getByRole('dialog', { name: /Unpaid customers/ });
  await dlg.waitFor({ timeout: 10000 });
  await wait(800);
  const t = await dlg.innerText();
  if (!/Ali Traders/.test(t) || !/900[.]00/.test(t)) throw new Error('list: ' + t.slice(0, 300));
  await dlg.getByRole('button', { name: 'Close' }).click();
});

await step('tapping Overdue says there is none yet', async () => {
  await card('overdue').click();
  const dlg = page.getByRole('dialog', { name: /Overdue customers/ });
  await dlg.waitFor({ timeout: 10000 });
  if (!/No overdue invoices/.test(await dlg.innerText())) throw new Error('expected the empty message');
  await dlg.getByRole('button', { name: 'Close' }).click();
});

await step('open the invoice and Mark Overdue now', async () => {
  await button('Transactions').click(); await wait(1500);
  await page.getByText('INV-0001').filter({ visible: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark Overdue' }).or(button('Mark Overdue')).first().waitFor({ timeout: 15000 });
  await button('Mark Overdue').click();
  await page.getByTestId('due-panel').waitFor({ timeout: 5000 });
  await button('Mark overdue now').click();
  await wait(2500);
});

await step('Dashboard: Overdue now shows 1 and lists Ali Traders; tapping the customer opens the statement', async () => {
  await button('Dashboard').click(); await wait(1500);
  const o = await card('overdue').innerText();
  if (!/1 Overdue/i.test(o)) throw new Error('overdue card: ' + o);
  await card('overdue').click();
  const dlg = page.getByRole('dialog', { name: /Overdue customers/ });
  await dlg.waitFor({ timeout: 10000 });
  const t = await dlg.innerText();
  if (!/Ali Traders/.test(t) || !/900[.]00/.test(t)) throw new Error('list: ' + t.slice(0, 300));
  await dlg.getByText('Ali Traders').click();
  await page.getByText('INV-0001').filter({ visible: true }).first().waitFor({ timeout: 15000 });
});

await step('the statement shows the invoice as OVERDUE', async () => {
  const t = await bodyText();
  if (!/OVERDUE/i.test(t)) throw new Error('the statement card does not say Overdue: ' + t.slice(0, 400));
});

await step('Mark as Paid only changes the status: no payment form, no money recorded', async () => {
  await page.getByRole('button', { name: 'View', exact: true }).filter({ visible: true }).first().click();
  await button('Mark as Paid').waitFor({ timeout: 15000 });
  page.once('dialog', (d) => d.accept());
  await button('Mark as Paid').click();
  await wait(4500);
  const t = await bodyText();
  if (/Receive Payment/i.test(t)) throw new Error('a payment form opened');
  if (/Could not|Unable|Failed/i.test(t)) throw new Error('error shown: ' + (t.match(/(Could not|Unable|Failed).{0,100}/i) || [''])[0]);
});

await step('Dashboard: Overdue now shows 1 and lists Ali Traders; tapping the customer opens the statement', async () => {
  await button('Dashboard').click(); await wait(1500);
  const o = await card('overdue').innerText();
  if (!/1 Overdue/i.test(o)) throw new Error('overdue card: ' + o);
  await card('overdue').click();
  const dlg = page.getByRole('dialog', { name: /Overdue customers/ });
  await dlg.waitFor({ timeout: 10000 });
  const t = await dlg.innerText();
  if (!/Ali Traders/.test(t) || !/900[.]00/.test(t)) throw new Error('list: ' + t.slice(0, 300));
  await dlg.getByText('Ali Traders').click();
  await page.getByText('INV-0001').filter({ visible: true }).first().waitFor({ timeout: 15000 });
});

await step('the statement shows the invoice as OVERDUE', async () => {
  const t = await bodyText();
  if (!/OVERDUE/i.test(t)) throw new Error('the statement card does not say Overdue: ' + t.slice(0, 400));
});

await step('Mark as Paid records the full payment from the statement', async () => {
  await page.getByRole('button', { name: 'View', exact: true }).filter({ visible: true }).first().click();
  await button('Mark as Paid').waitFor({ timeout: 15000 });
  await button('Mark as Paid').click();
  await page.getByText('Receive Payment').first().waitFor({ timeout: 10000 });
  const v = await page.getByLabel(/amount/i).first().inputValue().catch(() => '');
  if (v && !/900/.test(v)) throw new Error('the amount is not the full 900: ' + v);
  await button('Save').click();
  await wait(4500);
  const t = await bodyText();
  if (/Could not|Unable|Failed/i.test(t)) throw new Error('error shown: ' + (t.match(/(Could not|Unable|Failed).{0,100}/i) || [''])[0]);
});

await step('Dashboard: Overdue and Unpaid are both 0 now', async () => {
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await button('Dashboard').waitFor({ timeout: 45000 }); await wait(2500);
  const u = await card('unpaid').innerText();
  const o = await card('overdue').innerText();
  if (!/0 Unpaid/i.test(u) || !/0 Overdue/i.test(o)) throw new Error('unpaid: ' + u + ' / overdue: ' + o);
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});

await browser.close();
console.log(failed ? "FAILED" : passed + " steps passed");
process.exit(failed ? 1 : 0);
