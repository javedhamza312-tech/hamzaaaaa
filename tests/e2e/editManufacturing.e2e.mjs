/**
 * Browser test (EMULATORS only) of correcting a Manufacturing Journal in place: nothing changes until Save,
 * closing the form leaves the entry alone, saving replaces it (same number) and leaves no Cancelled copy,
 * and stock of the materials and the finished item come out right.
 * Run (same set-up as editStockEntry.e2e.mjs): node tests/e2e/editManufacturing.e2e.mjs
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
const context = await browser.newContext({ viewport: { width: 1366, height: 800 } });
await context.addInitScript(() => localStorage.setItem('hp-tour-off', '1'));
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)));
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1200) => page.waitForTimeout(ms);
const bodyText = () => page.locator('body').innerText();
const field = (label) => page.getByText(label, { exact: true }).filter({ visible: true }).last().locator('xpath=..').locator('input').first();

// The pick-lists are searchable pop-ups now (not native selects): open one and tap the choice.
const pickFrom = async (trigger, text) => {
  await trigger.click();
  const sheet = trigger.page().getByRole('dialog').last();
  const search = sheet.getByLabel('Search');
  if (await search.count()) await search.fill(text);
  await sheet.getByRole('button', { name: text }).first().click();
};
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

const product = async (name, qty, rate) => {
  await button('Inventory').click();
  await button('Add Product').click();
  await field('Product Name *').fill(name);
  await field('Opening Qty').fill(String(qty));
  await field('Purchase Rate').fill(String(rate));
  await button('Save').click();
  await wait(2500);
};
await step('add Cloth (100 at 10) and Shirt (0)', async () => {
  await product('Cloth', 100, 10);
  await product('Shirt', 0, 0);
});

await step('make 10 Shirts from 20 Cloth', async () => {
  await button('Dashboard').click();
  await wait(800);
  await page.getByRole('button', { name: 'Open quick actions menu' }).click();
  await page.getByRole('menuitem', { name: /Manufacturing Journal/ }).click();
  await pickFrom(page.getByLabel('Consumed item 1', { exact: true }), 'Cloth');
  await page.getByLabel('Consumed item 1 quantity').fill('20');
  await pickFrom(page.getByLabel('Produced item 1', { exact: true }), 'Shirt');
  await page.getByLabel('Produced item 1 quantity').fill('10');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await wait(4000);
});

const openProduct = async (name) => {
  await button('Inventory').click();
  await wait(800);
  await page.getByText(name, { exact: true }).filter({ visible: true }).first().click();
  await wait(1500);
};

await step('Cloth page: stock 80 and the manufacturing entry has an Edit button', async () => {
  await openProduct('Cloth');
  const t = await bodyText();
  if (!/80.00/.test(t)) throw new Error('Cloth stock is not 80: ' + t.slice(0, 300));
  if ((await page.getByRole('button', { name: 'Edit entry' }).count()) < 1) throw new Error('no Edit entry button on the manufacturing entry');
});

await step('Edit opens the journal filled in; closing it changes nothing', async () => {
  await page.getByRole('button', { name: 'Edit entry' }).first().click();
  await page.getByText(/Edit Manufacturing Journal #/).waitFor({ timeout: 15000 });
  const q = await page.getByLabel('Consumed item 1 quantity').inputValue();
  if (q !== '20') throw new Error('consumed quantity not prefilled: ' + q);
  await page.getByLabel('Close', { exact: true }).click();
  await wait(1500);
  const t = await bodyText();
  if (!/80.00/.test(t)) throw new Error('stock changed without saving: ' + t.slice(0, 300));
  if (/Cancelled/i.test(t)) throw new Error('shows Cancelled although nothing was saved');
});

await step('save 30 Cloth for 10 Shirts: Cloth 70, same number, no Cancelled copy', async () => {
  await page.getByRole('button', { name: 'Edit entry' }).first().click();
  await page.getByText(/Edit Manufacturing Journal #/).waitFor({ timeout: 15000 });
  await page.getByLabel('Consumed item 1 quantity').fill('30');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await wait(4500);
  const t = await bodyText();
  if (/Could not|Unable|Failed|already used/i.test(t)) throw new Error('error shown: ' + (t.match(/(Could not|Unable|Failed|already used).{0,100}/i) || [''])[0]);
  if (!/70.00/.test(t)) throw new Error('Cloth stock is not 70: ' + t.slice(0, 400));
  if (/Cancelled/i.test(t)) throw new Error('the replaced entry still shows as Cancelled');
  if (!/MFG/.test(t)) throw new Error('the entry number is missing');
});

await step('Duplicate in the editor makes a NEW journal; the old one stays', async () => {
  await page.getByRole('button', { name: 'Edit entry' }).first().click();
  await page.getByText(/Edit Manufacturing Journal #/).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Duplicate' }).click();
  if ((await page.getByText(/Edit Manufacturing Journal #/).count()) > 0) throw new Error('still says Edit after Duplicate');
  const q = await page.getByLabel('Consumed item 1 quantity').inputValue();
  if (q !== '30') throw new Error('items not copied: ' + q);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await wait(4500);
  const t = await bodyText();
  if (/Could not|Unable|Failed|already used/i.test(t)) throw new Error('error shown: ' + t.slice(0, 300));
  if (!/40.00/.test(t)) throw new Error('Cloth stock is not 40 after the copy: ' + t.slice(0, 400));
  if (/Cancelled/i.test(t)) throw new Error('the original shows as Cancelled');
});

await step('Shirt stock is still 10 (not doubled)', async () => {
  await button('Inventory').click();
  await wait(800);
  await openProduct('Shirt');
  const t = await bodyText();
  if (!/10.00/.test(t) || /20.00 /.test(t.slice(0, 400))) throw new Error('Shirt stock is wrong: ' + t.slice(0, 400));
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});

await browser.close();
console.log(failed ? '\nFAILED' : `\n${passed} steps passed`);
process.exit(failed ? 1 : 0);
