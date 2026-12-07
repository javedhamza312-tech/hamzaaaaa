/**
 * Browser test (against the Firebase EMULATORS, never the real project): date boxes read in the
 * business's format (DD-MM-YYYY) whatever the browser language is, and picking a date still works.
 * Same set-up as dateFormat.e2e.mjs; run: node tests/e2e/dateFormat.e2e.mjs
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


await step('Reports date boxes show DD-MM-YYYY and take a picked date', async () => {
  await button('Reports').click(); await wait(1500);
  await page.getByText('Trial Balance', { exact: true }).filter({ visible: true }).first().click(); await wait(1500);
  const from = page.getByLabel('From date').first();
  await from.fill('2026-03-05'); await wait(600);
  const box = from.locator('xpath=..');
  const text = await box.innerText();
  if (!/05-03-2026/.test(text)) throw new Error('box shows: ' + text);
  if (text.includes('03/05/2026')) throw new Error('browser format leaked: ' + text);
});

await step('the Transactions date filter shows DD-MM-YYYY and can be cleared', async () => {
  await button('Transactions').click(); await wait(1500);
  const from = page.getByLabel('From Date').first();
  await from.fill('2026-01-31'); await wait(500);
  const box = from.locator('xpath=..');
  if (!/31-01-2026/.test(await box.innerText())) throw new Error('box shows: ' + (await box.innerText()));
  await box.getByRole('button', { name: 'Clear date' }).click(); await wait(500);
  if (/31-01-2026/.test(await box.innerText())) throw new Error('date not cleared');
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
