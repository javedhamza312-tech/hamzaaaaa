/**
 * Browser test (against the Firebase EMULATORS, never the real project) of one full business cycle with
 * hand-computed figures, on a phone (390px) and a laptop (1366px), each with its own new account.
 *
 *   purchase 100 mats at 300 (unpaid)                               supplier 30,000, stock 100
 *   credit sale 20 at 500, 10% discount, 10% tax (INV-0001)         10,000 - 1,000 + 900 = 9,900
 *   partial payment 4,000 in cash
 *   credit note from the invoice, 5 units                           2,500 - 250 + 225 = 2,475, no cash leaves
 *   cash sale 10 at 500, then edited to 8 (INV-0002)                cash 4,000
 *   the 4,000 payment is refunded, then an expense of 1,000
 *
 *   End: cash 3,000 · customers 7,425 · suppliers 30,000 · stock 77 = 23,100 · tax payable 675
 *        sales 11,425 · purchases 30,000 · gross profit 3,850 · net profit 2,850
 *        assets 33,525 = liabilities 30,675 + equity 2,850
 *
 * It then opens every section and every report, and checks that the back button closes a form and stays on
 * the page. It fails on page errors, NaN / undefined / Infinity, "Unable to connect" and sideways scrolling.
 *
 * Run: emulators (auth 9099, firestore 8089, project demo-hisabui), the app with
 * VITE_USE_EMULATORS=true on port 3999, then: node tests/e2e/fullCycle.e2e.mjs
 * Env: APP_URL, RULES_FILE, SHOTS (screenshot folder), WIDTHS (default "390,1366").
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const APP = process.env.APP_URL || 'http://127.0.0.1:3999/';
const AUTH = process.env.AUTH_EMULATOR || 'http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://127.0.0.1:8089';
const SHOTS = process.env.SHOTS || '.';
const WIDTHS = (process.env.WIDTHS || '390,1366').split(',').map(Number);

const rules = fs.readFileSync(process.env.RULES_FILE || new URL('../../firestore.rules', import.meta.url), 'utf8');
const put = await fetch(`${FIRESTORE}/emulator/v1/projects/demo-hisabui:securityRules`, {
  method: 'PUT',
  body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }),
});
if (!put.ok) throw new Error('could not load firestore.rules: ' + (await put.text()).slice(0, 500));

const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND'] });
let totalFailed = 0;

async function run(width) {
  const phone = width < 1024;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 800 }, hasTouch: phone });
  await context.addInitScript(() => localStorage.setItem('hp-tour-off', '1'));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 300)));
  page.on('dialog', (d) => {
    console.log(`     [${width}] browser dialog: ${d.message().slice(0, 200)}`);
    void d.accept();
  });
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
  const wait = (ms = 1200) => page.waitForTimeout(ms);
  const dialog = () => page.getByRole('dialog').filter({ visible: true }).last();
  const field = (label) => page.getByText(label, { exact: true }).filter({ visible: true }).last().locator('xpath=..').locator('input').first();
  const bodyText = () => page.locator('body').innerText();
  const mainText = () => page.locator('main').innerText();

  // The pick-lists are searchable pop-ups now (not native selects): open one and tap the choice.
const pickFrom = async (trigger, text) => {
  await trigger.click();
  const sheet = trigger.page().getByRole('dialog').last();
  const search = sheet.getByLabel('Search');
  if (await search.count()) await search.fill(text);
  await sheet.getByRole('button', { name: text }).first().click();
};
let failed = 0;
  let passed = 0;
  let stopped = false;
  let shotNo = 0;
  const shot = async (name) => {
    const file = `${SHOTS}/w${width}-${String(++shotNo).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 50)}.png`;
    await page.screenshot({ path: file }).catch(() => undefined);
    return file;
  };
  /** `setup` steps create data the later ones need: when one fails the rest of this width is skipped. */
  const step = async (name, fn, setup = false) => {
    if (stopped) return;
    const errorsBefore = pageErrors.length;
    try {
      await fn();
      if (pageErrors.length > errorsBefore) throw new Error('page error: ' + pageErrors[errorsBefore]);
      passed++;
      console.log(`OK   [${width}] ${name}`);
    } catch (e) {
      failed++;
      const file = await shot('FAIL-' + name);
      console.log(`FAIL [${width}] ${name} - ${e.message.split('\n').slice(0, 3).join(' | ').slice(0, 700)}\n     screenshot: ${file}`);
      if (setup) {
        stopped = true;
        console.log('     form/dialog text: ' + (await dialog().innerText({ timeout: 2000 }).catch(() => '-')).replace(/\s+/g, ' ').slice(0, 500));
      }
    }
  };

  /** What is wrong with the screen as it is now. */
  const screenProblems = async (name) => {
    const found = [];
    const text = await bodyText();
    const bad = text.match(/\bNaN\b|\bundefined\b|\bInfinity\b|\[object Object\]|Unable to connect/i);
    if (bad) found.push(`${name}: shows "${bad[0]}"`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (phone && over > 1) found.push(`${name}: ${over}px wider than the screen (${await shot('overflow-' + name)})`);
    return found;
  };
  const clean = async (name) => {
    const found = await screenProblems(name);
    if (found.length) throw new Error(found.join(' ; '));
  };

  const num = (text) => {
    const m = String(text).match(/-?\s*(?:PKR|Rs\.?)?\s*-?\d[\d,]*(?:\.\d+)?/);
    if (!m) return NaN;
    const value = Number(m[0].replace(/[^0-9.]/g, '').replace(/^\./, ''));
    return m[0].includes('-') ? -value : value;
  };
  const expectFigures = (where, pairs) => {
    const wrong = pairs.filter(([, got, want]) => Math.abs(got - want) > 0.005 || Number.isNaN(got));
    if (wrong.length) throw new Error(`${where}: ` + wrong.map(([label, got, want]) => `${label} is ${got}, expected ${want}`).join('; '));
  };

  const goTab = async (name) => {
    if (name === 'Inventory' && phone) {
      await button('More').click();
      await wait(600);
      await page.locator('main').getByRole('button', { name: /^Inventory/ }).filter({ visible: true }).first().click();
    } else {
      await button(name).click();
    }
    await wait(900);
  };
  const quickAction = async (label) => {
    await goTab('Dashboard');
    await page.getByRole('button', { name: 'Open quick actions menu' }).click();
    await page.getByRole('menuitem', { name: label }).click();
    await wait(1500);
  };
  const closeSendPrompt = async () => {
    const prompt = page.getByRole('dialog', { name: 'Send message' });
    if (await prompt.count()) {
      await prompt.getByRole('button', { name: /Close|Skip|Not now|Cancel/ }).first().click();
      await wait(500);
    }
  };
  const saved = async (formTitleGone) => {
    await wait(4000);
    await closeSendPrompt();
    if (await formTitleGone.isVisible().catch(() => false)) {
      const alert = await page.getByRole('alert').filter({ visible: true }).allInnerTexts();
      throw new Error('the form is still open after Save: ' + (alert.join(' ') || (await dialog().innerText().catch(() => ''))).replace(/\s+/g, ' ').slice(0, 300));
    }
  };
  const openVoucher = async (no) => {
    await goTab('Transactions');
    await page.getByRole('button', { name: new RegExp(`#${no}(?!\\d)`) }).filter({ visible: true }).first().click();
    await page.getByRole('dialog', { name: 'Voucher details' }).waitFor();
  };

  const dashboard = async () => {
    await goTab('Dashboard');
    await wait(1500);
    const balances = await page.locator('main section').first().getByRole('button').allInnerTexts();
    const glance = await page.getByTestId('glance').getByRole('button').allInnerTexts();
    const after = (text) => num(text.split('\n').slice(1).join(' '));
    return {
      cash: after(balances[0]),
      bank: after(balances[1]),
      customers: after(balances[2]),
      suppliers: after(balances[3]),
      sales: after(glance[0]),
      profit: after(glance[1]),
      stock: after(glance[2]),
    };
  };

  await step('sign up and reach the dashboard', async () => {
    const email = `cycle-${width}-${Date.now()}@example.com`;
    await page.goto(APP, { waitUntil: 'domcontentloaded' });
    await page.getByText('Create a new account').click({ timeout: 120000 });
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password').fill('Emulator-only-123');
    await button('Create account').click();
    await page.getByText('Verify your email').waitFor({ timeout: 60000 });
    const { oobCodes } = await (await fetch(`${AUTH}/oobCodes`)).json();
    await fetch(oobCodes.reverse().find((c) => c.email === email).oobLink);
    await button('I have verified my email').click();
    await button('Dashboard').waitFor({ timeout: 90000 });
    // A new business creates its accounts first; a slow emulator can take a while.
    await page.getByText(/Setting up your private/).waitFor({ state: 'hidden', timeout: 120000 });
    await wait(5000);
    await clean('empty dashboard');
  }, true);

  await step('add a customer and a supplier', async () => {
    for (const [who, kind] of [['Ali Traders', 'Customers'], ['Karachi Cloth', 'Suppliers']]) {
      await goTab('Accounts');
      await page.getByRole('button', { name: /^(Add|New|Add Account)/ }).filter({ visible: true }).first().click();
      await wait(800);
      const form = page.getByRole('dialog', { name: 'Add New Account' });
      await form.getByLabel('Account Category').selectOption(kind);
      await form.getByLabel('Account Name').fill(who);
      await form.getByRole('button', { name: 'Save', exact: true }).click();
      await saved(form);
    }
  }, true);

  await step('add a product', async () => {
    await goTab('Inventory');
    await button('Add Product').click();
    await field('Product Name *').fill('Prayer Mat');
    await field('Purchase Rate').fill('300');
    await field('Retail Sale Rate').fill('500');
    await button('Save').click();
    await wait(3000);
    await page.getByText('Prayer Mat').filter({ visible: true }).first().waitFor();
  }, true);

  await step('purchase 100 at 300 from the supplier, unpaid', async () => {
    await quickAction('Create Purchase');
    const supplier = page.getByLabel('Supplier or Cash');
    await pickFrom(supplier, 'Karachi Cloth');
    await page.getByText('Add Item/Service').first().click();
    const item = page.getByRole('dialog', { name: 'Item / Service' });
    const product = item.getByLabel('Item 1');
    await pickFrom(product, 'Prayer Mat');
    await item.getByLabel('Qty').fill('100');
    await item.getByLabel('Rate').fill('300');
    await item.getByRole('button', { name: 'Done' }).click();
    const form = dialog();
    await clean('purchase form');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await saved(page.getByLabel('Supplier or Cash'));
  }, true);

  const pickParty = async (pattern) => {
    await page.getByText('Customer or Cash', { exact: true }).filter({ visible: true }).first().locator('xpath=..').getByRole('button').first().click();
    await wait(600);
    await page.getByRole('button', { name: pattern }).filter({ visible: true }).first().click();
    await wait(400);
  };
  const addSaleItem = async (qty) => {
    await page.getByText('Add Item/Service').filter({ visible: true }).first().click();
    await page.getByText('Prayer Mat').filter({ visible: true }).last().click();
    await wait(500);
    await page.getByText('Quantity', { exact: false }).filter({ visible: true }).last().locator('xpath=..').locator('input').first().fill(qty);
    await page.getByText('Rate (PKR)', { exact: true }).locator('xpath=..').locator('input').first().fill('500');
    await button('Add to Invoice').click();
  };

  await step('credit sale 20 at 500 with 10% discount and 10% tax = 9,900', async () => {
    await quickAction('Create Invoice');
    await pickParty(/Ali Traders/);
    await addSaleItem('20');
    await button('Discount & Tax').click();
    await wait(600);
    await page.getByLabel('Invoice-wise discount').check();
    await field('Invoice Discount (%)').fill('10');
    await page.getByLabel('Enable Sales Tax').check();
    await button('Invoice-level Tax').click();
    await field('GST (%)').fill('10');
    await wait(500);
    await clean('discount and tax panel');
    await page.getByRole('button', { name: 'Close', exact: true }).filter({ visible: true }).last().click();
    await wait(500);
    const text = await bodyText();
    if (!text.includes('9,900')) throw new Error('the invoice form does not show a total of 9,900');
    await clean('sales form');
    await button('Save').click();
    await saved(page.getByText('Customer or Cash', { exact: true }).first());
    await goTab('Transactions');
    if (!(await mainText()).includes('9,900')) throw new Error('INV-0001 is not listed with 9,900');
    await clean('transactions');
  }, true);

  await step('partial payment of 4,000', async () => {
    await openVoucher('INV-0001');
    await page.getByRole('dialog', { name: 'Voucher details' }).getByRole('button', { name: 'Record Payment' }).click();
    const form = page.getByRole('dialog', { name: 'Receive Payment' });
    await form.getByLabel('Payment Amount').fill('4000');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await wait(4000);
    await closeSendPrompt();
    await form.getByText(/Recorded .*4,000/).waitFor();
    await clean('receive payment');
    await form.getByRole('button', { name: 'Close', exact: true }).first().click();
    await wait(800);
  }, true);

  await step('dashboard after the payment: cash 4,000, customer 5,900, supplier 30,000', async () => {
    const d = await dashboard();
    expectFigures('dashboard', [['cash', d.cash, 4000], ['customers', d.customers, 5900], ['suppliers', d.suppliers, 30000], ['stock value', d.stock, 24000]]);
  });

  await step('credit note from the invoice for 5 units = 2,475', async () => {
    await openVoucher('INV-0001');
    await page.getByRole('dialog', { name: 'Voucher details' }).getByRole('button', { name: 'Credit Note', exact: true }).click();
    await wait(1500);
    await button('Edit item 1').click();
    const item = page.getByRole('dialog', { name: 'Item / Service' });
    await item.getByLabel('Qty').fill('5');
    await item.getByRole('button', { name: 'Done' }).click();
    await wait(500);
    await shot('credit-note-form');
    const form = dialog();
    const text = await form.innerText();
    if (!text.includes('2,475')) throw new Error('the credit note form does not show a total of 2,475: ' + text.replace(/\s+/g, ' ').slice(0, 500));
    await clean('credit note form');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await saved(page.getByLabel('Original document'));
  }, true);

  await step('after the credit note no cash has left: cash 4,000, customer 3,425, stock 85', async () => {
    const d = await dashboard();
    expectFigures('dashboard', [['cash', d.cash, 4000], ['customers', d.customers, 3425], ['stock value', d.stock, 25500]]);
  });

  await step('cash sale of 10 (INV-0002)', async () => {
    await quickAction('Create Invoice');
    await pickParty(/Cash Sale/);
    await addSaleItem('10');
    await button('Save').click();
    await saved(page.getByText('Customer or Cash', { exact: true }).first());
  }, true);

  await step('edit INV-0002 from 10 units to 8', async () => {
    await openVoucher('INV-0002');
    await page.getByRole('dialog', { name: 'Voucher details' }).getByRole('button', { name: 'Edit', exact: true }).click();
    await wait(2000);
    await page.getByRole('button', { name: /^Prayer Mat/ }).filter({ visible: true }).last().click();
    await wait(500);
    await page.getByText('Quantity', { exact: false }).filter({ visible: true }).last().locator('xpath=..').locator('input').first().fill('8');
    await button('Update Item').click();
    await button('Save').click();
    await saved(page.getByText('Customer or Cash', { exact: true }).first());
    await goTab('Transactions');
    const text = await mainText();
    if (/INV-0003/.test(text)) throw new Error('the edit made a new invoice number');
    const n = await page.getByRole('button', { name: /#INV-0002(?!\d)/ }).filter({ visible: true }).count();
    if (n !== 1) throw new Error(`INV-0002 is listed ${n} times after the edit`);
    const d = await dashboard();
    expectFigures('dashboard after the edit', [['cash', d.cash, 8000], ['stock value', d.stock, 23100]]);
  }, true);

  await step('refund the 4,000 payment', async () => {
    await openVoucher('INV-0001');
    await page.getByRole('dialog', { name: 'Voucher details' }).getByRole('button', { name: 'Record Payment' }).click();
    const form = page.getByRole('dialog', { name: 'Receive Payment' });
    await form.getByRole('button', { name: 'Refund / Reverse Payment' }).first().click();
    await form.getByRole('button', { name: 'Confirm Refund' }).click();
    await form.getByText(/Refunded .*4,000/).waitFor();
    await clean('after refund');
    await shot('refund');
    await form.getByRole('button', { name: 'Close', exact: true }).first().click();
    await wait(800);
    const d = await dashboard();
    expectFigures('dashboard after the refund', [['cash', d.cash, 4000], ['customers', d.customers, 7425]]);
  }, true);

  await step('expense of 1,000', async () => {
    await quickAction('Create Expense');
    await button('+ New Expense').click();
    const name = page.getByLabel('Expense account name (e.g. Office Rent)');
    await name.fill('Office Rent');
    await button('Add').click();
    await name.waitFor({ state: 'detached', timeout: 30000 });
    await wait(500);
    await page.getByLabel('Amount', { exact: true }).fill('1000');
    await clean('expense form');
    await dialog().getByRole('button', { name: 'Save', exact: true }).click();
    await saved(page.getByTestId('expense-total'));
  }, true);

  await step('dashboard figures match the hand calculation', async () => {
    const d = await dashboard();
    await shot('dashboard');
    expectFigures('dashboard', [
      ['cash in hand', d.cash, 3000],
      ['bank', d.bank, 0],
      ['customers', d.customers, 7425],
      ['suppliers', d.suppliers, 30000],
      ['total sales', d.sales, 11425],
      ['net profit', d.profit, 2850],
      ['inventory value', d.stock, 23100],
    ]);
    const unpaid = await page.getByTestId('due-unpaid').innerText();
    expectFigures('unpaid invoices', [['amount', num(unpaid), 7425], ['count', num(unpaid.split('\n')[1] || ''), 1]]);
    await clean('dashboard');
  });

  await step('business summary figures match', async () => {
    await goTab('Dashboard');
    if (!(await page.getByText('Total Purchases', { exact: true }).count())) await button('Business Summary').click();
    await wait(800);
    const row = async (label) => num((await page.getByText(label, { exact: true }).filter({ visible: true }).last().locator('xpath=..').innerText()).replace(label, ''));
    await shot('business-summary');
    expectFigures('business summary', [
      ['total sales', await row('Total Sales'), 11425],
      ['total purchases', await row('Total Purchases'), 30000],
      ['gross profit', await row('Gross Profit'), 3850],
      ['net profit', await row('Net Profit'), 2850],
    ]);
    await clean('business summary');
  });

  /** The list of reports, whatever was open before (its own button is checked separately). */
  const reportList = async () => {
    if (!(await page.getByRole('searchbox', { name: 'Search reports' }).count())) {
      await button('Back').click();
      await wait(600);
    }
  };
  const openReport = async (title) => {
    await goTab('Reports');
    await reportList();
    await page.getByRole('button', { name: title }).filter({ visible: true }).first().click();
    await page.getByTestId('report-heading').waitFor();
    await wait(800);
  };

  await step('Trial Balance balances', async () => {
    await openReport(/^Trial Balance/);
    await shot('trial-balance');
    const card = async (label) => num((await page.getByText(label, { exact: true }).filter({ visible: true }).first().locator('xpath=..').innerText()).replace(label, ''));
    const dr = await card('Total Debit');
    const cr = await card('Total Credit');
    if (!(dr > 0) || dr !== cr) throw new Error(`total debit ${dr}, total credit ${cr}`);
    expectFigures('trial balance', [['difference', await card('Difference'), 0]]);
    await page.getByText('Balanced: Total Debit = Total Credit').waitFor();
    await clean('trial balance');
  });

  await step('Balance Sheet: assets 33,525 = liabilities 30,675 + equity 2,850', async () => {
    await openReport(/^Balance Sheet/);
    await shot('balance-sheet');
    const cards = page.locator('main div.grid-cols-3').filter({ hasText: 'Equity' }).first().locator('> div');
    const [assets, liabilities, equity] = (await cards.allInnerTexts()).map((t) => num(t.split('\n')[1]));
    expectFigures('balance sheet', [['assets', assets, 33525], ['liabilities', liabilities, 30675], ['equity', equity, 2850]]);
    await page.getByText('Balanced: Assets = Liabilities + Equity').waitFor();
    await clean('balance sheet');
  });

  await step('Data check finds nothing wrong in correct entries', async () => {
    await page.goto(new URL('/reports/data-check', APP).href, { waitUntil: 'domcontentloaded' });
    const box = page.getByTestId('data-check');
    await box.waitFor({ timeout: 60000 });
    await page.waitForTimeout(6000);
    const text = await box.innerText();
    if (!text.includes('Nothing to check was found')) throw new Error('it listed: ' + text.slice(0, 600));
  });

  await step('the Reports button returns from an open report to the report list', async () => {
    await openReport(/^Trial Balance/);
    await goTab('Reports');
    if (!(await page.getByRole('searchbox', { name: 'Search reports' }).count())) {
      throw new Error('the Trial Balance is still open after pressing Reports: ' + new URL(page.url()).pathname);
    }
  });

  await step('every report opens cleanly', async () => {
    await goTab('Reports');
    await reportList();
    const menu = page.getByRole('searchbox', { name: 'Search reports' }).locator('xpath=following-sibling::div[1]').locator('button');
    const n = await menu.count();
    if (n !== 22) throw new Error(`${n} reports in the menu, expected 22`);
    const problems = [];
    for (let i = 0; i < n; i++) {
      const title = (await menu.nth(i).innerText()).split('\n')[0];
      const errors = pageErrors.length;
      await menu.nth(i).click();
      await wait(700);
      if (!(await page.getByTestId('report-heading').count())) problems.push(`${title}: did not open`);
      problems.push(...(await screenProblems(title)));
      if (pageErrors.length > errors) problems.push(`${title}: ${pageErrors[errors]}`);
      await shot('report-' + title);
      await button('Back').click();
      await wait(500);
    }
    console.log(`     [${width}] reports opened: ${n}`);
    if (problems.length) throw new Error(problems.join(' ; '));
  });

  await step('every section opens cleanly', async () => {
    const problems = [];
    let opened = 0;
    const visit = async (name, go) => {
      const errors = pageErrors.length;
      try {
        await go();
        await wait(900);
        opened++;
        problems.push(...(await screenProblems(name)));
      } catch (e) {
        problems.push(`${name}: could not be opened (${e.message.split('\n')[0].slice(0, 150)}; ${await shot('open-' + name)})`);
      }
      if (pageErrors.length > errors) problems.push(`${name}: ${pageErrors[errors]}`);
    };
    for (const tab of ['Dashboard', 'Accounts', 'Transactions', 'Inventory', 'Reports', 'More']) await visit(tab, () => goTab(tab));
    for (const name of ['Orders', 'Recurring', 'Templates']) {
      await visit('Transactions > ' + name, async () => {
        await goTab('Transactions');
        await page.getByRole('tab', { name: new RegExp('^' + name) }).click();
      });
    }
    for (const name of ['Units Of Measure', 'Service', 'Warehouse', 'More']) {
      await visit('Inventory > ' + name, async () => {
        await goTab('Inventory');
        await page.getByRole('tab', { name: new RegExp('^' + name) }).click();
      });
    }
    for (const name of ['Barcode Labels', 'Stock Ops & Audit', 'Alerts', 'Valuation (FIFO/Avg)', 'Product Ledger']) {
      await visit('Inventory > More > ' + name, () => page.locator('main').getByRole('button', { name: new RegExp('^' + name.replace(/[()/]/g, '\\$&')) }).first().click());
    }
    const more = async (...path) => {
      await goTab('Dashboard');
      await goTab('More');
      for (const label of path) {
        await page.locator('main').getByText(label, { exact: true }).filter({ visible: true }).first().click();
        await wait(500);
      }
    };
    for (const s of ['Instalments (Qist)', 'Staff Payroll', 'Piece Work', 'Taxes', 'Change Language · زبان · 语言 · भाषा', 'Settings', 'Desktop Version', 'Buy Subscription', 'FAQ, Help & Privacy']) {
      await visit('More > ' + s, () => more(s));
    }
    for (const s of ['Business Settings', 'Miscellaneous (Messages)', 'Spending Limits (Budget)', 'Invoice Numbering', 'Multi-Business, Team & Security', 'Backup & Data', 'App Lock (PIN)', 'Sign-in Methods', 'Audit History']) {
      await visit('More > Settings > ' + s, () => more('Settings', s));
    }
    await visit('customer statement', async () => {
      await goTab('Accounts');
      await page.locator('main').getByText('Ali Traders', { exact: true }).filter({ visible: true }).first().click();
    });
    await visit('supplier statement', async () => {
      await page.goto(new URL('/accounts', APP).href, { waitUntil: 'domcontentloaded' });
      await button('Accounts').waitFor({ timeout: 60000 });
      await wait(3000);
      await page.locator('main').getByText('Karachi Cloth', { exact: true }).filter({ visible: true }).first().click();
    });
    console.log(`     [${width}] sections opened: ${opened}`);
    if (problems.length) throw new Error([...new Set(problems)].join(' ; '));
  });

  // Back button: each form closes, and the page behind it stays.
  const reloadTo = async (path) => {
    await page.goto(new URL(path, APP).href, { waitUntil: 'domcontentloaded' });
    await button('Dashboard').waitFor({ timeout: 60000 });
    await wait(3000);
  };
  const backCloses = async (name, path, open, form) => {
    await step(`back button closes the ${name} form and stays on ${path}`, async () => {
      await reloadTo('/reports'); // a different page sits behind in history
      await goTab(path === '/inventory' ? 'Inventory' : path === '/accounts' ? 'Accounts' : path === '/transactions' ? 'Transactions' : 'Dashboard');
      const before = new URL(page.url()).pathname;
      if (before !== path) throw new Error(`expected to be on ${path}, am on ${before}`);
      await open();
      await form().waitFor();
      await page.goBack();
      await wait(1500);
      const after = new URL(page.url()).pathname;
      const stillOpen = await form().isVisible().catch(() => false);
      if (stillOpen || after !== path) throw new Error(`after back: form ${stillOpen ? 'still open' : 'closed'}, address ${after}`);
      await clean(name + ' after back');
    });
  };
  const fab = (label) => async () => {
    await page.getByRole('button', { name: 'Open quick actions menu' }).click();
    await page.getByRole('menuitem', { name: label }).click();
  };
  await backCloses('sales invoice', '/dashboard', fab('Create Invoice'), () => page.getByText('Customer or Cash', { exact: true }).first());
  await backCloses('expense', '/dashboard', fab('Create Expense'), () => page.getByRole('dialog', { name: 'Create Expense' }));
  await backCloses('purchase', '/dashboard', fab('Create Purchase'), () => page.getByLabel('Supplier or Cash'));
  await backCloses('add product', '/inventory', () => button('Add Product').click(), () => page.getByText('Product Name *', { exact: true }));
  await backCloses('add account', '/accounts', () => page.getByRole('button', { name: /^(Add|New|Add Account)/ }).filter({ visible: true }).first().click(), () => page.getByRole('dialog', { name: 'Add New Account' }));

  await step('no page errors in the whole run', async () => {
    if (pageErrors.length) throw new Error([...new Set(pageErrors)].join(' ; '));
  });
  const relevant = [...new Set(consoleErrors)].filter((t) => !/ERR_NAME_NOT_RESOLVED|Failed to load resource|net::ERR|WebChannel|identitytoolkit|reCAPTCHA|App Check/i.test(t));
  if (relevant.length) console.log(`     [${width}] console errors (information):\n       ` + relevant.slice(0, 10).join('\n       '));

  console.log(`     [${width}] ${passed} passed, ${failed} failed${stopped ? ' (stopped early)' : ''}\n`);
  totalFailed += failed;
  await context.close();
}

for (const width of WIDTHS) await run(width);
await browser.close();
console.log(totalFailed ? `FAILED (${totalFailed})` : 'all steps passed');
process.exit(totalFailed ? 1 : 0);
