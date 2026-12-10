/**
 * Browser test (EMULATORS only): the three first steps on the dashboard for a new user, on laptop and phone,
 * and a payment preview that carries no sales terms.
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const SHOTS = process.env.SHOTS;

const rules = fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
await fetch(`${process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089'}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const wait = (ms = 1200) => page.waitForTimeout(ms);
const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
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
  const email = `start-${Date.now()}@example.com`;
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


const field = (label) => page.getByText(label, { exact: true }).locator("xpath=..").locator("input, select").first();
const guide = () => page.getByTestId("getting-started");
const done = async (n) => {
  await button("Dashboard").click(); await wait(1500);
  const t = await guide().innerText();
  if (!t.includes(n + " of 3 steps done")) throw new Error("guide: " + t.split("\n").slice(0, 3).join(" | "));
};

await step("a new user sees three steps, none done, on laptop and phone", async () => {
  await done(0);
  await shot("guide-laptop");
  await page.setViewportSize({ width: 390, height: 800 }); await wait(800);
  await shot("guide-phone");
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  if (wide > 391) throw new Error("wider than the phone: " + wide);
  await page.setViewportSize({ width: 1366, height: 800 }); await wait(800);
});

await step("step 1 adds a customer without leaving the dashboard", async () => {
  await page.getByTestId("step-customer").click(); await wait(1000);
  await page.getByPlaceholder(/name/i).filter({ visible: true }).first().fill("Ali Traders");
  await page.getByPlaceholder("+92 300 1234567").fill("0300 1234567");
  await page.getByRole("button", { name: /Save/ }).filter({ visible: true }).last().click(); await wait(3000);
  await done(1);
});

await step("step 2 opens the new item form, and only that one time", async () => {
  await page.getByTestId("step-item").click(); await wait(1500);
  await field("Product Name *").fill("Prayer Mat");
  await field("Opening Qty").fill("50");
  await field("Purchase Rate").fill("400");
  await button("Save").click(); await wait(3000);
  await button("Accounts").click(); await wait(800);
  await button("Inventory").click(); await wait(1500);
  if (await page.getByText("Product Name *", { exact: true }).filter({ visible: true }).count()) throw new Error("item form opened again");
  await done(2);
});

await step("step 3 opens the first bill; once saved the guide is gone", async () => {
  await page.getByTestId("step-bill").click(); await wait(2000);
  await page.getByText("Select", { exact: true }).filter({ visible: true }).first().click(); await wait(800);
  await page.getByText("Ali Traders", { exact: true }).filter({ visible: true }).last().click(); await wait(800);
  await page.getByText("Add Item/Service").first().click(); await page.getByText("Prayer Mat").filter({ visible: true }).last().click(); await wait(600);
  await page.getByText("Rate (PKR)", { exact: true }).locator("xpath=..").locator("input").first().fill("900");
  await button("Add to Invoice").click();  await button("Save").click(); await wait(6000);
  await page.reload({ waitUntil: "domcontentloaded" }); await button("Dashboard").waitFor({ timeout: 45000 }); await wait(3500);
  await button("Dashboard").click(); await wait(1500);
  if (await guide().count()) throw new Error("guide still shown after a sale");
});

await step("a payment preview has no sales terms and no remaining balance", async () => {
  await openExpenseForm();
  await newExpense("Tea");
  await dialog().getByLabel("Amount", { exact: true }).fill("100");
  await button("Save").click(); await wait(4000);
  await openStatement("Tea");
  await button("View").click(); await wait(1500);
  const t = await page.locator(".invoice-preview").innerText();
  if (/Terms|Remaining Balance/i.test(t)) throw new Error("found: " + t.match(/Terms|Remaining Balance/i)[0]);
});

await step("the guide can be hidden and stays hidden", async () => {
  const other = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const p = await other.newPage();
  const email = "hide-" + Date.now() + "@example.com";
  await p.goto(APP, { waitUntil: "domcontentloaded" });
  await p.getByText("Create a new account").click({ timeout: 90000 });
  await p.getByLabel("Email address").fill(email);
  await p.getByLabel("Password").fill("Emulator-only-123");
  await p.getByRole("button", { name: "Create account", exact: true }).click();
  await p.getByText("Verify your email").waitFor({ timeout: 30000 });
  const { oobCodes } = await (await fetch(AUTH + "/oobCodes")).json();
  await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
  await p.getByRole("button", { name: "I have verified my email" }).click();
  await p.getByTestId("getting-started").waitFor({ timeout: 45000 });
  await p.getByRole("button", { name: "Hide guide" }).click();
  await p.reload({ waitUntil: "domcontentloaded" }); await p.getByTestId("glance").waitFor({ timeout: 45000 }); await p.waitForTimeout(3000);
  if (await p.getByTestId("getting-started").count()) throw new Error("guide came back");
  await other.close();
});

await browser.close();
console.log(failed ? "FAILED" : "done");
process.exit(failed ? 1 : 0);
