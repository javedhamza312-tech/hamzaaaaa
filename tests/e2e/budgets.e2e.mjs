/**
 * Browser test (against the Firebase EMULATORS, never the real project) of spending limits:
 * set a monthly limit on an expense account -> post an expense over 80% -> the dashboard warns ->
 * the limit is still there after a reload -> Escape closes an untouched form but not a typed one.
 * Same set-up as budgets.e2e.mjs; run: node tests/e2e/budgets.e2e.mjs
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


const openExpenseForm = async () => {
  await page.getByRole('button', { name: 'Open quick actions menu' }).click(); await wait(500);
  await page.getByText('Create Expense', { exact: true }).filter({ visible: true }).first().click(); await wait(1200);
};

await step('open Spending Limits and set Operating Expenses to 1000', async () => {
  await button('More').click(); await wait(800);
  await page.getByText('Settings', { exact: true }).filter({ visible: true }).first().click(); await wait(800);
  await page.getByText('Spending Limits (Budget)').filter({ visible: true }).first().click(); await wait(1000);
  const input = page.getByLabel(/^Operating Expenses monthly limit$/).first();
  await input.fill('1000');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await page.getByText('Limits saved.').waitFor({ timeout: 15000 });
});

await step('an expense of 850 on Operating Expenses shows 85% and a warning on the dashboard', async () => {
  await button('Dashboard').click(); await wait(1000);
  await page.getByTestId('budget-alert').waitFor({ state: 'detached', timeout: 2000 }).catch(() => {});
  if (await page.getByTestId('budget-alert').count()) throw new Error('warning before any spending');
  await openExpenseForm();
  const select = page.locator('select').filter({ visible: true }).filter({ has: page.locator('option', { hasText: /^Operating Expenses/ }) }).first();
  await select.selectOption({ label: await page.locator('option', { hasText: /^Operating Expenses/ }).first().innerText() });
  await page.getByLabel('Amount').first().fill('850');
  await button('Save').click(); await wait(3500);
  await button('Dashboard').click(); await wait(1500);
  const t = await page.getByTestId('budget-alert').innerText();
  if (!/850/.test(t) || !/85%/.test(t)) throw new Error('warning text: ' + t);
});

await step('the limit survives a reload', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(4000);
  if (!(await page.getByTestId('budget-alert').count())) throw new Error('warning gone after reload');
});

await step('Escape closes an untouched form but not one with typing in it', async () => {
  await openExpenseForm();
  await page.keyboard.press('Escape'); await wait(600);
  if (await page.getByRole('dialog').count()) throw new Error('untouched form did not close');
  await openExpenseForm();
  await page.getByLabel('Amount').first().fill('5');
  await page.keyboard.press('Escape'); await wait(600);
  if (!(await page.getByRole('dialog').count())) throw new Error('typed form closed on Escape');
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
