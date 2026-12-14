/**
 * Browser test (against the Firebase EMULATORS, never the real project) of "Continue with Facebook" on a phone and a
 * laptop screen: the button is on the sign-in page, the mobile-number form is behind a small link, a new Facebook user
 * reaches the dashboard without an email check, and logging in again opens the same account.
 * The Facebook screen itself is the emulator's stand-in; the real one needs the Meta app (see AUTH_SETUP.md).
 * Run: node tests/e2e/facebookLogin.e2e.mjs
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089';
const SHOTS = process.env.SHOTS || '.';

const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});
fs.mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
let failed = 0;
let passed = 0;

for (const [width, height] of [[390, 844], [1366, 800]]) {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)));
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const email = `fb-${width}-${Date.now()}@example.com`;
  let broken = false;
  const step = async (name, fn) => {
    if (broken) return;
    try {
      await fn();
      passed++;
      console.log('OK  ', width, name);
    } catch (e) {
      failed++;
      broken = true;
      console.log('FAIL', width, name, '-', e.message.split('\n')[0].slice(0, 400));
      await page.screenshot({ path: `${SHOTS}/fail-${width}.png` });
    }
  };
  const facebookPopup = async () => {
    const [popup] = await Promise.all([page.waitForEvent('popup'), button('Continue with Facebook').click()]);
    await popup.waitForLoadState();
    return popup;
  };

  await step('the sign-in page shows Facebook, and no mobile-number tab', async () => {
    await page.goto(APP, { waitUntil: 'domcontentloaded' });
    await button('Continue with Facebook').waitFor({ timeout: 90000 });
    if (await button('Mobile number').count()) throw new Error('the mobile-number tab is still there');
    if (await page.getByLabel('Mobile number').count()) throw new Error('the mobile-number field is shown');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (wide) throw new Error('the page scrolls sideways');
    await page.screenshot({ path: `${SHOTS}/login-${width}.png`, fullPage: true });
  });

  await step('mobile-number users can still reach their form, and go back', async () => {
    await button('Signed up with a mobile number? Sign in here').click();
    await page.getByLabel('Mobile number').waitFor();
    await button('Send code').waitFor();
    await button('Sign in with email instead').click();
    await page.getByLabel('Email address').waitFor();
  });

  await step('a new Facebook user reaches the dashboard', async () => {
    const popup = await facebookPopup();
    await popup.getByText('Add new account').click();
    await popup.locator('#email-input').fill(email);
    await popup.locator('#display-name-input').fill('Facebook Tester');
    await popup.locator('#sign-in').click();
    await button('Dashboard').waitFor({ timeout: 60000 });
    if (await page.getByText('Verify your email').count()) throw new Error('asked to verify the email');
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${SHOTS}/dashboard-${width}.png` });
  });

  await step('after logging out, Facebook opens the same account again', async () => {
    const uid = () => page.evaluate(() => Object.keys(localStorage).find((k) => k.startsWith('hisab') && k.length > 20) || '');
    const before = await uid();
    await button('More').click();
    await page.waitForTimeout(600);
    await page.getByText('Log out').filter({ visible: true }).first().click();
    await button('Continue with Facebook').waitFor({ timeout: 60000 });
    const popup = await facebookPopup();
    await popup.getByText(email).click();
    await button('Dashboard').waitFor({ timeout: 60000 });
    if ((await uid()) !== before) throw new Error('a different account opened');
  });

  await step('no page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });
  await page.context().close();
}

await browser.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
