/**
 * Browser test (EMULATORS only): the Edit button on top of a customer or supplier statement opens
 * their profile, saves it and returns to the statement, on laptop and phone.
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';

const rules = fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089'}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1200) => page.waitForTimeout(ms);
let failed = false;

async function step(name, fn) {
  try {
    await fn();
    console.log('OK  ', name);
  } catch (e) {
    failed = true;
    console.log('FAIL', name, '-', e.message.split('\n')[0].slice(0, 300));
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fail-${Date.now()}.png` });
  }
}

const reload = async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button('Accounts').waitFor({ timeout: 60000 });
  await wait(2500);
};

await step('sign up and add a customer and a supplier', async () => {
  const email = `edit-${Date.now()}@example.com`;
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.getByText('Create a new account').click({ timeout: 90000 });
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('Emulator-only-123');
  await button('Create account').click();
  await page.getByText('Verify your email').waitFor({ timeout: 30000 });
  const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
  await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
  await button('I have verified my email').click();
  await button('Accounts').waitFor({ timeout: 45000 });
  await wait(4000);
  for (const [who, kind] of [['Ali Traders', 'Customers'], ['Karachi Cloth', 'Suppliers']]) {
    await button('Accounts').click(); await wait();
    await page.getByRole('button', { name: /^(Add|New|Add Account)/ }).filter({ visible: true }).first().click(); await wait();
    const form = page.getByRole('dialog').last();
    await form.locator('select').first().selectOption(kind);
    await form.locator('input[type="text"]').first().fill(who);
    await button('Save').click(); await wait(3000);
  }
});

for (const [width, height] of [[1366, 800], [390, 800]]) {
  for (const [who, from] of [['Ali Traders', 'Accounts'], ['Karachi Cloth', 'Accounts'], ['Ali Traders', 'Dashboard']]) {
    await step(`${width}px: Edit on ${who}'s statement, opened from ${from}`, async () => {
      await page.setViewportSize({ width, height });
      await wait(); // the statement moves from the side pane to full screen first
      await reload();
      if (from === 'Accounts') {
        await button('Accounts').click(); await wait();
      } else {
        await page.getByRole('button', { name: /^Customers/ }).filter({ visible: true }).last().click(); await wait();
        // Leave the list, then open the statement from another section.
        await button('Dashboard').click(); await wait();
        await button('Accounts').click(); await wait();
      }
      await page.getByText(who).filter({ visible: true }).first().click(); await wait();
      await button('Edit').click(); await wait(2000);
      const form = page.getByRole('dialog', { name: 'Edit Account' });
      await form.waitFor({ timeout: 5000 });
      const phone = `0300 ${width}${who.length}`;
      await form.locator('input[type="tel"]').first().fill(phone, { timeout: 5000 });
      await button('Save').click({ timeout: 5000 }); await wait(3000);
      if (await form.count()) throw new Error('form did not close');
      const body = await page.locator('body').innerText();
      if (!body.includes(phone)) throw new Error('new phone number is not shown');
    });
  }
}

await browser.close();
console.log(failed ? 'FAILED' : 'done');
process.exit(failed ? 1 : 0);
