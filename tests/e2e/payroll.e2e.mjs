/**
 /**
 * Browser test (against the Firebase EMULATORS, never the real project) of staff payroll with weekly pay and advances:
 * add staff -> prepare the month -> weekly payments and an advance larger than what is left -> given / left / advance
 * figures, week blocks and the expense in the reports -> same after a reload -> the advance is deducted next month.
 * Run: node tests/e2e/payroll.e2e.mjs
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

await step('prepare the month: one row with salary 30000, nothing given; preparing again adds nothing', async () => {
  await button('Prepare salaries (1)').click(); await wait(2500);
  const t = await page.getByTestId('payroll-row').first().innerText();
  if (!/Bilal/.test(t) || !/30,000/.test(t)) throw new Error('row: ' + t);
  if (await page.getByRole('button', { name: /Prepare salaries/ }).count()) throw new Error('Prepare is still offered');
  if ((await page.getByTestId('payroll-row').count()) !== 1) throw new Error('more than one row');
});

const num = (t) => Number(String(t).replace(/[^0-9.\-]/g, ''));
const row = () => page.getByTestId('payroll-row').first();
const cell = async (id) => num(await row().getByTestId(id).innerText());
const openRow = async () => { if (!(await page.getByTestId('week-blocks').count())) { await row().locator('button').first().click(); await wait(600); } };

const givePay = async (label, amount, note) => {
  await openRow();
  await button(label).click(); await wait(500);
  const box = page.getByTestId('give-box');
  if (amount !== null) await box.getByLabel('Amount to give').fill(String(amount));
  if (note) await box.getByLabel('Payment note').fill(note);
  await box.getByRole('button', { name: 'Continue' }).click(); await wait(1500);
  const input = page.getByRole('dialog').getByText('Total (Rs=)').locator('xpath=..').locator('input').first();
  const shown = num(await input.inputValue());
  const select = page.locator('select').filter({ visible: true }).filter({ has: page.locator('option', { hasText: /^Operating Expenses/ }) }).first();
  await select.selectOption({ label: 'Operating Expenses' });
  await button('Save').click(); await wait(4500);
  return shown;
};

await step('the slip net is lowered by absence/deduction and the row shows salary, given 0, left = salary', async () => {
  await row().locator('button').first().click(); await wait(600);
  await page.getByLabel('Allowances / Bonus').fill('2000');
  await page.getByLabel('Days absent').fill('2');
  await page.getByLabel('Other deductions').fill('500');
  await wait(400);
  const days = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0)).getUTCDate();
  const lost = Math.round((30000 * 2 * 100) / days) / 100;
  globalThis.__net = 30000 + 2000 - lost - 500;
  if (Math.abs(num(await page.getByTestId('slip-net').innerText()) - globalThis.__net) > 0.005) throw new Error('net shown ' + (await page.getByTestId('slip-net').innerText()));
  await button('Save changes').click(); await wait(2500);
  if (Math.abs((await cell('row-net')) - globalThis.__net) > 0.005) throw new Error('row net ' + (await cell('row-net')));
  if ((await cell('row-given')) !== 0) throw new Error('given should be 0');
  if (Math.abs((await cell('row-left')) - globalThis.__net) > 0.005) throw new Error('left should equal net');
});

await step('Weekly pay suggests a quarter of the monthly salary (7,500) and pre-fills the expense payment', async () => {
  const shown = await givePay('Weekly pay', null, 'week 1');
  if (shown !== 7500) throw new Error('amount in the voucher form: ' + shown);
  globalThis.__given = 7500;
});

await step('the row now shows given 7,500 and left = net - 7,500; the payment is listed with its note and voucher number', async () => {
  await openRow();
  if ((await cell('row-given')) !== 7500) throw new Error('given ' + (await cell('row-given')));
  if (Math.abs((await cell('row-left')) - (globalThis.__net - 7500)) > 0.005) throw new Error('left ' + (await cell('row-left')));
  const lines = await page.getByTestId('payment-lines').innerText();
  if (!/Weekly/.test(lines) || !/week 1/.test(lines) || !/7,500/.test(lines)) throw new Error('lines: ' + lines);
  const weeks = await page.getByTestId('week-blocks').innerText();
  if (!/7,500/.test(weeks)) throw new Error('week blocks: ' + weeks);
});

await step('a second weekly payment of 8,000 adds up', async () => {
  const shown = await givePay('Weekly pay', 8000, 'week 2');
  if (shown !== 8000) throw new Error('amount ' + shown);
  await openRow();
  if ((await cell('row-given')) !== 15500) throw new Error('given ' + (await cell('row-given')));
  if (Math.abs((await cell('row-left')) - (globalThis.__net - 15500)) > 0.005) throw new Error('left ' + (await cell('row-left')));
});

await step('Edit on a payment line: change 8,000 to 9,000, the old expense is replaced and payroll follows', async () => {
  await openRow();
  const line = page.getByTestId('payment-lines').locator('div').filter({ hasText: 'week 2' }).first();
  await line.getByRole('button', { name: 'Edit payment' }).click(); await wait(1500);
  const input = page.getByRole('dialog').getByText('Total (Rs=)').locator('xpath=..').locator('input').first();
  if (num(await input.inputValue()) !== 8000) throw new Error('form did not open with 8,000: ' + (await input.inputValue()));
  await input.fill('9000');
  await button('Save').click(); await wait(5000);
  await openRow();
  if ((await cell('row-given')) !== 16500) throw new Error('given after edit ' + (await cell('row-given')));
  const lines = await page.getByTestId('payment-lines').innerText();
  if (!/9,000/.test(lines) || /8,000/.test(lines)) throw new Error('lines after edit: ' + lines);
  if ((lines.match(/Weekly/g) || []).length !== 2) throw new Error('should still be two weekly lines: ' + lines);
});

await step('Delete on a payment line: a mistaken 1,000 is removed and given goes back to 16,500', async () => {
  await givePay('Weekly pay', 1000, 'oops');
  await openRow();
  if ((await cell('row-given')) !== 17500) throw new Error('given with the mistake ' + (await cell('row-given')));
  const line = page.getByTestId('payment-lines').locator('div').filter({ hasText: 'oops' }).first();
  await line.getByRole('button', { name: 'Delete payment' }).click(); await wait(600);
  await page.getByRole('button', { name: 'Yes', exact: true }).click(); await wait(3500);
  await openRow();
  if ((await cell('row-given')) !== 16500) throw new Error('given after delete ' + (await cell('row-given')));
  if (/oops/.test(await page.getByTestId('payment-lines').innerText())) throw new Error('deleted line is still listed');
});

await step('an advance bigger than what is left turns the row into "Advance" and shows the advances total', async () => {
  const bigger = Math.ceil(globalThis.__net - 16500) + 5000;
  globalThis.__total = 16500 + bigger;
  await givePay('Advance', bigger, 'eid');
  await openRow();
  const left = await cell('row-left');
  if (Math.abs(left - 5000) > 1) throw new Error('advance held should be about 5000, got ' + left);
  if (!/Advance/.test(await row().getByTestId('row-status').innerText())) throw new Error('status: ' + (await row().getByTestId('row-status').innerText()));
  if (!/Advances staff hold/.test(await bodyText())) throw new Error('advances total not shown');
});

await step('the payments are expenses in the books (Expense Analytics shows all three payments)', async () => {
  await button('Reports').click(); await wait(1200);
  await page.getByText('Expense Analytics', { exact: true }).filter({ visible: true }).first().click(); await wait(3500);
  const r = await bodyText();
  if (!r.includes('Operating Expenses') || !r.includes(globalThis.__total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))) throw new Error('expense not in the report: ' + r.slice(0, 600));
});

await step('everything is the same after a reload', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(4000);
  await openPayroll();
  await openRow();
  if ((await cell('row-given')) <= 16500) throw new Error('given after reload ' + (await cell('row-given')));
  if (!/Advance/.test(await row().getByTestId('row-status').innerText())) throw new Error('status after reload');
  const lines = await page.getByTestId('payment-lines').innerText();
  if (!/week 1/.test(lines) || !/week 2/.test(lines) || !/eid/.test(lines)) throw new Error('lines after reload: ' + lines);
});

await step('next month: the advance is taken off automatically (carry shown, left = salary - advance)', async () => {
  await button('Next month').click(); await wait(800);
  await button('Prepare salaries (1)').click(); await wait(2500);
  await openRow();
  const carry = await page.getByTestId('row-carry').innerText();
  if (!/Advance of/.test(carry)) throw new Error('carry: ' + carry);
  const left = await cell('row-left');
  if (Math.abs(left - (30000 - 5000)) > 1.5) throw new Error('next month left ' + left + ' expected ~25000');
});

await step('a staff member whose salary was never prepared still shows the monthly salary and left = salary', async () => {
  await button('Add staff').click(); await wait(800);
  await page.getByLabel('Name', { exact: true }).fill('Zara');
  await page.getByLabel('Monthly Salary').fill('20000');
  await button('Save').click(); await wait(2500);
  const zara = page.getByTestId('payroll-row').filter({ hasText: 'Zara' }).first();
  const t = await zara.innerText();
  if (!/20,000/.test(t)) throw new Error('Zara row: ' + t);
  if (num(await zara.getByTestId('row-left').innerText()) !== 20000) throw new Error('left ' + (await zara.getByTestId('row-left').innerText()));
});

await step('the salary expense account lists staff, not vouchers, and a name opens that person\'s statement', async () => {
  for (const [width, height] of [[1366, 900], [390, 800]]) {
    await page.setViewportSize({ width, height }); await wait(1500);
    await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(3000);
    await button('Accounts').click(); await wait(1500);
    await page.getByText('Operating Expenses', { exact: true }).filter({ visible: true }).first().click(); await wait(1500);
    const detail = page.getByTestId('staff-detail');
    const t = await detail.innerText();
    for (const x of ['Bilal', 'Zara', 'Given to staff']) if (!t.includes(x)) throw new Error('missing ' + x + ': ' + t.replace(/\s+/g, ' '));
    if (await page.locator('[data-voucher]').count()) throw new Error('voucher cards are still shown');
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/staff-' + width + '.png' });
    await detail.locator('[data-staff="Bilal"]').click(); await wait(800);
    const one = await page.getByTestId('staff-statement').innerText();
    for (const x of ['Bilal', 'Total given', 'Weekly', 'week 1', 'eid']) if (!one.includes(x)) throw new Error('statement missing ' + x + ': ' + one.replace(/\s+/g, ' ').slice(0, 500));
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 1) throw new Error('page is ' + over + 'px too wide');
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByTestId('staff-statement').getByRole('button', { name: 'PDF' }).click()]);
    if (!file.suggestedFilename().endsWith('.pdf')) throw new Error('got ' + file.suggestedFilename());
    await page.getByLabel('Search this account').fill('zar'); await wait(600);
    const found = await page.getByTestId('staff-detail').innerText();
    if (!found.includes('Zara') || found.includes('Bilal')) throw new Error('search: ' + found);
    await page.getByLabel('Search this account').fill(''); await wait(400);
    await page.locator('[data-staff="Bilal"]').click(); await wait(500);
    await page.getByTestId('staff-statement').getByRole('button', { name: /week 1/ }).click(); await wait(1500);
    if (!(await page.locator('body').innerText()).includes('PAY-0001')) throw new Error('voucher did not open');
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/person-' + width + '.png' });
  }
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
