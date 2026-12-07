/**
 * Browser smoke test (EMULATORS only): opens every main screen and every "More" section of a fresh account and
 * fails on any page error, console error, or "NaN"/"undefined"/"Infinity" shown on screen.
 * It also fails if a screen is wider than the window (sideways scrolling). VIEW_W=390 tests a phone.
 * Run: node tests/e2e/smokeTabs.e2e.mjs
 */
import { chromium } from 'playwright-core';
const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const page = await (await browser.newContext({ viewport: { width: Number(process.env.VIEW_W || 1366), height: 800 } })).newPage();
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
const email = `smoke-${Date.now()}@example.com`;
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
const bad = /\bNaN\b|\bundefined\b|Infinity|\[object Object\]/;
let checked = 0;
const check = async (name) => {
  await wait();
  const text = await page.locator('body').innerText();
  const m = text.match(bad);
  checked++;
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over > 1) problems.push(`${name}: the page is ${over}px wider than the screen (sideways scrolling)`);
  if (m) problems.push(`${name}: screen shows "${m[0]}"`);
  console.log('OK  ', name);
};
for (const tab of ['Dashboard', 'Accounts', 'Transactions', 'Inventory', 'Reports', 'More']) {
  if (!(await button(tab).count())) { console.log('skip', tab, '(not a button on this screen size)'); continue; }
  await button(tab).click();
  await check(tab);
}
const open = async (path) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('More').waitFor({ timeout: 60000 });
  await button('More').click();
  for (const label of path) {
    await wait(400);
    const row = page.getByText(label, { exact: true }).filter({ visible: true }).first();
    if (!(await row.count())) { console.log('skip', path.join(' > ')); return false; }
    await row.click();
  }
  await check('More > ' + path.join(' > '));
  return true;
};
for (const s of ['Instalments (Qist)', 'Staff Payroll', 'Piece Work', 'Taxes', 'Settings', 'Desktop Version', 'Buy Subscription', 'FAQ, Help & Privacy']) await open([s]);
for (const sub of ['Business Settings', 'Invoice Numbering', 'Multi-Business, Team & Security', 'Audit History', 'Backup & Data', 'Sign-in Methods', 'Miscellaneous (Messages)', 'Spending Limits (Budget)']) await open(['Settings', sub]);
await browser.close();
if (problems.length) { console.log('\nPROBLEMS:\n' + [...new Set(problems)].join('\n')); process.exit(1); }
console.log(`\n${checked} screens opened, no errors`);
