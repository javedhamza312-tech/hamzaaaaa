/**
 * Device limit against the Firebase EMULATORS (never the real project): a paid account for 1 device works on
 * the first device, another device is told "Device limit reached", and once the owner frees the place it works.
 * Run like paidUntil.e2e.mjs (same emulators and app settings; needs playwright-core).
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const APP = 'http://127.0.0.1:3999/', AUTH = 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui', DB = 'http://127.0.0.1:8090/v1/projects/demo-hisabui/databases/(default)/documents/';
const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch('http://127.0.0.1:8090/emulator/v1/projects/demo-hisabui:securityRules', { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }) });
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
const page = await ctx.newPage();
page.on('dialog', (d) => d.accept());
const vis = (n) => page.getByRole('button', { name: n, exact: true }).filter({ visible: true }).first();
const w = (ms = 1500) => page.waitForTimeout(ms);
let failed = false;
async function step(name, fn) { if (failed) return; try { await fn(); console.log('OK  ', name); } catch (e) { failed = true; console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 300)); await page.screenshot({ path: 'device-fail.png' }); } }
const email = `dev-${Date.now()}@example.com`; let uid = '';
const H = { Authorization: 'Bearer owner', 'content-type': 'application/json' };
const admin = async (method, path, body) => { const r = await fetch(DB + path, { method, headers: H, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(`admin ${method} ${path} ${r.status}`); };
const ts = () => ({ timestampValue: new Date().toISOString() });
await step('sign up', async () => {
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.getByText('Create a new account').click({ timeout: 90000 });
  await page.getByLabel('Email address').fill(email); await page.getByLabel('Password').fill('Emulator-only-123');
  await vis('Create account').click(); await page.getByText('Verify your email').waitFor({ timeout: 30000 });
  const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
  await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
  await vis('I have verified my email').click(); await vis('Dashboard').waitFor({ timeout: 45000 }); await w(3000);
  const acc = await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-hisabui/accounts:query', { method: 'POST', headers: H, body: '{}' })).json();
  uid = (acc.userInfo || []).find((u) => u.email === email)?.localId; if (!uid) throw new Error('no uid');
});
await step('paid for 1 device: the first device gets in and takes slot1', async () => {
  await admin('PATCH', `subscriptions/${uid}`, { fields: { paidUntil: { stringValue: '2027-12-06' }, devices: { integerValue: '1' } } });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await vis('Dashboard').waitFor({ timeout: 30000 }); await w(2500);
});
await step('the same device keeps working after a reload', async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await vis('Dashboard').waitFor({ timeout: 30000 }); await w(1500);
  if (await page.getByText('Device limit reached').count()) throw new Error('blocked its own device');
});
await step('a second device (new browser storage) is told "Device limit reached"', async () => {
  const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const p2 = await ctx2.newPage();
  await p2.goto(APP, { waitUntil: 'domcontentloaded' });
  await p2.getByLabel('Email address').fill(email); await p2.getByLabel('Password').fill('Emulator-only-123');
  await p2.getByRole('button', { name: 'Sign in with Email', exact: true }).filter({ visible: true }).first().click();
  await p2.getByText('Device limit reached').waitFor({ timeout: 30000 });
  await p2.getByText('This subscription is for 1 device').waitFor({ timeout: 3000 });
  globalThis.p2 = p2;
});
await step('the owner frees slot1 in the console -> the second device gets in', async () => {
  await admin('DELETE', `subscriptions/${uid}/devices/slot1`);
  const p2 = globalThis.p2;
  await p2.reload({ waitUntil: 'domcontentloaded' });
  await p2.getByRole('button', { name: 'Dashboard', exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30000 });
});
await browser.close(); console.log(failed ? 'FAILED' : 'done'); process.exit(failed ? 1 : 0);
