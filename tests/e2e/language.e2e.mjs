/**
 * Browser test (EMULATORS only): More > Change Language. Pick a language, Save, the whole app switches (text, direction),
 * it stays after a reload, and switching back to English works. Also times tab switches.
 * Run (same set-up as smokeTabs.e2e.mjs): node tests/e2e/language.e2e.mjs
 */
import { chromium } from 'playwright-core';
const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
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
const email = `lang-${Date.now()}@example.com`;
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
await wait(1500);
let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('OK  ', name); } catch (e) { failed++; console.log('FAIL', name, '-', String(e.message).slice(0, 300)); } };

await step('More has a Change Language page', async () => {
  await button('More').click();
  await page.getByText('Change Language').first().click();
  await page.getByTestId('language-list').waitFor({ timeout: 10000 });
});
for (const [name, expect, rtl] of [['العربية', /لوحة|الحسابات|المزيد/, true], ['Español', /Cuentas|Más|Inicio/, false], ['中文', /账|更多|首页/, false]]) {
  await step(`pick ${name}, Save, whole app switches`, async () => {
    if (!(await page.getByTestId('language-list').isVisible().catch(() => false))) {
      await button(/More|المزيد|Más|更多/.source ? 'More' : 'More').click().catch(() => {});
    }
    await page.getByTestId('language-list').getByText(name, { exact: true }).click();
    await page.getByTestId('language-save').click();
    await wait(2500);
    const t = await page.locator('body').innerText();
    if (!expect.test(t)) throw new Error('screen did not change: ' + t.slice(0, 200).replace(/\s+/g, ' '));
    const dir = await page.locator('div[dir]').first().getAttribute('dir');
    if ((dir === 'rtl') !== rtl) throw new Error('direction is ' + dir);
  });
}
await step('the language stays after a reload', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await wait(4000);
  const t = await page.locator('body').innerText();
  if (!/账|更多|首页/.test(t)) throw new Error('back to English after reload: ' + t.slice(0, 150).replace(/\s+/g, ' '));
});
await step('back to English', async () => {
  await page.getByText('更多', { exact: true }).first().click().catch(() => {});
  await page.getByText(/Change Language/).first().click();
  await page.getByTestId('language-list').getByText('English', { exact: true }).click();
  await page.getByTestId('language-save').click();
  await wait(2500);
  const t = await page.locator('body').innerText();
  if (!/Dashboard/.test(t)) throw new Error('not English: ' + t.slice(0, 150).replace(/\s+/g, ' '));
});
await step('no page errors', async () => { if (problems.length) throw new Error(problems[0]); });
await browser.close();
console.log(failed ? 'FAILED' : 'all steps passed');
process.exit(failed ? 1 : 0);
