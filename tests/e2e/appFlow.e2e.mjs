/**
 * Browser test of the whole app against the Firebase EMULATORS (never the real project).
 *
 * Covers: sign up, the free trial, Buy Subscription, trial over → expired screen, Check again does not let
 * anyone in, wrong / right access PIN, and that Urdu mode leaves no fixed English text behind.
 *
 * How to run (from the project folder):
 *   1. npm i --no-save playwright-core        (Chrome must be installed)
 *   2. start the emulators:  npx firebase-tools@15 emulators:start --only auth,firestore --project demo-hisabui
 *   3. start the app:        VITE_USE_EMULATORS=true npx vite --port 3999
 *   4. APP_PIN=<any test PIN> node tests/e2e/appFlow.e2e.mjs   (the script registers that PIN in the emulator itself)
 * The app's firebase.ts must point at the emulator ports used below (auth 9099, firestore 8090).
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8090';
const PIN = process.env.APP_PIN;
if (!PIN) throw new Error('Set APP_PIN to a test PIN; it is registered in the emulator as unlockPins/<sha256>.');

const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});

// The owner registers a PIN by adding a document named after its SHA-256 (the emulator's "owner" token skips the rules).
const fingerprint = (await import('node:crypto')).createHash('sha256').update(PIN).digest('hex');
const added = await fetch(`${FIRESTORE}/v1/projects/demo-hisabui/databases/(default)/documents/unlockPins?documentId=${fingerprint}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
  body: JSON.stringify({ fields: { note: { stringValue: 'e2e test PIN' } } }),
});
if (!added.ok && added.status !== 409) throw new Error('could not register the test PIN: ' + added.status);

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)));
page.on('dialog', (d) => d.accept());
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1500) => page.waitForTimeout(ms);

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
    console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 300));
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

await step('during the trial there is no expired screen', async () => {
  if (await page.getByText('Trial Period/Subscription Expired').count()) throw new Error('expired too early');
});

await step('More > Buy Subscription: plans, price and honest "not connected" notes', async () => {
  await button('More').click();
  await wait();
  await page.getByText('Buy Subscription', { exact: true }).first().click();
  for (const t of ['Complete accounting package', 'Price: PKR 12,000', 'Already Purchased?']) await page.getByText(t).first().waitFor({ timeout: 5000 });
  await page.getByRole('radio', { name: '3', exact: true }).click();
  await page.getByText('Price: PKR 36,000').waitFor({ timeout: 3000 });
  await button('Buy').click();
  await page.getByText('Online payment is not switched on yet').waitFor({ timeout: 3000 });
});

await step('Accounts and Transactions show their summary cards', async () => {
  await button('Accounts').click();
  await page.getByTestId('account-summary').waitFor({ timeout: 5000 });
  await button('Transactions').click();
  await page.getByTestId('invoice-summary').waitFor({ timeout: 5000 });
});

await step('Dashboard, Inventory, More and the report search show their new parts', async () => {
  await button('Dashboard').click();
  // The three headline cards are for phones; on a laptop the page already shows the same numbers.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('glance').waitFor({ state: 'visible', timeout: 5000 });
  await page.setViewportSize({ width: 1366, height: 800 });
  await button('Inventory').click();
  await page.getByTestId('stock-summary').waitFor({ timeout: 5000 });
  await button('More').click();
  await page.getByTestId('more-account-card').waitFor({ timeout: 5000 });
  await button('Reports').click();
  await page.getByLabel('Search reports').fill('aging');
  await page.getByText('AR / AP Aging Report').waitFor({ timeout: 3000 });
  if (await page.getByText('Day Book').count()) throw new Error('search did not narrow the list');
  await page.getByLabel('Search reports').fill('');
});

await step('main reports open without a page error', async () => {
  const before = pageErrors.length;
  await button('Reports').click();
  await wait();
  for (const r of ['Trial Balance', 'Expense Analytics', 'Day Book', 'Cash Book', 'Bank Book']) {
    const link = page.getByText(new RegExp(r)).first();
    if (!(await link.count())) throw new Error(`report "${r}" is missing`);
    await link.click();
    await wait(800);
    await page.keyboard.press('Escape');
    await button('Reports').click();
    await wait(400);
  }
  if (pageErrors.length > before) throw new Error(pageErrors[before]);
});

await step('Urdu mode leaves no fixed English text on the main screens', async () => {
  await page.getByRole('button', { name: 'اردو' }).first().click();
  await wait(2000);
  const names = { dashboard: 'ڈیش بورڈ', accounts: 'اکاؤنٹس', transactions: 'لین دین', inventory: 'انوینٹری', reports: 'رپورٹس', more: 'مزید' };
  const left = new Set();
  for (const name of Object.values(names)) {
    await page.getByRole('button', { name }).filter({ visible: true }).first().click();
    await wait(1200);
    const found = await page.evaluate(() => {
      const out = [];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const el = n.parentElement;
        if (!el || ['SCRIPT', 'STYLE'].includes(el.tagName) || el.closest('.paper')) continue;
        const t = n.nodeValue.replace(/\s+/g, ' ').trim();
        if (/[A-Za-z]{3,}/.test(t) && !/[؀-ۿ]/.test(t)) out.push(t);
      }
      return out;
    });
    // Business names, currency codes and numbers typed by the user are not translated on purpose.
    for (const t of found) if (!/^(PKR|My Business)/.test(t) && !/^[A-Z]{2,4}-\d+$/.test(t) && !t.includes('@')) left.add(t);
  }
  if (left.size) throw new Error(`untranslated: ${[...left].slice(0, 6).join(' | ')}`);
  await page.locator('header').getByText('EN', { exact: true }).first().click();
  await wait(1500);
});

await step('trial over: expired screen, Check again does not let in', async () => {
  await page.evaluate(() => { Date.now = () => new Date('2027-03-01').getTime(); });
  await button('Dashboard').click();
  await page.getByText('Trial Period/Subscription Expired').waitFor({ timeout: 5000 });
  await button('Check again').click();
  await page.getByText('No active subscription was found').waitFor({ timeout: 3000 });
  if (await button('Dashboard').count()) throw new Error('got into the app without a subscription');
});

await step('wrong PIN is refused, the right PIN unlocks, and it is remembered', async () => {
  await page.getByPlaceholder('Enter PIN').fill(PIN + '0');
  await button('Unlock').click();
  await page.getByText('Wrong PIN').waitFor({ timeout: 3000 });
  await page.getByPlaceholder('Enter PIN').fill(PIN);
  await button('Unlock').click();
  await button('Dashboard').waitFor({ timeout: 5000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Dashboard').waitFor({ timeout: 30000 });
});

await browser.close();
console.log(failed ? '\nFAILED' : `\n${passed} steps passed`);
process.exit(failed ? 1 : 0);
