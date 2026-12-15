/**
 * Browser test (against the Firebase EMULATORS, never the real project): More > FAQ, Help & Privacy shows the contact
 * card with an Email button (our address already in "To") and an Open in Gmail button, on a phone and a laptop screen.
 * Run: node tests/e2e/helpContact.e2e.mjs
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
for (const [width, height] of [[390, 844], [1366, 800]]) {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const email = `help-${width}-${Date.now()}@example.com`;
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
    await page.goto(new URL('/more/help', APP).href, { waitUntil: 'domcontentloaded' });
    const card = page.getByTestId('feedback-card');
    await card.waitFor({ timeout: 60000 });
    const mail = await card.getByRole('link', { name: 'Email' }).getAttribute('href');
    const gmail = await card.getByRole('link', { name: 'Open in Gmail' }).getAttribute('href');
    if (!mail.startsWith('mailto:support.hisbproglobal@gmail.com?')) throw new Error('wrong mail address: ' + mail);
    if (!gmail.includes('to=support.hisbproglobal%40gmail.com')) throw new Error('wrong Gmail address: ' + gmail);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/help-${width}.png` });
    console.log('OK  ', width);
  } catch (e) {
    failed++;
    console.log('FAIL', width, e.message.split('\n')[0].slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/help-fail-${width}.png` });
  }
  await page.context().close();
}
await browser.close();
process.exit(failed ? 1 : 0);
