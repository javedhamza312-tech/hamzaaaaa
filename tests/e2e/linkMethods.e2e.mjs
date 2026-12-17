/**
 * Browser test (against the Firebase EMULATORS): one person, several ways to sign in, one set of books.
 * Run: node tests/e2e/linkMethods.e2e.mjs
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089';
const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }) });

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
for (const [width, height] of [[390, 800], [1366, 800]]) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(() => localStorage.setItem('hp-tour-off', '1'));
  const page = await context.newPage();
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const email = `link-${width}-${Date.now()}@example.com`;
  const google = `g-${width}-${Date.now()}@example.com`;
  const openMethods = async () => {
    await (width < 1024 ? button('More') : button('Menu').or(button('More'))).click();
    await page.getByText('Settings', { exact: true }).filter({ visible: true }).first().click();
    await page.getByText('Sign-in Methods', { exact: true }).filter({ visible: true }).first().click();
    await page.getByText('Every method added here opens this same account').waitFor({ timeout: 15000 });
  };
  const usePopup = async (opener, address) => {
    const [popup] = await Promise.all([context.waitForEvent('page', { timeout: 30000 }), opener()]);
    await popup.waitForLoadState();
    const add = popup.getByText('Add new account');
    const known = popup.getByText(address);
    await add.or(known).first().waitFor({ timeout: 30000 });
    if (await known.count()) await known.first().click();
    else {
      await add.click();
      await popup.locator('#email-input').fill(address);
      await popup.locator('#display-name-input').fill('Test Person');
      await popup.locator('#sign-in').click();
    }
  };
  try {
    await page.goto(APP, { waitUntil: 'domcontentloaded' });
    await page.getByText('Create a new account').click({ timeout: 90000 });
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill('Emulator-only-123');
    await button('Create account').click();
    await page.getByText('Verify your email').waitFor({ timeout: 60000 });
    const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
    await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
    await button('I have verified my email').click();
    await button('Dashboard').waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    await openMethods();

    const [dropped] = await Promise.all([context.waitForEvent("page", { timeout: 30000 }), button("Add Google").click()]);
    await dropped.close();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(2500);
    check(await button("Add Google").isEnabled(), `${width}: cancelling leaves the buttons usable`);

    await usePopup(() => button("Add Google").click(), google);
    await page.getByText('Sign-in method added.').waitFor({ timeout: 30000 });
    check(true, `${width}: Google added to the account`);
    check((await button('Add Facebook').count()) === 1 && (await button('Add Apple').count()) === 1, `${width}: Facebook and Apple can still be added`);

    const number = `+92300${String(Date.now()).slice(-7)}`;
    await page.getByLabel('Mobile number').fill(number);
    await button('Send code').click();
    await page.getByLabel('Verification code').waitFor({ timeout: 30000 });
    const { verificationCodes } = await (await fetch(`${AUTH}/verificationCodes`)).json();
    await page.getByLabel('Verification code').fill(verificationCodes.reverse().find((c) => c.phoneNumber === number).code);
    await button('Verify').click();
    await page.getByText('Mobile number added.').waitFor({ timeout: 30000 });
    check(true, `${width}: mobile number added to the same account`);

    // Sign out, come back with Google: it must be the same account.
    await page.evaluate(() => indexedDB.deleteDatabase('firebaseLocalStorageDb'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await usePopup(() => page.getByRole('button', { name: /Continue with Google/ }).click({ timeout: 60000 }), google);
    await button('Dashboard').waitFor({ timeout: 60000 });
    await (width < 1024 ? button('More') : button('Menu').or(button('More'))).click();
    await page.getByTestId('more-account-card').waitFor({ timeout: 15000 });
    check((await page.getByTestId('more-account-card').innerText()).includes(email), `${width}: Google sign-in opens the first account`);
  } catch (error) {
    check(false, `${width}: ${error.message.split("\n").slice(0, 6).join(" / ")}`);
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
