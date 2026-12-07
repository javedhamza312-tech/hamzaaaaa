/**
 * Browser test (against the Firebase EMULATORS, never the real project) of the quick sign-in page: a visitor who is not
 * signed in loads the sign-in page WITHOUT the database code, signing up opens the app, a reload goes straight to the
 * app, logging out brings the quick sign-in page back, and signing in again works.
 * Run: node tests/e2e/loginGate.e2e.mjs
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
const requested = [];
page.on('request', (r) => requested.push(r.url()));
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

const email = `gate-${Date.now()}@example.com`;
const password = 'Emulator-only-123';
const loginShown = () => page.getByText('Create a new account').waitFor({ timeout: 90000 });
const dbDownloaded = () => requested.some((u) => /vendor-firestore|BookContext|firebase_firestore/.test(u));

await step('a visitor who is not signed in gets the sign-in page without the database code', async () => {
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await loginShown();
  await wait(200);
  if (dbDownloaded()) throw new Error('the database code was downloaded before signing in');
});

await step('signing up opens the app (the app is fetched on demand)', async () => {
  await page.getByText('Create a new account').click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await button('Create account').click();
  await page.getByText('Verify your email').waitFor({ timeout: 60000 });
  const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
  await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
  await button('I have verified my email').click();
  await button('Dashboard').waitFor({ timeout: 60000 });
  await wait(2500);
  if (!dbDownloaded()) throw new Error('the app did not load the database code');
});

await step('this device remembers the sign-in, and a reload goes straight to the app', async () => {
  if ((await page.evaluate(() => localStorage.getItem('hp-returning'))) !== '1') throw new Error('hp-returning not set');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Dashboard').waitFor({ timeout: 60000 });
});

await step('logging out shows the sign-in page and forgets the device', async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Log out').filter({ visible: true }).first().click();
  await loginShown();
  if ((await page.evaluate(() => localStorage.getItem('hp-returning'))) !== null) throw new Error('hp-returning still set after log out');
});

await step('after a reload the quick sign-in page is back, still without the database code', async () => {
  requested.length = 0;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await loginShown();
  await wait(200);
  if (dbDownloaded()) throw new Error('the database code was downloaded before signing in');
});

await step('signing in with the same email and password opens the app', async () => {
  await page.getByText('Create a new account').click().catch(() => undefined);
  const again = page.getByText('I already have an account');
  if (await again.count()) await again.click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await button('Sign in with Email').click();
  await button('Dashboard').waitFor({ timeout: 60000 });
});

await step('a wrong password shows a message and stays on the sign-in page', async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Log out').filter({ visible: true }).first().click();
  await loginShown();
  const again = page.getByText('I already have an account');
  if (await again.count()) await again.click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('wrong-password-1');
  await button('Sign in with Email').click(); await wait(2500);
  if (await button('Dashboard').count()) throw new Error('signed in with a wrong password');
  if (!/password|incorrect|invalid|credential/i.test(await bodyText())) throw new Error('no error message shown');
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
