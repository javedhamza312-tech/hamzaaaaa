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
for (const [mode, width, height] of [['play', 390, 800], ['ios', 390, 800], ['web', 1366, 800]]) {
  const play = mode !== 'web';
  const who = mode === 'play' ? 'play app' : mode === 'ios' ? 'iPhone app' : 'website';
  const context = await browser.newContext({
    viewport: { width, height },
    // The iPhone app is told apart by the marker its shell adds to the user agent.
    ...(mode === 'ios' ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 BookGeniusiOS' } : {}),
  });
  await context.addInitScript((inPlay) => {
    localStorage.setItem('hp-tour-off', '1');
    if (inPlay) sessionStorage.setItem('hp-play-app', '1');
  }, mode === 'play');
  const page = await context.newPage();
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const shows = async (text) => (await page.getByText(text).filter({ visible: true }).count()) > 0;
  try {
    const email = `play-${mode}-${Date.now()}@example.com`;
    await page.goto(APP, { waitUntil: 'domcontentloaded' });
    await page.getByText('Create a new account').waitFor({ timeout: 90000 });
    if (mode === 'ios') {
      check((await shows(/Continue with Facebook/i)) === false, 'iPhone app: no Facebook button (not available there yet)');
      check(await shows(/Continue with Google/i), 'iPhone app: Google button is there');
      check(await shows(/Continue with Apple/i), 'iPhone app: Apple button is there');
    }
    await page.getByText('Create a new account').click();
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill('Emulator-only-123');
    await button('Create account').click();
    await page.getByText('Verify your email').waitFor({ timeout: 60000 });
    const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
    await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
    await button('I have verified my email').click();
    await page.getByTestId('more-account-card').or(button('Dashboard')).first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    const glass = await page.evaluate(() => {
      const nav = document.querySelector('.app-bottom-nav');
      return !!nav && getComputedStyle(nav).backdropFilter !== 'none';
    });
    check(glass === (mode === 'ios'), `${who}: glass bottom bar is ${mode === 'ios' ? 'on' : 'off'}`);
    await page.screenshot({ path: `${process.env.SHOTS || '.'}/home-${mode}.png` });
    if (mode === 'ios') {
      await page.evaluate(() => document.documentElement.classList.add('dark'));
      await page.screenshot({ path: `${process.env.SHOTS || '.'}/home-ios-dark.png` });
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
    }
    if (mode === 'ios') {
      const bubble = () => page.evaluate(() => getComputedStyle(document.querySelector('.app-bottom-nav'), '::before').translate);
      const settle = () => page.waitForTimeout(900);
      await button('Accounts').click();
      await settle();
      check((await bubble()).startsWith('100%'), 'iPhone app: the glass bubble moves to the chosen tab');
      await page.evaluate(() => (document.documentElement.dir = 'rtl'));
      await settle();
      check((await bubble()).startsWith('-100%'), 'iPhone app: the bubble moves the other way in right-to-left languages');
      await page.evaluate(() => (document.documentElement.dir = 'ltr'));
      await button('Dashboard').click();
      await settle();
      check(['none', '0px', '0%'].includes((await bubble()).split(' ')[0]), 'iPhone app: the bubble comes back to Dashboard');
    }
    check(((await page.locator('.app-mic').count()) === 0) === (mode === 'ios'), `${who}: mic button is ${mode === 'ios' ? 'hidden' : 'there'}`);
    await (width < 1024 ? button('More') : button('Menu').or(button('More'))).click();
    await page.waitForTimeout(1000);
    check((await shows('Buy Subscription')) === !play, `${who}: "Buy Subscription" in More is ${play ? 'hidden' : 'there'}`);
    await page.getByTestId('more-account-card').click();
    await page.getByTestId('subscription-status').waitFor({ timeout: 15000 });
    check((await shows(/Price:/)) === false || !play, `${who}: subscription page has no price in the app`);
    check(((await button('Buy').count()) > 0) === false || !play, `${who}: no Buy button in the app`);
    await page.evaluate(() => {
      Date.now = () => new Date('2028-06-01').getTime();
    });
    // The expired screen can already be up by now; clicking Dashboard only nudges a screen that has not changed yet.
    await button('Dashboard').click({ timeout: 3000 }).catch(() => undefined);
    await page.getByText('Trial Period/Subscription Expired').waitFor({ timeout: 15000 });
    check((await shows(/Price:|How to subscribe|Purchase\/Renew/)) === !play, `${who}: expired screen ${play ? 'has no' : 'keeps the'} payment steps`);
    check((await page.getByPlaceholder('Enter PIN').isVisible()) === (mode !== 'ios'), `${who}: PIN box is ${mode === 'ios' ? 'hidden' : 'there'}`);
  } catch (error) {
    await page.screenshot({ path: `${process.env.SHOTS || "."}/play-fail-${width}.png` });
    check(false, `${who}: ${error.message.split("\n").slice(0, 4).join(" / ")}`);
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
