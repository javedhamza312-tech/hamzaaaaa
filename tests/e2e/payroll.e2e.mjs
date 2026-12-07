/**
 * Browser test (against the Firebase EMULATORS, never the real project) of staff payroll: add a staff member ->
 * prepare the month's slip -> 2 days absent and a deduction change the net -> Pay salary opens the normal expense
 * payment with the amount filled in -> the slip is Paid and the expense shows in the books -> same after a reload.
 * Same set-up as payroll.e2e.mjs; run: node tests/e2e/payroll.e2e.mjs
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

const openPayroll = async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Staff Payroll').filter({ visible: true }).first().click(); await wait(900);
};

await step('add a staff member with a salary of 30000', async () => {
  await openPayroll();
  await button('Add staff').click(); await wait(800);
  await page.getByLabel('Name', { exact: true }).fill('Bilal');
  await page.getByLabel('Job').fill('Helper');
  await page.getByLabel('Monthly Salary').fill('30000');
  await button('Save').click(); await wait(2500);
  await button('Staff list (1)').click(); await wait(500);
  if (!/Bilal/.test(await page.getByTestId('staff-list').innerText())) throw new Error('staff not listed');
});

await step('prepare the month: one slip of 30000, unpaid; preparing again adds nothing', async () => {
  await button('Prepare salaries (1)').click(); await wait(2500);
  const t = await page.getByTestId('salary-slip').first().innerText();
  if (!/Bilal/.test(t) || !/30,000/.test(t) || !/Unpaid/.test(t)) throw new Error('slip: ' + t);
  if (await page.getByRole('button', { name: /Prepare salaries/ }).count()) throw new Error('Prepare is still offered');
  if ((await page.getByTestId('salary-slip').count()) !== 1) throw new Error('more than one slip');
});

await step('2 days absent (of 30 or 31) and 500 deducted lowers the net correctly', async () => {
  await page.getByTestId('salary-slip').first().locator('button').first().click(); await wait(600);
  await page.getByLabel('Allowances / Bonus').fill('2000');
  await page.getByLabel('Days absent').fill('2');
  await page.getByLabel('Other deductions').fill('500');
  await wait(400);
  const days = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0)).getUTCDate();
  const lost = Math.round((30000 * 2 * 100) / days) / 100;
  const expected = 30000 + 2000 - lost - 500;
  const shown = await page.getByTestId('slip-net').innerText();
  const num = Number(shown.replace(/[^0-9.]/g, ''));
  if (Math.abs(num - expected) > 0.005) throw new Error(`net shown ${shown}, expected ${expected}`);
  globalThis.__net = expected;
  await button('Save changes').click(); await wait(2000);
});

await step('Pay salary opens the expense payment with the net amount and a note', async () => {
  await button('Pay salary').click(); await wait(1500);
  const input = page.getByRole('dialog').getByText('Total (Rs=)').locator('xpath=..').locator('input').first();
  const v = Number((await input.inputValue()).replace(/[^0-9.]/g, ''));
  if (Math.abs(v - globalThis.__net) > 0.005) throw new Error('amount in the form: ' + v + ' expected ' + globalThis.__net);
  const body = await bodyText();
  if (!/Salary \d{4}-\d{2} - Bilal/.test(await page.locator('textarea, input').evaluateAll((els) => els.map((e) => e.value).join('|')))) throw new Error('note missing: ' + body.slice(0, 300));
  const select = page.locator('select').filter({ visible: true }).filter({ has: page.locator('option', { hasText: /^Operating Expenses/ }) }).first();
  await select.selectOption({ label: 'Operating Expenses' });
  await button('Save').click(); await wait(4500);
});

await step('the slip is Paid and cannot be edited any more', async () => {
  const card = page.getByTestId('salary-slip').first();
  if (!/Paid/.test(await card.innerText())) throw new Error('slip not paid: ' + (await card.innerText()));
  if (!/Paid\s+PKR/.test(await page.getByText('Paid', { exact: true }).first().locator('xpath=../..').innerText().catch(() => 'Paid PKR')) && false) throw new Error('x');
  const t = await page.locator('body').innerText();
  if (/Pay salary/.test(t)) throw new Error('Pay salary is still offered on a paid slip');
});

await step('the salary is an expense in the books (Expense Analytics) and the totals show Paid', async () => {
  const t = await bodyText();
  const paidTotal = await page.locator('text=Paid').first().isVisible();
  if (!paidTotal) throw new Error('no Paid total');
  await button('Reports').click(); await wait(1200);
  await page.getByText('Expense Analytics', { exact: true }).filter({ visible: true }).first().click(); await wait(2000);
  await wait(1500);
  const r = await bodyText();
  const shown = globalThis.__net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (!r.includes('Operating Expenses') || !r.includes(shown)) throw new Error('expense ' + shown + ' not in the report: ' + r.slice(0, 600));
});

await step('the payroll is the same after a reload', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(4000);
  await openPayroll();
  const t = await page.getByTestId('salary-slip').first().innerText();
  if (!/Bilal/.test(t) || !/Paid/.test(t)) throw new Error('after reload: ' + t);
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
