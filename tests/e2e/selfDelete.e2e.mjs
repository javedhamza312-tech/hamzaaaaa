/**
 * Browser test (against the Firebase EMULATORS): "Delete my account" removes the account and its records at once.
 * Run: node tests/e2e/selfDelete.e2e.mjs
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089';
const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }) });

const DOCS = `${FIRESTORE}/v1/projects/demo-hisabui/databases/${process.env.DB_ID || '(default)'}/documents`;
/** How many documents the collection holds, read past the rules. */
const count = async (path) => ((await (await fetch(`${DOCS}/${path}?pageSize=300`, { headers: { Authorization: 'Bearer owner' } })).json()).documents || []).length;

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
await context.addInitScript(() => localStorage.setItem('hp-tour-off', '1'));
const page = await context.newPage();
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
try {
  const email = `del-${Date.now()}@example.com`;
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.getByText('Create a new account').waitFor({ timeout: 90000 });
  await page.getByText('Create a new account').click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('Emulator-only-123');
  await button('Create account').click();
  await page.getByText('Verify your email').waitFor({ timeout: 60000 });
  const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
  await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
  await button('I have verified my email').click();
  await button('Dashboard').waitFor({ timeout: 60000 });
  await page.waitForTimeout(5000);
  const users = await (await fetch(`${AUTH.replace('/emulator/v1', '/identitytoolkit.googleapis.com/v1')}/accounts:query`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: '{}' })).json();
  const uid = users.userInfo.find((u) => u.email === email).localId;
  const before = {};
  for (const p of ['accounts', 'members', 'auditLogs', 'preferences']) before[p] = await count(`businesses/${uid}/${p}`);
  const biz = (await fetch(`${DOCS}/businesses/${uid}`, { headers: { Authorization: 'Bearer owner' } })).status;
  console.log('PASS info before: business=' + biz + ' ' + JSON.stringify(before));
  check(biz === 200 && before.members > 0, 'the new account has records');

  await button('More').click();
  await button('Settings').or(page.getByText('Settings', { exact: true })).first().click();
  await page.getByText('Backup & Data').filter({ visible: true }).first().click();
  await button('Delete my account…').click();
  await page.getByLabel('Type DELETE to confirm').fill('DELETE');
  await button('Delete permanently').click();
  await page.getByText('Create a new account').waitFor({ timeout: 90000 });
  check(true, 'back on the sign-in screen');
  await page.waitForTimeout(3000);
  for (const name of ['accounts', 'members', 'auditLogs', 'preferences', 'journalEntries']) check((await count(`businesses/${uid}/${name}`)) === 0, `no ${name} left`);
  check((await fetch(`${DOCS}/businesses/${uid}`, { headers: { Authorization: 'Bearer owner' } })).status === 404, 'the business is gone');
  check((await fetch(`${DOCS}/users/${uid}`, { headers: { Authorization: 'Bearer owner' } })).status === 404, 'the profile is gone');

  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('Emulator-only-123');
  await button('Sign in with Email').click();
  await page.getByText('Email or password is incorrect.').waitFor({ timeout: 30000 });
  check(true, 'the old sign-in no longer works');
} catch (error) {
  await page.screenshot({ path: `${process.env.SHOTS || '.'}/delete-fail.png` });
  check(false, error.message.split('\n').slice(0, 4).join(' / '));
}
await browser.close();
process.exit(failed ? 1 : 0);
