/**
 * Browser test (against the Firebase EMULATORS, never the real project) of the reports after staff pay and piece work:
 * a weekly salary payment and a piece-work payment are expenses in the books, the two new reports show the right
 * figures, the trial balance still balances, and every report opens without NaN / undefined / page errors.
 * Run: node tests/e2e/workReports.e2e.mjs
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8090';

const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)));
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1200) => page.waitForTimeout(ms);
const bodyText = () => page.locator('body').innerText();
const field = (label) => page.getByText(label, { exact: true }).filter({ visible: true }).last().locator('xpath=..').locator('input').first();

let failed = false;
let passed = 0;
async function step(name, fn) {
  if (failed) return;
  try {
    await fn();
    passed++;
    console.log('OK  ', name);
  } catch (e) {
    failed = true;
    console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 400));
    await page.screenshot({ path: 'e2e-fail.png' });
  }
}

await step('sign up and reach the dashboard', async () => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.getByText('Create a new account').click({ timeout: 90000 });
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('Emulator-only-123');
  await button('Create account').click();
  await page.getByText('Verify your email').waitFor({ timeout: 30000 });
  const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
  await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
  await button('I have verified my email').click();
  await button('Dashboard').waitFor({ timeout: 45000 });
  await wait(4000);
});

const num = (t) => Number(String(t).replace(/[^0-9.\-]/g, ''));
const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const payFromForm = async () => {
  const select = page.locator('select').filter({ visible: true }).filter({ has: page.locator('option', { hasText: /^Operating Expenses/ }) }).first();
  await select.selectOption({ label: 'Operating Expenses' });
  await button('Save').click(); await wait(4500);
};
const openReport = async (title) => {
  await button('Reports').click(); await wait(900);
  await page.getByText(title, { exact: true }).filter({ visible: true }).first().click(); await wait(1800);
};

await step('staff: add Bilal (30,000), prepare the month and give a weekly pay of 7,500', async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Staff Payroll').filter({ visible: true }).first().click(); await wait(900);
  await button('Add staff').click(); await wait(800);
  await page.getByLabel('Name', { exact: true }).fill('Bilal');
  await page.getByLabel('Monthly Salary').fill('30000');
  await button('Save').click(); await wait(2500);
  await button('Prepare salaries (1)').click(); await wait(2500);
  await page.getByTestId('payroll-row').first().locator('button').first().click(); await wait(600);
  await button('Weekly pay').click(); await wait(500);
  await page.getByTestId('give-box').getByRole('button', { name: 'Continue' }).click(); await wait(1500);
  await payFromForm();
  if (num(await page.getByTestId('row-given').innerText()) !== 7500) throw new Error('given is not 7,500');
});

await step('piece work: 100 pieces at 10 and a payment of 400', async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Piece Work').filter({ visible: true }).first().click(); await wait(900);
  await page.getByLabel('Pieces', { exact: true }).fill('100');
  await page.getByLabel('Rate per piece', { exact: true }).fill('10');
  await page.getByRole('button', { name: 'Add', exact: true }).click(); await wait(1800);
  await button('Give payment').click(); await wait(500);
  await page.getByLabel('Payment amount').fill('400');
  await page.getByRole('button', { name: 'Continue', exact: true }).click(); await wait(1500);
  await payFromForm();
  if (num(await page.getByTestId('piece-left').innerText()) !== 600) throw new Error('left is not 600');
});

await step('Staff Payroll Report: salary 30,000, given 7,500, left 22,500', async () => {
  await openReport('Staff Payroll Report');
  const t = await bodyText();
  for (const x of ['Bilal', money(30000), money(7500), money(22500)]) if (!t.includes(x)) throw new Error('missing ' + x + ': ' + t.slice(0, 500));
  if (!t.includes('Still To Give')) throw new Error('summary missing');
});

await step('Piece Work Report: 100 pieces, amount 1,000, paid 400, left 600', async () => {
  await button('Back').click(); await wait(600);
  await page.getByText('Piece Work Report', { exact: true }).filter({ visible: true }).first().click(); await wait(1800);
  const t = await bodyText();
  for (const x of [money(1000), money(400), money(600)]) if (!t.includes(x)) throw new Error('missing ' + x + ': ' + t.slice(0, 500));
});

await step('both payments are expenses: Expense Analytics shows 7,900', async () => {
  await button('Back').click(); await wait(600);
  await page.getByText('Expense Analytics', { exact: true }).filter({ visible: true }).first().click(); await wait(3000);
  const t = await bodyText();
  if (!t.includes(money(7900))) throw new Error('7,900 not in Expense Analytics: ' + t.slice(0, 500));
});

await step('the trial balance still balances', async () => {
  await button('Back').click(); await wait(600);
  await page.getByText('Trial Balance', { exact: true }).filter({ visible: true }).first().click(); await wait(2500);
  const t = await bodyText();
  if (t.includes('Not balanced')) throw new Error('trial balance does not balance');
  if (!/Difference\s*[\r\n]+\s*PKR\s*0\.00/.test(t) && !t.includes('Difference')) throw new Error('no Difference line');
});

await step('every report opens with real numbers only (no NaN / undefined / Infinity)', async () => {
  await button('Back').click(); await wait(600);
  const count = await page.locator('section button').filter({ visible: true }).count();
  if (count < 20) throw new Error('only ' + count + ' reports in the menu');
  for (let i = 0; i < count; i++) {
    await page.locator('section button').filter({ visible: true }).nth(i).click(); await wait(1300);
    const t = await bodyText();
    const title = (await page.locator('h2').first().innerText().catch(() => '#' + i)).slice(0, 40);
    if (/\bNaN\b|undefined|Infinity/.test(t)) throw new Error('bad number text in "' + title + '"');
    await button('Back').click(); await wait(500);
  }
  if (pageErrors.length) throw new Error(pageErrors[0]);
});

console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
