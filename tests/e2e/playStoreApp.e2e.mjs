/**
 * Browser test (against the Firebase EMULATORS, never the real project): an account whose free trial is over sees the
 * price and payment steps on the website, and neither of them inside the Play Store app.
 * Run: node tests/e2e/playStoreApp.e2e.mjs
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-hisabui';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089';
const SHOTS = process.env.SHOTS || '.';

const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});
fs.mkdirSync(SHOTS, { recursive: true });

// An account made a year ago, so its free trial is over.
const password = 'Emulator-only-123';
const email = `old-${Date.now()}@example.com`;
const made = await fetch(`${AUTH}/accounts:batchCreate`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
  body: JSON.stringify({ users: [{ localId: `old${Date.now()}`, email, emailVerified: true, createdAt: String(Date.now() - 365 * 86400000), passwordHash: `fakeHash:salt=s:password=${password}`, salt: 's' }] }),
});
if (!made.ok) throw new Error('could not make the old account: ' + (await made.text()));

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
let failed = 0;
for (const inApp of [false, true]) {
  const name = inApp ? 'inside the Android app' : 'on the website';
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  if (inApp) await page.addInitScript(() => sessionStorage.setItem('hp-android-app', '1'));
  try {
    await page.goto(APP, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Email address').fill(email, { timeout: 90000 });
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in with Email', exact: true }).click();
    await page.getByText('Trial Period/Subscription Expired').waitFor({ timeout: 90000 });
    await page.screenshot({ path: `${SHOTS}/${inApp ? 'app' : 'web'}.png`, fullPage: true });
    const text = await page.locator('body').innerText();
    const selling = ['Price:', 'How to subscribe', 'Choose how many devices'].filter((t) => text.includes(t));
    if (inApp && selling.length) throw new Error('payment text shown: ' + selling.join(', '));
    if (!inApp && selling.length !== 3) throw new Error('the website lost its payment steps');
    if (!text.includes('Have an access PIN?')) throw new Error('the PIN box is missing');
    console.log('OK  ', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/fail.png` });
  }
  await page.context().close();
}
await browser.close();
process.exit(failed ? 1 : 0);
