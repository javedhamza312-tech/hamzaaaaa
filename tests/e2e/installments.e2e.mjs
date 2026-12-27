/**
 * Browser test (against the Firebase EMULATORS, never the real project) of customer instalments (qist):
 * make a plan of 3 for a customer -> all overdue, the dashboard warns -> a receipt of 150 is counted against
 * the oldest instalments -> still right after a reload.
 * Same set-up as installments.e2e.mjs; run: node tests/e2e/installments.e2e.mjs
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


await step('add a customer', async () => {
  await button('Transactions').click(); await button('Sales').click(); await wait(2000);
  await button('Add Customer').click(); await wait(800); await button('Add Manually').click(); await wait(600);
  await page.getByPlaceholder(/name/i).filter({ visible: true }).first().fill('Ali Traders');
  await page.getByPlaceholder('+92 300 1234567').fill('0300 1234567');
  await page.getByRole('button', { name: /Save/ }).filter({ visible: true }).last().click(); await wait(3000);
  // the new customer opens an empty invoice; a reload leaves it behind (nothing in it was saved)
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(3000);
});

await step('make a plan: 300 in 3 monthly instalments from a date long ago', async () => {
  await button('More').click(); await wait(800);
  await page.getByText('Instalments (Qist)').filter({ visible: true }).first().click(); await wait(800);
  await page.getByRole('button', { name: /New instalment plan/ }).click(); await wait(800);
  await pickFrom(page.getByLabel('Customer'), 'Ali Traders');
  await page.getByLabel('Title').fill('Fridge');
  await page.getByLabel('Total Amount').fill('300');
  await page.getByLabel('No. of Instalments').fill('3');
  await page.getByLabel('First Due Date').fill('2026-01-10');
  await page.getByLabel('Count Receipts From').fill('2026-01-01'); await wait(600);
  const t = await bodyText();
  if (!/add up to the total/.test(t)) throw new Error('schedule does not add up: ' + t.slice(0, 400));
  await button('Save').click(); await wait(2500);
  const card = page.getByTestId('installment-plan').first();
  const text = await card.innerText();
  if (!/Ali Traders/.test(text) || !/3 overdue/.test(text)) throw new Error('plan card: ' + text);
});

await step('the dashboard warns about overdue instalments', async () => {
  await button('Dashboard').click(); await wait(1500);
  const t = await page.getByTestId('installment-alert').innerText();
  if (!/300/.test(t)) throw new Error('alert: ' + t);
});

await step('Receive payment opens the receipt for Ali; 150 is counted against the oldest instalments', async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Instalments (Qist)').filter({ visible: true }).first().click(); await wait(800);
  await page.getByTestId('installment-plan').first().locator('button').first().click(); await wait(500);
  await button('Receive payment').click(); await wait(1500);
  await page.getByText('Total', { exact: false }).filter({ visible: true }).first().locator('xpath=..').locator('input').first().fill('150');
  await button('Save').click(); await wait(4000);
  await button('More').click(); await wait(600);
  await page.getByText('Instalments (Qist)').filter({ visible: true }).first().click(); await wait(1000);
  const card = page.getByTestId('installment-plan').first();
  const t1 = await card.innerText();
  if (!t1.includes('150.00 / PKR 300.00')) throw new Error('progress: ' + t1);
  if (!/2 overdue/.test(t1)) throw new Error('overdue count: ' + t1);
});

await step('the plan is the same after a reload', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(4000);
  await button('More').click(); await wait(600);
  await page.getByText('Instalments (Qist)').filter({ visible: true }).first().click(); await wait(1200);
  const t = await page.getByTestId('installment-plan').first().innerText();
  if (!/Ali Traders/.test(t) || !/2 overdue/.test(t)) throw new Error('after reload: ' + t);
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
