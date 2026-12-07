/**
 * Browser test (against the Firebase EMULATORS, never the real project) of Piece Work: add the day's pieces with a rate ->
 * week total = sum of pieces x rate -> edit and delete an entry -> give a payment (normal expense) -> edit and delete the
 * payment -> same after a reload. Run: node tests/e2e/pieceWork.e2e.mjs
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
const tid = async (id) => num(await page.getByTestId(id).innerText());
const openPiece = async () => {
  await button('More').click(); await wait(600);
  await page.getByText('Piece Work').filter({ visible: true }).first().click(); await wait(900);
};
const addEntry = async (pieces, rate) => {
  await page.getByLabel('Pieces', { exact: true }).fill(String(pieces));
  await page.getByLabel('Rate per piece', { exact: true }).fill(String(rate));
  await page.getByRole('button', { name: 'Add', exact: true }).click(); await wait(1800);
};
const expectWeek = async (pieces, total, label) => {
  const p = await tid('piece-pieces'), t = await tid('piece-total');
  if (p !== pieces || t !== total) throw new Error(label + ': pieces ' + p + ' total ' + t + ' expected ' + pieces + ' / ' + total);
};
const givePay = async (amount) => {
  await button('Give payment').click(); await wait(500);
  await page.getByLabel('Payment amount').fill(String(amount));
  await page.getByRole('button', { name: 'Continue', exact: true }).click(); await wait(1500);
  const select = page.locator('select').filter({ visible: true }).filter({ has: page.locator('option', { hasText: /^Operating Expenses/ }) }).first();
  await select.selectOption({ label: 'Operating Expenses' });
  await button('Save').click(); await wait(4500);
};

await step('open Piece Work: the week is shown, everything starts at zero', async () => {
  await openPiece();
  if (!/\d{2}-\d{2}-\d{4}/.test(await page.getByTestId('piece-week').innerText())) throw new Error('week label missing');
  await expectWeek(0, 0, 'start');
  await page.getByLabel('Week starts on').selectOption('6'); await wait(500);
  const first = (await page.getByTestId('piece-week').innerText()).match(/(\d{2})-(\d{2})-(\d{4})/);
  if (new Date(Date.UTC(+first[3], +first[2] - 1, +first[1])).getUTCDay() !== 6) throw new Error('week does not start on Saturday: ' + first[0]);
});

await step('100 pieces at 10 = 1,000 (the preview shows it before saving)', async () => {
  await page.getByLabel('Pieces', { exact: true }).fill('100');
  await page.getByLabel('Rate per piece', { exact: true }).fill('10'); await wait(300);
  if (!(await page.getByTestId('piece-preview').innerText()).includes('1,000')) throw new Error('preview: ' + (await page.getByTestId('piece-preview').innerText()));
  await page.getByRole('button', { name: 'Add', exact: true }).click(); await wait(1800);
  await expectWeek(100, 1000, 'first entry');
});

await step('50 pieces at a different rate 12 = 600; week total 1,600 (rate was suggested from the last entry)', async () => {
  const suggested = await page.getByLabel('Rate per piece', { exact: true }).inputValue();
  if (num(suggested) !== 10) throw new Error('rate not suggested: ' + suggested);
  await addEntry(50, 12);
  await expectWeek(150, 1600, 'second entry');
});

await step('Edit the first entry: 100 -> 120 pieces, total becomes 1,800', async () => {
  await page.locator('[aria-label="Edit pieces entry"]').first().click(); await wait(500);
  await page.locator('[aria-label="Edit pieces"]').fill('120');
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await wait(1800);
  await expectWeek(170, 1800, 'after edit');
});

await step('Delete the second entry: pieces 120, total 1,200', async () => {
  const entry = page.getByTestId('piece-entry').filter({ hasText: '50 pieces' }).first();
  await entry.locator('[aria-label="Delete pieces entry"]').click(); await wait(600);
  await page.getByRole('button', { name: 'Yes', exact: true }).click(); await wait(2500);
  await expectWeek(120, 1200, 'after delete');
  if ((await tid('piece-left')) !== 1200) throw new Error('left should be 1,200');
});

await step('Give payment 500: it is an expense, paid 500 and left 700', async () => {
  await givePay(500);
  if ((await tid('piece-paid')) !== 500 || (await tid('piece-left')) !== 700) throw new Error('paid ' + (await tid('piece-paid')) + ' left ' + (await tid('piece-left')));
});

await step('Edit the payment 500 -> 600: left 600', async () => {
  await page.locator('[aria-label="Edit payment"]').first().click(); await wait(1500);
  const input = page.getByRole('dialog').getByText('Total (Rs=)').locator('xpath=..').locator('input').first();
  if (num(await input.inputValue()) !== 500) throw new Error('form did not open with 500');
  await input.fill('600');
  await button('Save').click(); await wait(5000);
  if ((await tid('piece-paid')) !== 600 || (await tid('piece-left')) !== 600) throw new Error('after edit paid ' + (await tid('piece-paid')) + ' left ' + (await tid('piece-left')));
});

await step('Delete the payment: paid 0, left 1,200 again', async () => {
  await page.locator('[aria-label="Delete payment"]').first().click(); await wait(600);
  await page.getByRole('button', { name: 'Yes', exact: true }).click(); await wait(3500);
  if ((await tid('piece-paid')) !== 0 || (await tid('piece-left')) !== 1200) throw new Error('after delete paid ' + (await tid('piece-paid')) + ' left ' + (await tid('piece-left')));
});

await step('pay the whole week 1,200: left 0', async () => {
  await givePay(1200);
  if ((await tid('piece-left')) !== 0) throw new Error('left ' + (await tid('piece-left')));
});

await step('everything is the same after a reload', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(4000);
  await openPiece();
  await expectWeek(120, 1200, 'after reload');
  if ((await tid('piece-paid')) !== 1200 || (await tid('piece-left')) !== 0) throw new Error('paid/left after reload');
});

await step('Enter adds an entry, the week stays a Saturday week after a reload, and the WhatsApp text carries the totals', async () => {
  await page.getByLabel('Pieces', { exact: true }).fill('10');
  await page.getByLabel('Rate per piece', { exact: true }).fill('10');
  await page.getByLabel('Rate per piece', { exact: true }).press('Enter'); await wait(2000);
  await expectWeek(130, 1300, 'after Enter');
  if ((await tid('piece-left')) !== 100) throw new Error('left should be 100');
  const href = decodeURIComponent((await page.getByRole('link', { name: /Share week on WhatsApp/ }).getAttribute('href')) || '');
  if (!href.includes('Total amount') || !href.includes('1,300')) throw new Error('whatsapp text: ' + href.slice(0, 300));
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(4000);
  await openPiece();
  const m = (await page.getByTestId('piece-week').innerText()).match(/(\d{2})-(\d{2})-(\d{4})/);
  if (new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])).getUTCDay() !== 6) throw new Error('week moved off Saturday after reload: ' + m[0]);
  await expectWeek(130, 1300, 'after reload 2');
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
