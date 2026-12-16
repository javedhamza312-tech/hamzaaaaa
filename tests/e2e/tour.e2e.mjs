/**
 * Browser test (against the Firebase EMULATORS): the first-visit guide. A new person follows the arrows, pressing the
 * real buttons, and ends with their first account. Run: node tests/e2e/tour.e2e.mjs
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089';
const SHOTS = process.env.SHOTS || '.';
const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }) });
fs.mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
let failed = 0;
for (const [width, height] of [[360, 740], [1366, 800]]) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const email = `tour-${width}-${Date.now()}@example.com`;
  const guide = page.getByRole('dialog', { name: 'App guide' });
  const sees = async (words, shot) => {
    await guide.getByText(words).waitFor({ timeout: 20000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/tour-${shot}-${width}.png` });
  };
  const tap = (name) => page.locator(`[data-tour="${name}"]`).filter({ visible: true }).first().click();
  const next = () => page.getByTestId('tour-next').click();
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
    await sees('Welcome!', '1-welcome');
    await next();
    // The + and the mic are explained where they are on screen.
    for (let i = 0; i < 2 && !(await guide.getByText('Now your first account').isVisible()); i++) {
      await page.waitForTimeout(500);
      await next();
    }
    await sees('Now your first account', '2-accounts');
    await tap(width < 1024 ? 'nav-accounts' : 'side-accounts');
    await sees('Tap here to add an account', '3-add');
    await tap('header-add');
    await sees('Write the name', '4-name');
    await page.locator('[data-tour="account-name"]').fill('Guide Customer');
    await next();
    await sees('Now press Save', '5-save');
    await tap('entry-save');
    await sees('to see your profit', '6-reports');
    await tap(width < 1024 ? 'nav-reports' : 'side-reports');
    await sees('are under', '7-more');
    await next();
    await guide.waitFor({ state: 'detached', timeout: 5000 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-tour="mic"], [data-tour^="nav-"], [data-tour^="side-"]').filter({ visible: true }).first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(2500);
    if (await guide.count()) throw new Error('the guide came back after it was finished');
    await tap(width < 1024 ? 'nav-accounts' : 'side-accounts');
    await page.getByText('Guide Customer').filter({ visible: true }).first().waitFor({ timeout: 30000 });
    console.log('OK  ', width, 'guide followed to a saved account, and not shown again');
  } catch (e) {
    failed++;
    console.log('FAIL', width, e.message.split('\n')[0].slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/tour-fail-${width}.png` });
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
