/**
 * Browser test (against the Firebase EMULATORS): inside the Play Store app no plans, prices or ways to pay are
 * shown, during the trial or after it. The website keeps them. Run: node tests/e2e/playApp.e2e.mjs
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
for (const [play, width, height] of [[true, 390, 800], [false, 1366, 800]]) {
  const who = play ? 'play app' : 'website';
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript((inPlay) => {
    localStorage.setItem('hp-tour-off', '1');
    if (inPlay) sessionStorage.setItem('hp-play-app', '1');
  }, play);
  const page = await context.newPage();
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const shows = async (text) => (await page.getByText(text).filter({ visible: true }).count()) > 0;
  try {
    const email = `play-${play}-${Date.now()}@example.com`;
    await page.goto(APP, { waitUntil: 'domcontentloaded' });
    await page.getByText('Create a new account').click({ timeout: 90000 });
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill('Emulator-only-123');
    await button('Create account').click();
    await page.getByText('Verify your email').waitFor({ timeout: 60000 });
    const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
    await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
    await button('I have verified my email').click();
    await page.getByTestId('more-account-card').or(button('Dashboard')).first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    await (width < 1024 ? button('More') : button('Menu').or(button('More'))).click();
    await page.waitForTimeout(1000);
    check((await shows('Buy Subscription')) === !play, `${who}: "Buy Subscription" in More is ${play ? 'hidden' : 'there'}`);
    await page.getByTestId('more-account-card').click();
    await page.getByTestId('subscription-status').waitFor({ timeout: 15000 });
    check((await shows(/Price:/)) === false || !play, `${who}: subscription page has no price in the app`);
    check(((await button('Buy').count()) > 0) === false || !play, `${who}: no Buy button in the app`);
    await page.evaluate(() => {
      Date.now = () => new Date('2027-04-01').getTime();
    });
    // The expired screen can already be up by now; clicking Dashboard only nudges a screen that has not changed yet.
    await button('Dashboard').click({ timeout: 3000 }).catch(() => undefined);
    await page.getByText('Trial Period/Subscription Expired').waitFor({ timeout: 15000 });
    check((await shows(/Price:|How to subscribe|Purchase\/Renew/)) === !play, `${who}: expired screen ${play ? 'has no' : 'keeps the'} payment steps`);
    check(await page.getByPlaceholder('Enter PIN').isVisible(), `${who}: PIN box is there`);
  } catch (error) {
    await page.screenshot({ path: `${process.env.SHOTS || "."}/play-fail-${width}.png` });
    check(false, `${who}: ${error.message.split("\n").slice(0, 4).join(" / ")}`);
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
