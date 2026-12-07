/**
 * Browser test (against the Firebase EMULATORS, never the real project) of the customer statement link:
 * the owner makes a link for Ali -> a brand-new browser that is NOT signed in opens it and sees only Ali's statement
 * (no other customer, no item names, no app) -> wrong tokens show "not valid" -> Update now keeps the address ->
 * Stop sharing makes the old link read nothing at once.
 * Same set-up as portal.e2e.mjs; run: node tests/e2e/portal.e2e.mjs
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

await step('add a product, a customer and a sale of 3 at 900', async () => {
  await button('Inventory').click();
  await button('Add Product').click();
  await field('Product Name *').fill('Prayer Mat');
  await field('Opening Qty').fill('50');
  await field('Purchase Rate').fill('400');
  await button('Save').click();
  await wait(3000);
  await button('Transactions').click(); await button('Sales').click(); await wait(2000);
  await button('Add Customer').click(); await wait(800); await button('Add Manually').click(); await wait(600);
  await page.getByPlaceholder(/name/i).filter({ visible: true }).first().fill('Ali Traders');
  await page.getByPlaceholder('+92 300 1234567').fill('0300 1234567');
  await page.getByRole('button', { name: /Save/ }).filter({ visible: true }).last().click(); await wait(3000);
  await page.getByText('Add Item/Service').first().click(); await page.getByText('Prayer Mat').filter({ visible: true }).last().click(); await wait(600);
  await page.getByText('Rate (PKR)', { exact: true }).locator('xpath=..').locator('input').first().fill('900');
  await button('Add to Invoice').click(); await button('Save').click(); await wait(5000);
});

let link = '';
const anonymous = async (url) => {
  // A brand-new browser profile: nobody is signed in, nothing is stored.
  const ctx = await browser.newContext({ viewport: { width: 420, height: 800 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 200)));
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(3500);
  const text = await p.locator('body').innerText();
  return { p, ctx, text, errs };
};

await step('add a second customer (Bob) who must never be visible to Ali\'s link', async () => {
  await button('Transactions').click(); await button('Sales').click(); await wait(2000);
  await button('Add Customer').click(); await wait(800); await button('Add Manually').click(); await wait(600);
  await page.getByPlaceholder(/name/i).filter({ visible: true }).first().fill('Bob Secret Traders');
  await page.getByPlaceholder('+92 300 1234567').fill('0311 9998887');
  await page.getByRole('button', { name: /Save/ }).filter({ visible: true }).last().click(); await wait(3000);
  await page.reload({ waitUntil: 'domcontentloaded' }); await button('Dashboard').waitFor({ timeout: 45000 }); await wait(3000);
});

await step('Ali\'s page: Share statement link creates a link', async () => {
  await button('Accounts').click(); await wait(1500);
  await page.getByText('Ali Traders', { exact: true }).filter({ visible: true }).first().click(); await wait(2000);
  await page.getByRole('button', { name: 'Account options' }).click(); await wait(500);
  await page.getByText('Share statement link').click(); await wait(1500);
  await page.getByRole('button', { name: 'Create link' }).click(); await wait(3500);
  link = await page.locator('input[aria-label="Statement link"]').inputValue();
  if (!/\/portal\/[0-9A-Za-z]{32}$/.test(link)) throw new Error('link: ' + link);
});

await step('a stranger (new browser, not signed in) opens the link and sees only Ali\'s statement', async () => {
  const { p, ctx, text, errs } = await anonymous(link.replace(/^https?:\/\/[^/]+/, APP.replace(/\/$/, '')));
  try {
    if (!text.includes('Ali Traders')) throw new Error('customer name missing: ' + text.slice(0, 300));
    if (!text.includes('PKR 900.00')) throw new Error('balance missing: ' + text.slice(0, 500));
    if (!text.includes('Sales invoice INV-0001')) throw new Error('entry missing: ' + text.slice(0, 500));
    for (const secret of ['Bob', 'Secret', 'Prayer Mat', 'Inventory', 'Dashboard', 'Create invoice']) {
      if (text.includes(secret)) throw new Error('the public page leaks: ' + secret);
    }
    if (await p.locator('input').count()) throw new Error('the public page has inputs');
    if (errs.length) throw new Error('page error: ' + errs[0]);
  } finally { await ctx.close(); }
});

await step('a wrong or made-up token shows "not valid", never data', async () => {
  for (const bad of ['/portal/' + 'A'.repeat(32), '/portal/short', '/portal/' + link.split('/portal/')[1].slice(0, 31) + (link.endsWith('a') ? 'b' : 'a')]) {
    const { ctx, text } = await anonymous(APP.replace(/\/$/, '') + bad);
    try { if (!text.includes('not valid') || text.includes('Ali Traders')) throw new Error(bad + ' -> ' + text.slice(0, 200)); } finally { await ctx.close(); }
  }
});

await step('"Update now" keeps the same link address and the page still shows the statement', async () => {
  await page.getByRole('button', { name: 'Update now' }).click(); await wait(3500);
  const same = await page.locator('input[aria-label="Statement link"]').inputValue();
  if (same !== link) throw new Error('the link address changed on update');
  const { ctx, text } = await anonymous(link.replace(/^https?:\/\/[^/]+/, APP.replace(/\/$/, '')));
  try { if (!text.includes('PKR 900.00')) throw new Error('after update: ' + text.slice(0, 300)); } finally { await ctx.close(); }
});

await step('Stop sharing: the old link reads nothing at once', async () => {
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Stop sharing' }).click(); await wait(3000);
  const { ctx, text } = await anonymous(link.replace(/^https?:\/\/[^/]+/, APP.replace(/\/$/, '')));
  try { if (!text.includes('not valid') || text.includes('Ali Traders')) throw new Error('still readable: ' + text.slice(0, 300)); } finally { await ctx.close(); }
});

await step('no page errors in the app', async () => {
  if (pageErrors.length) throw new Error(pageErrors[0]);
});
console.log(passed + ' steps passed');
await browser.close();
process.exit(failed ? 1 : 0);
