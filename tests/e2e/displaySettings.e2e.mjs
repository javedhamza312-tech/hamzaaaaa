/**
 * Browser test (against the Firebase EMULATORS, never the real project) of the new general settings:
 * decimals, currency symbol and stock valuation method in Business Settings, and the backup reminder.
 *
 * How to run (from the project folder), same set-up as appFlow.e2e.mjs:
 *   1. npm i --no-save playwright-core        (Chrome must be installed)
 *   2. npx firebase-tools@15 emulators:start --only auth,firestore --project demo-hisabui
 *   3. VITE_USE_EMULATORS=true npx vite --port 3999     (firebase.ts must point at the emulator ports: auth 9099, firestore 8090)
 *   4. node tests/e2e/displaySettings.e2e.mjs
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
page.on('dialog', (d) => d.accept());
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1200) => page.waitForTimeout(ms);
const bodyText = () => page.locator('body').innerText();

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
const openBusinessSettings = async () => {
  await button('More').click();
  await wait();
  await page.getByText('Settings', { exact: true }).first().click();
  await wait();
  await page.getByText('Business Settings', { exact: true }).first().click();
  await page.locator('#amount-decimals').waitFor({ timeout: 8000 });
};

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
  await wait(3000);
});

await step('defaults: amounts read with 2 decimals and the currency code', async () => {
  await openBusinessSettings();
  if ((await page.locator('#amount-decimals').inputValue()) !== '2') throw new Error('decimals default is not 2');
  if ((await page.locator('#currency-symbol').inputValue()) !== '') throw new Error('symbol default is not empty');
  if ((await page.locator('#stock-method').inputValue()) !== 'weighted_avg') throw new Error('method default is not AVCO');
});

await step('save 0 decimals, symbol "Rs" and FIFO', async () => {
  await page.locator('#amount-decimals').selectOption('0');
  await page.locator('#currency-symbol').fill('Rs');
  await page.locator('#stock-method').selectOption('fifo');
  await button('Save Business Settings').click();
  await page.getByText('Business settings & localization preferences saved.').waitFor({ timeout: 10000 });
});

await step('amounts now read with the symbol and no decimals', async () => {
  await button('Dashboard').click();
  await wait(2000);
  const text = await bodyText();
  if (!/Rs 0(?![.\d])/.test(text)) throw new Error('no "Rs 0" on the dashboard');
  if (/PKR 0\.00/.test(text)) throw new Error('still shows "PKR 0.00"');
});

await step('the settings are kept after a reload', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Dashboard').waitFor({ timeout: 45000 });
  await wait(3000);
  await openBusinessSettings();
  if ((await page.locator('#amount-decimals').inputValue()) !== '0') throw new Error('decimals not kept');
  if ((await page.locator('#currency-symbol').inputValue()) !== 'Rs') throw new Error('symbol not kept');
  if ((await page.locator('#stock-method').inputValue()) !== 'fifo') throw new Error('method not kept');
});

await step('Balance Sheet and Inventory open with FIFO and no page error', async () => {
  const before = pageErrors.length;
  await button('Inventory').click();
  await wait(1500);
  await page.getByText('Valuation').first().click().catch(() => {});
  await button('Reports').click();
  await wait(1200);
  await page.getByText(/Balance Sheet/).first().click();
  await wait(1500);
  await page.keyboard.press('Escape');
  if (pageErrors.length > before) throw new Error(pageErrors[before]);
});

await step('the decimals menu offers only 0, 1 or 2 (the rules refuse anything else, see the rules tests)', async () => {
  await openBusinessSettings();
  const options = await page.locator('#amount-decimals option').allTextContents();
  if (options.length !== 3) throw new Error(`expected 3 choices, got ${options.length}`);
});

await step('backup reminder: off by default, then a reminder after turning it on', async () => {
  if (await page.getByText(/^Backup reminder:/).count()) throw new Error('a reminder shows although it is off');
  await button('More').click();
  await wait();
  await page.getByText('Settings', { exact: true }).first().click();
  await wait();
  await page.getByText('Backup & Data', { exact: true }).first().click();
  await page.locator('#backup-reminder').waitFor({ timeout: 8000 });
  await page.locator('#backup-reminder').selectOption('daily');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Dashboard').waitFor({ timeout: 45000 });
  await page.getByText(/Backup reminder: no backup has been saved from this device yet\./).waitFor({ timeout: 15000 });
});

await step('"Later" hides the reminder for this visit', async () => {
  await button('Later').click();
  await wait(500);
  if (await page.getByText(/^Backup reminder:/).count()) throw new Error('reminder still showing');
});

await step('"Back up now" saves a file and clears the reminder', async () => {
  // "Later" lasts for this visit (the tab); a new visit shows the reminder again.
  await page.evaluate(() => sessionStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Dashboard').waitFor({ timeout: 45000 });
  await page.getByText(/^Backup reminder:/).waitFor({ timeout: 15000 });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), button('Back up now').click()]);
  if (!download.suggestedFilename().endsWith('.json')) throw new Error('downloaded file is not a .json backup');
  await wait(1500);
  if (await page.getByText(/^Backup reminder:/).count()) throw new Error('reminder still showing after a backup');
});

await step('no page errors during the whole run', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});

await browser.close();
console.log(failed ? '\nFAILED' : `\n${passed} steps passed`);
process.exit(failed ? 1 : 0);
