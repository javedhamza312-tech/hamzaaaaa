/**
 * Browser test (EMULATORS only): one expense entry with several items. It is added, checked in the
 * lists and in each account's statement, edited, and shown on laptop and phone.
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const SHOTS = process.env.SHOTS;

const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089'}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const context = await browser.newContext({ viewport: { width: 1366, height: 800 } });
await context.addInitScript(() => localStorage.setItem('hp-tour-off', '1'));
const page = await context.newPage();
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1200) => page.waitForTimeout(ms);
const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
// The pick-lists are searchable pop-ups now (not native selects): open one and tap the choice.
const pickFrom = async (trigger, text) => {
  await trigger.click();
  const sheet = trigger.page().getByRole('dialog').last();
  const search = sheet.getByLabel('Search');
  if (await search.count()) await search.fill(text);
  await sheet.getByRole('button', { name: text }).first().click();
};
let failed = false;

async function step(name, fn) {
  try {
    await fn();
    console.log('OK  ', name);
  } catch (e) {
    failed = true;
    console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 300));
    await shot(`fail-${Date.now()}`);
  }
}

const dialog = () => page.getByRole('dialog').last();
const total = () => dialog().getByTestId('expense-total').innerText();
const body = () => page.locator('body').innerText();

const openExpenseForm = async () => {
  await button('Dashboard').click(); await wait(800);
  await page.getByRole('button', { name: 'Open quick actions menu' }).click(); await wait(500);
  await page.getByText('Create Expense', { exact: true }).filter({ visible: true }).first().click(); await wait(1200);
};

/** Types a new expense account into the form; it lands in the first empty line, or in a new one. */
const newExpense = async (name) => {
  await button('+ New Expense').click();
  await dialog().getByLabel('Expense account name (e.g. Office Rent)').fill(name);
  const box = dialog().getByLabel('Expense account name (e.g. Office Rent)');
  await button('Add').click();
  await box.waitFor({ state: 'detached', timeout: 30000 }); // saved; a slow database must not race the next click
  await wait(500);
};

const openStatement = async (name) => {
  await button('Accounts').click(); await wait(800);
  await page.getByText(name, { exact: true }).filter({ visible: true }).first().click(); await wait(1500);
};

await step('sign up and reach the dashboard', async () => {
  const email = `lines-${Date.now()}@example.com`;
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

await step('one expense with five items shows each line and the total', async () => {
  await openExpenseForm();
  const items = [['Sui Gas', '1040'], ['Home Electric', '27731'], ['Electricity Bill', '66359'], ['Home PTCL', '4750'], ['Office PTCL', '3910']];
  for (const [i, [name, amount]] of items.entries()) {
    await newExpense(name);
    await dialog().getByLabel(i ? `Amount ${i + 1}` : 'Amount', { exact: true }).fill(amount);
  }
  if ((await dialog().getByTestId('expense-line').count()) !== 5) throw new Error('expected 5 lines');
  if ((await total()) !== '103,790.00') throw new Error('total: ' + (await total()));
  await dialog().getByLabel('Narration').fill('Monthly bills');
  await shot('form-laptop');
  await button('Save').click(); await wait(4000);
  if (await page.getByRole('dialog', { name: 'Create Expense' }).count()) throw new Error('not saved: ' + (await dialog().innerText()).slice(0, 300));
});

await step('a line can be removed; a blank line is ignored and a half-filled one is refused', async () => {
  await openExpenseForm();
  await newExpense('Tea');
  await dialog().getByLabel('Amount', { exact: true }).fill('100');
  await button('Paid To').click();
  await dialog().getByLabel('Amount 2', { exact: true }).fill('55');
  await button('Save').click(); await wait(800);
  if (!/Please select/.test(await dialog().innerText())) throw new Error('line without account was accepted');
  await button('Remove line 2').click();
  if ((await total()) !== '100.00') throw new Error('total after remove: ' + (await total()));
  await button('Paid To').click(); // left blank
  await button('Save').click(); await wait(4000);
  if (await page.getByRole('dialog', { name: 'Create Expense' }).count()) throw new Error('single expense not saved');
});

await step('the list names the items and each account shows only its own amount', async () => {
  await button('Transactions').click(); await wait(1500);
  if (!/Sui Gas, Home Electric \+3/.test(await body())) throw new Error('summary name missing in Transactions');
  await openStatement('Sui Gas');
  await shot('statement-laptop');
  const card = await page.locator('[data-voucher]').filter({ visible: true }).first().innerText();
  if (!/1,040/.test(card.split('\n').slice(0, 3).join(' '))) throw new Error('card amount: ' + card);
  if (!/Home Electric: 27,731/.test(card)) throw new Error('items not listed: ' + card);
});

await step('the preview lists every item', async () => {
  await button('View').click(); await wait(1500);
  const table = await page.getByTestId('expense-preview').innerText();
  for (const t of ['Sui Gas', 'Office PTCL', '103,790']) {
    if (!(t === '103,790' ? await body() : table).includes(t)) throw new Error('preview misses ' + t);
  }
  await shot('preview');
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(3500);
});

await step('Edit brings back every line; the corrected entry replaces the old one', async () => {
  await openStatement('Sui Gas');
  await button('Edit entry').click(); await wait(2500);
  if (!(await page.getByRole('dialog', { name: 'Edit Expense' }).count())) throw new Error('expense form not opened');
  if ((await dialog().getByTestId('expense-line').count()) !== 5) throw new Error('lines not restored');
  if ((await total()) !== '103,790.00') throw new Error('total: ' + (await total()));
  await dialog().getByLabel('Amount', { exact: true }).fill('1500');
  await button('Remove line 5').click();
  await button('Save').click(); await wait(5000);
  if (await page.getByRole('dialog', { name: 'Edit Expense' }).count()) throw new Error('edit not saved: ' + (await dialog().innerText()).slice(0, 300));
  const cards = page.locator('[data-voucher]').filter({ visible: true });
  if ((await cards.count()) !== 1) throw new Error('cards on Sui Gas: ' + (await cards.count()));
  if (!/1,500/.test(await cards.first().innerText())) throw new Error('new amount missing');
  await openStatement('Office PTCL');
  if (/3,910/.test(await page.locator('main, body').first().innerText())) throw new Error('removed line still counts');
});

await step('on a phone the lines fit and a single expense opens for editing too', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await wait();
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(3500);
  await openStatement('Tea');
  await button('Edit entry').click(); await wait(2000);
  if ((await total()) !== '100.00') throw new Error('single expense total: ' + (await total()));
  await button('Paid To').click();
  await pickFrom(dialog().getByLabel('Expense Account 2'), 'Sui Gas');
  await dialog().getByLabel('Amount 2', { exact: true }).fill('1234567.89');
  const overflow = await dialog().getByTestId('expense-line').evaluateAll((rows) =>
    rows.some((r) => r.scrollWidth > r.clientWidth + 1 || r.getBoundingClientRect().right > window.innerWidth));
  await shot('form-phone');
  if (overflow) throw new Error('a line is wider than the screen');
  await button('Save').click(); await wait(5000);
  if (await page.getByRole('dialog', { name: 'Edit Expense' }).count()) throw new Error('not saved: ' + (await dialog().innerText()).slice(0, 300));
});

await step('thirty items save in one entry', async () => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await wait();
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(3500);
  await openExpenseForm();
  for (let i = 1; i < 30; i++) await button('Paid To').click();
  for (let i = 1; i <= 30; i++) {
    await pickFrom(dialog().getByLabel(i > 1 ? `Expense Account ${i}` : 'Expense Account', { exact: true }), i % 2 ? 'Sui Gas' : 'Home Electric');
    await dialog().getByLabel(i > 1 ? `Amount ${i}` : 'Amount', { exact: true }).fill('10');
  }
  if (await button('Paid To').isEnabled()) throw new Error('more than 30 lines allowed');
  await button('Save').click(); await wait(8000);
  if (await page.getByRole('dialog', { name: 'Create Expense' }).count()) throw new Error('not saved: ' + (await dialog().innerText()).slice(0, 300));
  await openStatement('Home Electric');
  if (!/150\.00/.test(await body())) throw new Error('both-account sum of 150 not shown');
});

await browser.close();
console.log(failed ? 'FAILED' : 'done');
process.exit(failed ? 1 : 0);
