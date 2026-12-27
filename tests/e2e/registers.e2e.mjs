/**
 * Browser test (EMULATORS only) of the Sales and Purchase Register: buy 100 mats at 300, sell 20 at 500,
 * then read both registers (item lines, cost, profit, totals), search one date that has nothing,
 * download PDF / Excel / CSV, and open every other report on a laptop and a phone screen.
 * Run (same set-up as smokeTabs.e2e.mjs): node tests/e2e/registers.e2e.mjs
 */
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const SHOTS = process.env.SHOTS || '';
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
await context.addInitScript(() => localStorage.setItem('hp-tour-off', '1'));
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message.slice(0, 300)));
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1200) => page.waitForTimeout(ms);
const field = (label) => page.getByText(label, { exact: true }).filter({ visible: true }).last().locator('xpath=..').locator('input').first();
// The pick-lists are searchable pop-ups now (not native selects): open one and tap the choice.
const pickFrom = async (trigger, text) => {
  await trigger.click();
  const sheet = trigger.page().getByRole('dialog').last();
  const search = sheet.getByLabel('Search');
  if (await search.count()) await search.fill(text);
  await sheet.getByRole('button', { name: text }).first().click();
};
let failed = 0;
const step = async (name, fn) => {
  try { await fn(); console.log('OK  ', name); } catch (e) {
    failed++; console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 500));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/fail-${failed}.png` });
  }
};
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

const addParty = async (kind, name, phone) => {
  await page.getByRole('button', { name: kind }).filter({ visible: true }).first().click(); await wait(800); await button('Add Manually').click(); await wait(600);
  await page.getByPlaceholder(/name/i).filter({ visible: true }).first().fill(name);
  await page.getByPlaceholder('+92 300 1234567').fill(phone);
  await page.getByRole('button', { name: /Save/ }).filter({ visible: true }).last().click(); await wait(3000);
};
const addItem = async (qty, rate) => {
  await page.getByText('Add Item/Service').first().click();
  await page.getByText('Prayer Mat').filter({ visible: true }).last().click(); await wait(600);
  await page.getByText('Quantity', { exact: false }).filter({ visible: true }).last().locator('xpath=..').locator('input').first().fill(qty);
  await page.getByText('Rate (PKR)', { exact: true }).locator('xpath=..').locator('input').first().fill(rate);
  await button('Add to Invoice').click(); await button('Save').click(); await wait(5000);
};

await step('sign up', async () => {
  const email = `reg-${Date.now()}@example.com`;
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
  await wait(4000);
});

await step('add a product, buy 100 at 300, sell 20 at 500', async () => {
  await button('Inventory').click();
  await button('Add Product').click();
  await field('Product Name *').fill('Prayer Mat');
  await field('Purchase Rate').fill('300');
  await button('Save').click(); await wait(3000);
  await button('Dashboard').click(); await wait(1500);
  await page.getByRole('button', { name: 'Open quick actions menu' }).click(); await wait(800);
  await page.getByText('Create Purchase').filter({ visible: true }).first().click(); await wait(2000);
  await page.getByRole('button', { name: 'Add Supplier' }).filter({ visible: true }).first().click(); await wait(800);
  await page.getByPlaceholder('Supplier Name').fill('Karachi Cloth');
  await page.getByPlaceholder('Phone').fill('0300 7654321');
  await button('Add').click(); await wait(3000);
  await page.getByText('Add Item/Service').first().click(); await wait(600);
  const product = page.getByLabel('Item 1', { exact: true }).last();
  await pickFrom(product, 'Prayer Mat');
  await page.getByText('Qty', { exact: true }).last().locator('xpath=..').locator('input').first().fill('100');
  await page.getByText('Rate', { exact: true }).last().locator('xpath=..').locator('input').nth(1).fill('300');
  await button('Done').click(); await wait(600);
  await page.getByRole('button', { name: /^save$/i }).filter({ visible: true }).first().click(); await wait(5000);
  await button('Transactions').click(); await button('Sales').click(); await wait(2000);
  await addParty('Add Customer', 'Ali Traders', '0300 1234567');
  await addItem('20', '500');
});

const openReport = async (title) => {
  await button('Reports').click(); await wait(600);
  if (!(await page.getByRole('searchbox', { name: 'Search reports' }).count())) { await button('Reports').click(); await wait(600); }
  await page.locator('button', { hasText: title }).first().click(); await wait(1000);
};
const registerText = () => page.getByTestId('register').innerText();

await step('Sales Register: invoice, item line, cost 6,000, profit 4,000 (66.67%)', async () => {
  await openReport(/Sales (Register|Report)/);
  const t = await registerText();
  for (const s of ['INV-0001', 'Ali Traders', 'Prayer Mat', '10,000.00', '6,000.00', '4,000.00', '66.67', 'Total (1)']) {
    if (!t.includes(s)) throw new Error('missing "' + s + '" in: ' + t.replace(/\s+/g, ' ').slice(0, 500));
  }
  await shot('sales-register');
});

await step('one date with no sale shows an empty report; today shows it again', async () => {
  const one = page.getByLabel('One date');
  await one.fill('2020-01-05'); await wait(800);
  if (await page.getByTestId('register').count()) throw new Error('rows shown for 2020-01-05');
  const heading = await page.getByTestId('report-heading').innerText();
  if (!heading.includes('05-01-2020')) throw new Error('heading: ' + heading);
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await one.fill(today); await wait(800);
  if (!(await registerText()).includes('INV-0001')) throw new Error('today does not show the sale');
});

await step('PDF, Excel and CSV download', async () => {
  for (const [name, ext] of [[/PDF/i, '.pdf'], [/Excel/i, '.xls'], [/CSV/, '.csv']]) {
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name }).filter({ visible: true }).first().click()]);
    if (!d.suggestedFilename().includes(ext)) throw new Error('got ' + d.suggestedFilename());
    const path = await d.path();
    if (readFileSync(path).length < 100) throw new Error('empty file ' + d.suggestedFilename());
    if (SHOTS) await d.saveAs(`${SHOTS}/${d.suggestedFilename()}`);
  }
});

await step('Purchase Register: bill, supplier, 30,000, no profit columns', async () => {
  await openReport(/Purchases? (Register|Report)/);
  const t = await registerText();
  for (const s of ['Karachi Cloth', 'Prayer Mat', '30,000.00', 'Total (1)']) if (!t.includes(s)) throw new Error('missing "' + s + '" in: ' + t.replace(/\s+/g, ' ').slice(0, 500));
  if (/PROFIT/i.test(t)) throw new Error('profit column on the purchase side');
});

for (const [width, height] of [[1366, 900], [390, 800]]) {
  await step(`every report opens cleanly at ${width}px`, async () => {
    await page.setViewportSize({ width, height });
    await button('Reports').click(); await wait(800);
    if (!(await page.getByRole('searchbox', { name: 'Search reports' }).count())) { await button('Reports').click(); await wait(800); }
    const menu = page.getByRole('searchbox', { name: 'Search reports' }).locator('xpath=following-sibling::div[1]').locator('button');
    const n = await menu.count();
    if (n < 10) throw new Error('only ' + n + ' reports in the menu');
    const bad = [];
    for (let i = 0; i < n; i++) {
      const title = (await menu.nth(i).innerText()).split('\n')[0];
      await menu.nth(i).click(); await wait(500);
      const heading = page.getByTestId('report-heading');
      if (!(await heading.count())) { bad.push(title + ': no heading'); }
      const text = await page.locator('body').innerText();
      const m = text.match(/\bNaN\b|\bundefined\b|Infinity|\[object Object\]/);
      if (m) bad.push(title + ': shows ' + m[0]);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 1) bad.push(title + `: page is ${over}px too wide`);
      await shot(`r${width}-${i}`);
      await button('Back').click(); await wait(500);
    }
    console.log('     reports opened:', n);
    if (bad.length) throw new Error(bad.join(' ; '));
  });
}

await step('phone: the Sales Register is a list of cards with the items inside', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Reports').waitFor({ timeout: 60000 }); await wait(2500);
  await openReport(/Sales Register/);
  await shot('register-390');
  if (await page.getByLabel('One date').isVisible()) throw new Error('date choices should be folded on a phone');
  const cards = page.getByTestId('register-cards');
  await cards.getByRole('button', { name: /Ali Traders/ }).click();
  const t = await cards.innerText();
  for (const s of ['Prayer Mat', '20.00 x 500.00', 'Cost 6,000.00', 'Profit 4,000.00', 'View invoice']) if (!t.includes(s)) throw new Error('card is missing ' + s + ': ' + t.replace(/\s+/g, ' '));
  await shot('register-390-open');
  await page.getByTestId('filter-toggle').click();
  await page.getByLabel('One date').fill('2020-01-05'); await wait(800);
  if (await page.getByTestId('register-cards').count()) throw new Error('rows shown for 2020-01-05');
});

await browser.close();
if (problems.length) console.log('\nPAGE ERRORS:\n' + [...new Set(problems)].join('\n'));
console.log(failed || problems.length ? `\n${failed} step(s) failed` : '\nall steps passed');
process.exit(failed || problems.length ? 1 : 0);
