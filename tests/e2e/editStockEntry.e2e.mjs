/**
 * Browser test (against the Firebase EMULATORS, never the real project) of the Edit option on the
 * product-page statement: Stock In -> Edit entry -> the old entry is cancelled and the form comes
 * back filled in -> save a corrected quantity -> stock and statement are right.
 *
 * How to run (from the project folder), same set-up as displaySettings.e2e.mjs:
 *   1. npm i --no-save playwright-core        (Chrome must be installed)
 *   2. npx firebase-tools@15 emulators:start --only auth,firestore --project demo-hisabui
 *   3. VITE_USE_EMULATORS=true npx vite --port 3999     (firebase.ts must point at the emulator ports: auth 9099, firestore 8090)
 *   4. node tests/e2e/editStockEntry.e2e.mjs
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

await step('add a product with 100 opening stock', async () => {
  await button('Inventory').click();
  await button('Add Product').click();
  await field('Product Name *').fill('Bardana');
  await field('Opening Qty').fill('100');
  await field('Purchase Rate').fill('50');
  await button('Save').click();
  await wait(3000);
});

await step('Stock In 40 at rate 60 from the product page', async () => {
  await page.getByText('Bardana', { exact: true }).filter({ visible: true }).first().click();
  await wait(1500);
  await page.getByRole('button', { name: 'Stock In', exact: true }).filter({ visible: true }).last().click();
  await page.getByLabel('Quantity').fill('40');
  await page.getByLabel('Rate').fill('60');
  await button('Save').click();
  await wait(3500);
  const t = await bodyText();
  if (!/140/.test(t)) throw new Error('stock is not 140 after Stock In: ' + t.slice(0, 300));
});

await step('the Stock In entry has an Edit button', async () => {
  const n = await page.getByRole('button', { name: 'Edit entry' }).count();
  if (n < 1) throw new Error('no Edit entry button');
});

await step('Edit entry opens the form filled in and changes nothing yet', async () => {
  await page.getByRole('button', { name: 'Edit entry' }).first().click();
  await page.getByText(/Editing #/).waitFor({ timeout: 15000 });
  const q = await page.getByLabel('Quantity').inputValue();
  const r = await page.getByLabel('Rate').inputValue();
  if (q !== '40') throw new Error('quantity not prefilled: ' + q);
  if (r !== '60') throw new Error('rate not prefilled: ' + r);
  if (await page.locator('dialog').count()) throw new Error('a confirm box appeared before saving');
});

await step('closing the form without saving leaves the old entry exactly as it was', async () => {
  await page.getByRole('button', { name: 'Close' }).filter({ visible: true }).first().click();
  await wait(1500);
  const t = await bodyText();
  if (!/140/.test(t)) throw new Error('stock changed without saving: ' + t.slice(0, 300));
  if (/Cancelled/i.test(t)) throw new Error('the entry shows as Cancelled although nothing was saved');
  if ((await page.getByRole('button', { name: 'Edit entry' }).count()) < 1) throw new Error('the entry lost its Edit button');
});

await step('Edit again and save the corrected quantity 25', async () => {
  await page.getByRole('button', { name: 'Edit entry' }).first().click();
  await page.getByText(/Editing #/).waitFor({ timeout: 15000 });
  await page.getByLabel('Quantity').fill('25');
  await button('Save').click();
  await wait(3500);
});

await step('stock is 125 and the edited entry leaves no Cancelled copy', async () => {
  if (!/Bardana/.test((await bodyText()).slice(0, 2000))) {
    await page.getByText('Bardana', { exact: true }).filter({ visible: true }).first().click().catch(() => {});
    await wait(1500);
  }
  const t = await bodyText();
  if (!/125/.test(t)) throw new Error('stock is not 125: ' + t.slice(0, 500));
  if (/Cancelled/i.test(t)) throw new Error('the replaced entry still shows as Cancelled');
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});

await browser.close();
console.log(failed ? '\nFAILED' : `\n${passed} steps passed`);
process.exit(failed ? 1 : 0);
