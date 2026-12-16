/**
 * Browser test (against the Firebase EMULATORS, never the real project): the mic button above the + button opens
 * screens and empty forms from a spoken sentence. The browser's speech recognition is replaced by a fake one that
 * "hears" window.__say. Run: node tests/e2e/voice.e2e.mjs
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

const fake = () => {
  window.webkitSpeechRecognition = window.SpeechRecognition = class {
    start() {
      setTimeout(() => {
        const result = Object.assign([{ transcript: window.__say }], { isFinal: true });
        this.onresult?.({ results: [result] });
        this.onend?.();
      }, 200);
    }
    abort() {}
  };
};

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
let failed = 0;
for (const [width, height] of [[390, 844], [1366, 800]]) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(fake);
  const page = await context.newPage();
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const email = `voice-${width}-${Date.now()}@example.com`;
  const say = async (words) => {
    await page.evaluate((w) => (window.__say = w), words);
    await button('Voice command').click();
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
    await button('Voice command').waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${SHOTS}/voice-dashboard-${width}.png` });

    for (const [words, path] of [
      ['profit report', '/reports/profit-loss'],
      ['settings', '/more/settings'],
      ['show customers', '/accounts'],
      ['stock', '/inventory'],
      ['open trial balance', '/reports/trial-balance'],
      ['app lock', '/more/settings/app-lock'],
      ['tax', '/more/taxes'],
      ['low stock', '/inventory/alerts'],
      ['recurring', '/transactions/recurring'],
      ['dashboard', '/dashboard'],
    ]) {
      await say(words);
      await page.waitForURL((u) => u.pathname === path, { timeout: 30000 });
      console.log('OK  ', width, words, '->', path);
      await page.waitForTimeout(500);
    }
    await say('hello how are you');
    await page.getByText('I did not understand').waitFor({ timeout: 10000 });
    await page.screenshot({ path: `${SHOTS}/voice-panel-${width}.png` });
    await button('Close voice').click();
    console.log('OK  ', width, 'unknown words only show a message');

    // Money entries: they wait in the list, nothing is saved until Save is pressed.
    await say('500 expense tea aur 2000 kharcha rent');
    await page.getByTestId('voice-line').nth(1).waitFor({ timeout: 10000 });
    const box = page.getByLabel('Spoken text');
    await box.fill('750 kharcha petrol');
    await button('Add').click();
    await page.getByTestId('voice-line').nth(2).waitFor({ timeout: 10000 });
    await page.screenshot({ path: `${SHOTS}/voice-list-${width}.png` });
    const lines = page.getByTestId('voice-line');
    await lines.nth(2).getByRole('button', { name: 'Remove entry' }).click();
    await button('Save all (2)').click();
    await page.getByText('Choose the account and enter the amount.').first().waitFor({ timeout: 10000 });
    for (let i = 0; i < 2; i++) {
      const select = lines.nth(i).getByLabel('Account');
      if (!(await select.inputValue())) await select.selectOption({ index: 1 });
    }
    await button('Save all (2)').click();
    await page.getByText('2 entries saved').waitFor({ timeout: 60000 });
    await page.screenshot({ path: `${SHOTS}/voice-saved-${width}.png` });
    await button('Close voice').click();
    await page.goto(new URL('/transactions', APP).href, { waitUntil: 'domcontentloaded' });
    await page.getByText('2,000').filter({ visible: true }).first().waitFor({ timeout: 60000 });
    await page.screenshot({ path: `${SHOTS}/voice-transactions-${width}.png` });
    console.log('OK  ', width, 'two expenses saved and listed');
    await button('Voice command').waitFor();

    await say('new invoice');
    await page.getByText('Create Invoice', { exact: true }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOTS}/voice-invoice-${width}.png` });
    console.log('OK  ', width, 'new invoice');
  } catch (e) {
    failed++;
    console.log('FAIL', width, e.message.split('\n')[0].slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/voice-fail-${width}.png` });
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
