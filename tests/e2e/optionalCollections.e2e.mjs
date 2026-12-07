/**
 * Browser test (against the Firebase EMULATORS, never the real project): add-on screens (instalments, payroll) must
 * never show the red error banner ("Unable to save or access this record...") when the database rules do not know them yet
 * (for example right after a release, before the rules are deployed).
 * Run it with OLD rules:  RULES_FILE=<an older firestore.rules> node tests/e2e/optionalCollections.e2e.mjs
 * Same set-up as optionalCollections.e2e.mjs.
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

// The red error banner (its text differs between the emulator and production, its Dismiss button does not).
const banner = () => page.getByText('Dismiss', { exact: true }).count();

await step('with the database rules NOT updated for instalments and payroll, no error banner appears on load', async () => {
  await wait(2500);
  if (await banner()) throw new Error('the error banner is showing on the dashboard');
});

await step('Staff Payroll opens, empty, with no error banner', async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Staff Payroll').filter({ visible: true }).first().click(); await wait(2500);
  if (!(await page.getByText('Add your staff first').count())) throw new Error('payroll page did not open');
  if (await banner()) throw new Error('the error banner is showing on Staff Payroll');
});

await step('Instalments opens, empty, with no error banner', async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Instalments (Qist)').filter({ visible: true }).first().click(); await wait(2500);
  if (!(await page.getByText('No instalment plans yet').count())) throw new Error('instalments page did not open');
  if (await banner()) throw new Error('the error banner is showing on Instalments');
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
