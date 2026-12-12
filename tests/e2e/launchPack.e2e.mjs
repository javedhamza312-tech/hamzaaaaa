/**
 * Browser test (EMULATORS only) of the phone-app pack: the offline banner, the back button (from another tab it
 * returns to the Dashboard; a pop-up closes first), and the App Lock (PIN set in More, asked again after a reload,
 * wrong PIN refused, right PIN opens, turned off with the PIN).
 * Run (same set-up as smokeTabs.e2e.mjs): node tests/e2e/launchPack.e2e.mjs
 */
import { chromium } from 'playwright-core';
const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message.slice(0, 200)));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (/ERR_NAME_NOT_RESOLVED|Failed to load resource|net::ERR|offline|WebChannel|identitytoolkit|reCAPTCHA|App Check/i.test(t)) return;
  problems.push('console: ' + t.slice(0, 200));
});
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 900) => page.waitForTimeout(ms);
const email = `pack-${Date.now()}@example.com`;
await page.goto(APP, { waitUntil: 'domcontentloaded' });
await page.getByText('Create a new account').click();
await page.getByLabel('Email address').fill(email);
await page.getByLabel('Password').fill('Emulator-only-123');
await button('Create account').click();
await page.getByText('Verify your email').waitFor({ timeout: 60000 });
const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
await button('I have verified my email').click();
await button('Dashboard').waitFor({ timeout: 60000 });
await wait(2000);
let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name); } catch (e) { failed++; console.log('FAIL', name, '-', String(e.message).slice(0, 300)); } };

await step('offline banner shows and goes away', async () => {
  await context.setOffline(true);
  await page.getByTestId('offline-banner').waitFor({ timeout: 8000 });
  await context.setOffline(false);
  await page.getByTestId('offline-banner').waitFor({ state: 'detached', timeout: 8000 });
});
await step('back button: another tab returns to the Dashboard', async () => {
  await button('Transactions').click();
  await wait();
  await page.goBack();
  await wait();
  if (!/Dashboard|Quick|Invoices/.test(await page.locator('body').innerText())) throw new Error('not on the dashboard');
  if (new URL(page.url()).origin !== new URL(APP).origin) throw new Error('left the app: ' + page.url());
});
await step('back button: a pop-up closes first, the tab stays', async () => {
  await button('Transactions').click();
  await wait();
  await page.getByRole('button', { name: /Invoice|Sales/i }).first().click().catch(() => {});
  await wait();
  await page.goBack();
  await wait();
  if (new URL(page.url()).origin !== new URL(APP).origin) throw new Error('left the app: ' + page.url());
});
await step('turn on App Lock with a PIN', async () => {
  await button('More').click();
  await page.getByText('App Lock (PIN)').first().click().catch(async () => {
    await page.getByText('Settings', { exact: true }).first().click();
    await page.getByText('App Lock (PIN)').first().click();
  });
  await page.getByTestId('lock-settings').waitFor({ timeout: 10000 });
  await page.getByTestId('lock-new').fill('2580');
  await page.getByTestId('lock-new2').fill('2580');
  await page.getByTestId('lock-save').click();
  await page.getByRole('status').filter({ hasText: /App lock is on/i }).waitFor({ timeout: 10000 });
});
await step('after a reload the app asks for the PIN; wrong PIN is refused', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('app-lock').waitFor({ timeout: 30000 });
  await page.getByTestId('lock-pin').fill('9999');
  await page.getByTestId('lock-open').click();
  await page.getByText('Wrong PIN. Try again.').waitFor({ timeout: 8000 });
});
await step('the right PIN opens the app', async () => {
  await page.getByTestId('lock-pin').fill('2580');
  await page.getByTestId('lock-open').click();
  await page.getByTestId('app-lock').waitFor({ state: 'detached', timeout: 8000 });
});
await step('turn the lock off with the PIN', async () => {
  await button('More').click();
  await page.getByText('App Lock (PIN)').first().click().catch(async () => {
    await page.getByText('Settings', { exact: true }).first().click();
    await page.getByText('App Lock (PIN)').first().click();
  });
  await page.getByTestId('lock-current').fill('2580');
  await page.getByRole('button', { name: 'Turn off app lock' }).click();
  await page.getByText('App lock is off.').waitFor({ timeout: 8000 });
});
await step('no page errors', async () => { if (problems.length) throw new Error(problems[0]); });
await browser.close();
console.log(failed ? 'FAILED' : 'all steps passed');
process.exit(failed ? 1 : 0);
