/**
 * Browser test (against the Firebase EMULATORS, never the real project) of opening the app with no internet:
 * after one visit the app must open offline, show the saved data, accept a new item, and send it when the
 * connection comes back.
 *
 * It needs a BUILT app with the service worker on and the emulators connected, so a normal `vite` run is not enough:
 *   1. In a scratch copy: src/lib/pwa.ts guard `!import.meta.env?.PROD ||` -> `false ||`, and in src/lib/firebase.ts remove
 *      `Boolean(import.meta.env?.DEV) &&` (and point the Firestore emulator at 8090 as in the other e2e tests).
 *   2. VITE_USE_EMULATORS=true npx vite build --outDir <dir>; npx vite preview --outDir <dir> --port 3999
 *   3. Start the auth + firestore emulators, then: node tests/e2e/offline.e2e.mjs
 */
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms) => page.waitForTimeout(ms);
const field = (label) => page.getByText(label, { exact: true }).filter({ visible: true }).last().locator('xpath=..').locator('input').first();
const body = () => page.locator('body').innerText();
let failed = false;
let passed = 0;
async function step(name, fn) {
  if (failed) return;
  try { await fn(); passed++; console.log('OK  ', name); } catch (e) { failed = true; console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 300)); await page.screenshot({ path: 'e2e-fail.png' }); }
}
const addProduct = async (name, qty) => {
  await button('Add Product').click();
  await field('Product Name *').fill(name);
  await field('Opening Qty').fill(String(qty));
  await field('Purchase Rate').fill('5');
  await button('Save').click();
  await wait(2500);
};

await step('sign up, add an item while online', async () => {
  const email = `off-${Date.now()}@example.com`;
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
  await button('Inventory').click();
  await wait(1500);
  await addProduct('OnlineItem', 10);
  if (!/OnlineItem/.test(await body())) throw new Error('the item was not added');
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) throw new Error('service worker is not controlling the page');
});

await step('go offline and reload: the app opens', async () => {
  await ctx.setOffline(true);
  await wait(500);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
  await wait(10000);
  if (!/Dashboard/.test(await body())) throw new Error('the app did not open offline: ' + (await body()).slice(0, 100));
});

await step('the saved item is still there offline', async () => {
  await button('Inventory').click();
  await wait(1500);
  if (!/OnlineItem/.test(await body())) throw new Error('saved item not shown offline');
});

await step('a new item can be added offline', async () => {
  await addProduct('OfflineItem', 3);
  if (!/OfflineItem/.test(await body())) throw new Error('offline item not shown');
});

await step('when the connection returns the offline item reaches the server', async () => {
  await ctx.setOffline(false);
  await wait(8000);
  const base = 'http://127.0.0.1:8090/v1/projects/demo-hisabui/databases/(default)/documents/businesses';
  const headers = { Authorization: 'Bearer owner' };
  const businesses = []; let token = ''; do { const j = await (await fetch(`${base}?pageSize=300&pageToken=${token}`, { headers })).json(); businesses.push(...(j.documents || [])); token = j.nextPageToken || ''; } while (token);
  let found = false;
  for (const b of businesses) {
    const products = (await (await fetch(`${base}/${b.name.split('/').pop()}/products`, { headers })).json()).documents || [];
    if (products.some((p) => p.fields?.name?.stringValue === 'OfflineItem')) found = true;
  }
  if (!found) throw new Error('OfflineItem never reached the server');
});

await step('no page errors', async () => { if (pageErrors.length) throw new Error(pageErrors[0]); });

await browser.close();
console.log(failed ? '\nFAILED' : `\n${passed} steps passed`);
process.exit(failed ? 1 : 0);
