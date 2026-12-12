/**
 * One small business posted with the app's own posting code (in-memory stand-in for Firestore: no network, no
 * rules), then every report compared with figures worked out by hand. Run: npx tsx tests/reportScenario.test.ts
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const stub = (source: string) => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
const FIRESTORE = `
const store = (globalThis.__store ||= new Map());
let clock = 1700000000;
export const doc = (_db, ...p) => ({ path: p.join('/'), id: p[p.length - 1] });
export const collection = (_db, ...p) => ({ col: p.join('/'), filters: [] });
export const where = (field, op, value) => ({ field, value });
export const query = (c, ...filters) => ({ col: c.col, filters });
const snap = (path) => ({ id: path.split('/').pop(), ref: { path, id: path.split('/').pop() }, exists: () => store.has(path), data: () => store.has(path) ? structuredClone(store.get(path)) : undefined });
export const getDoc = async (r) => snap(r.path);
export const getDocs = async (q) => {
  const docs = [...store.keys()].filter((k) => k.startsWith(q.col + '/') && k.slice(q.col.length + 1).indexOf('/') < 0)
    .filter((k) => q.filters.every((f) => store.get(k)[f.field] === f.value)).map(snap);
  return { docs, empty: docs.length === 0, size: docs.length, forEach: (fn) => docs.forEach(fn) };
};
export const getDocsFromCache = getDocs, getDocsFromServer = getDocs, getDocFromServer = getDoc, getDocFromCache = getDoc;
export const serverTimestamp = () => ({ seconds: ++clock });
const apply = {
  set: (r, d) => store.set(r.path, structuredClone(d)),
  update: (r, d) => store.set(r.path, { ...store.get(r.path), ...structuredClone(d) }),
  delete: (r) => store.delete(r.path),
};
export const setDoc = async (r, d) => apply.set(r, d);
export const updateDoc = async (r, d) => apply.update(r, d);
export const deleteDoc = async (r) => apply.delete(r);
export const writeBatch = () => {
  const writes = [];
  return {
    set: (r, d) => writes.push(() => apply.set(r, d)),
    update: (r, d) => writes.push(() => apply.update(r, d)),
    delete: (r) => writes.push(() => apply.delete(r)),
    commit: async () => writes.forEach((w) => w()),
  };
};
export const runTransaction = async (_db, fn) => {
  const writes = [];
  const written = new Set();
  const add = (r, w) => { if (written.has(r.path)) throw new Error('written twice: ' + r.path); written.add(r.path); writes.push(w); };
  const result = await fn({
    get: async (r) => { if (writes.length) throw new Error('read after write: ' + r.path); return snap(r.path); },
    set: (r, d) => add(r, () => apply.set(r, d)),
    update: (r, d) => add(r, () => apply.update(r, d)),
    delete: (r) => add(r, () => apply.delete(r)),
  });
  writes.forEach((w) => w());
  return result;
};
const no = () => { throw new Error('not in the stand-in'); };
export { no as addDoc, no as orderBy, no as limit, no as onSnapshot, no as deleteField, no as increment, no as arrayUnion, no as arrayRemove, no as documentId, no as startAfter, no as getCountFromServer, no as Timestamp, no as or, no as and };
`;
const FIREBASE = `
export const auth = { currentUser: { uid: 'u1' } };
export const db = {}; export const functions = {}; export const storage = {}; export const app = {};
export const OperationType = { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' };
export const handleFirestoreError = (e) => { throw e; };
`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'firebase/firestore') return stub(FIRESTORE);
    if (/(^|\/)lib\/firebase(\.ts)?$/.test(specifier)) return stub(FIREBASE);
    return next(specifier, context);
  },
});

const store: Map<string, any> = ((globalThis as any).__store ||= new Map());
const service = await import('../src/services/firestoreService.ts');
const engine = await import('../src/lib/accountingEngine.ts');
const { buildBalanceSheet } = await import('../src/lib/balanceSheet.ts');
const { buildRegister } = await import('../src/lib/registers.ts');
const { buildSalesTaxRegister } = await import('../src/lib/salesTax.ts');
const { computeInvoiceTotals, computeReturnTotals } = await import('../src/lib/invoiceTotals.ts');
const { SYSTEM_ACCOUNT_DEFINITIONS } = await import('../src/lib/chartOfAccounts.ts');
const { productsAsOf } = await import('../src/lib/stockAsOf.ts');
const { dueClients } = await import('../src/lib/dueClients.ts');
const { buildPortalSnapshot, portalIsConsistent } = await import('../src/lib/portal.ts');
const { computeProgress, planReceipts } = await import('../src/lib/installments.ts');
const { round2 } = await import('../src/types/accounting.ts');

const B = 'businesses/u1';
const accounts: any[] = SYSTEM_ACCOUNT_DEFINITIONS.map((d) => ({
  id: d.id, userId: 'u1', businessId: 'u1', name: d.name, category: d.category, systemCode: d.code, accountCode: d.accountCode,
  openingBalance: d.code === 'CASH_MAIN' ? 10000 : d.code === 'BANK_MAIN' ? 50000 : 0, openingType: d.openingType, isSystem: true, isActive: true,
}));
const party = (id: string, category: string, openingBalance = 0, openingType = 'Dr') =>
  ({ id, userId: 'u1', businessId: 'u1', name: id, category, openingBalance, openingType, isActive: true });
accounts.push(party('cust', 'Customers', 500), party('supp', 'Suppliers', 1000, 'Cr'), party('rent', 'Expense Accounts'));
const acc = (code: string) => accounts.find((a) => a.systemCode === code || a.id === code);
const [cash, bank, cust, supp] = [acc('CASH_MAIN'), acc('BANK_MAIN'), acc('cust'), acc('supp')];
accounts.forEach((a) => store.set(`${B}/accounts/${a.id}`, a));
store.set(B, { businessId: 'u1', userId: 'u1', businessName: 'Test', sequences: {} });

const all = (col: string): any[] => [...store.entries()].filter(([k]) => k.startsWith(`${B}/${col}/`)).map(([, v]) => v);
const get = (col: string, id: string) => store.get(`${B}/${col}/${id}`);
const business = () => store.get(B);
const products = () => all('products');

const failures: string[] = [];
let n = 0;
/** Money is compared to the paisa; `slack` only where a 4-decimal average cost is multiplied out. */
const check = (name: string, actual: unknown, expected: unknown, slack = 0) => {
  n++;
  const same = (a: any, e: any): boolean =>
    typeof e === 'number' ? Math.abs(a - e) <= slack + 0.001 : Array.isArray(e) ? Array.isArray(a) && a.length === e.length && e.every((x, i) => same(a[i], x)) : a === e;
  if (!same(actual, expected)) failures.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

// --------------------------------------------------------------------------------------------- posting
const P = await service.saveProduct('u1', { name: 'P', unit: 'Pcs', purchaseRate: 100, saleRate: 200, openingStock: 10, currentStock: 10, minStock: 0 });
const Q = await service.saveProduct('u1', { name: 'Q', unit: 'Pcs', purchaseRate: 0, saleRate: 100, openingStock: 0, currentStock: 0, minStock: 0 });

const line = (p: any, quantity: number, rate: number, extra: Record<string, unknown> = {}) => ({
  productId: p.id, name: p.name, unit: 'Pcs', quantity, rate, discountPercent: 0, discountAmount: 0,
  taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: round2(quantity * rate), ...extra,
});
const gst = { taxName: 'GST', taxRate: 18 };
let seq = 0;
const post = (params: Record<string, unknown>) =>
  service.postVoucher('u1', {
    otherCharges: 0, discountAmount: 0, taxAmount: 0, paidAmount: 0, accounts, products: products(), business: business(),
    idempotencyKey: `k${++seq}`, ...params,
  } as any);

/** What the Purchase form (VoucherForms) works out for its lines. */
const bill = (voucherNumber: string, date: string, items: any[], extra: Record<string, any> = {}) => {
  const computed = items.map((i) => {
    const gross = round2(i.quantity * i.rate);
    const discountAmount = round2((gross * i.discountPercent) / 100);
    const taxAmount = round2(((gross - discountAmount) * i.taxRate) / 100);
    return { ...i, discountAmount, taxAmount, lineTotal: round2(gross - discountAmount + taxAmount) };
  });
  const subtotal = round2(computed.reduce((s, i) => s + i.quantity * i.rate, 0));
  const itemDisc = round2(computed.reduce((s, i) => s + i.discountAmount, 0));
  const invDisc = extra.invoiceDiscount || 0;
  const taxAmount = round2(computed.reduce((s, i) => s + i.taxAmount, 0));
  const grandTotal = round2(subtotal - itemDisc - invDisc + taxAmount);
  const partyAccount = extra.party === undefined ? supp : extra.party;
  return post({
    voucherType: 'purchase', voucherNumber, date, dueDate: date, partyAccount, primaryAccount: acc('INVENTORY_MAIN'), paymentAccount: cash,
    items: computed, subtotal, itemDiscountTotal: itemDisc, invoiceDiscountAmount: invDisc, discountAmount: round2(itemDisc + invDisc),
    taxAmount, taxScope: 'item', taxMode: 'exclusive', grandTotal, paidAmount: partyAccount ? 0 : grandTotal,
  });
};

/** What the Add Invoice screen works out. */
const sale = (voucherNumber: string, date: string, items: any[], opts: Record<string, any> = {}, extra: Record<string, unknown> = {}) => {
  const c = computeInvoiceTotals({
    items, applyDiscount: Boolean(opts.discountPercent), discountType: 'percent', discountPercentInput: String(opts.discountPercent || 0),
    discountFixedInput: '0', taxEnabled: Boolean(opts.tax), taxScope: opts.scope || 'item', taxMode: opts.mode || 'exclusive',
    customTaxRateInput: String(opts.rate || 0), selectedTaxIds: [], activeTaxes: [], otherChargesList: [],
    partySelectionMode: opts.party ? 'customer' : 'cash', partyAccountId: opts.party?.id || '', paidAmountInput: String(opts.paid || 0),
  });
  return post({
    voucherType: 'sales', voucherNumber, date, dueDate: date, partyAccount: opts.party || null, primaryAccount: acc('SALES_MAIN'), paymentAccount: cash,
    items: c.computedItems, subtotal: c.grossSubtotal, itemDiscountTotal: c.itemDiscountTotal, invoiceDiscountAmount: c.invoiceDiscountAmount,
    discountAmount: c.totalDiscount, taxAmount: c.taxAmount, taxEnabled: Boolean(opts.tax), taxScope: opts.scope || 'item',
    taxMode: opts.mode || 'exclusive', taxRatePercent: c.effectiveTaxRate, taxableAmount: c.taxableAmount, taxBreakdown: c.taxBreakdown,
    grandTotal: c.grandTotal, paidAmount: c.paidAmount, ...extra,
  });
};

/** What the return form works out for goods coming back against an invoice or bill. */
const giveBack = (voucherNumber: string, date: string, original: any, items: any[], returnStock = true) => {
  const sales = original.voucherType === 'sales';
  const r = computeReturnTotals(original, items, 0, 0);
  return post({
    voucherType: sales ? 'sales_return' : 'purchase_return', voucherNumber, date, partyAccount: sales ? cust : supp,
    primaryAccount: acc(sales ? 'SALES_MAIN' : 'INVENTORY_MAIN'), paymentAccount: cash, linkedVoucher: original, items: r.computedItems,
    subtotal: r.subtotal, itemDiscountTotal: r.itemDiscount, invoiceDiscountAmount: r.invoiceDiscount, discountAmount: r.discountAmount,
    taxAmount: r.taxAmount, taxScope: r.taxScope, taxMode: r.taxMode, taxRatePercent: r.taxRatePercent, taxableAmount: r.taxableAmount,
    taxBreakdown: r.taxBreakdown, grandTotal: r.grandTotal, returnStock,
  });
};
const money = (voucherType: 'receipt' | 'payment', voucherNumber: string, date: string, amount: number, linked: any) =>
  post({
    voucherType, voucherNumber, date, partyAccount: voucherType === 'receipt' ? cust : supp, paymentAccount: bank,
    linkedVoucher: get('vouchers', linked.id), subtotal: 0, grandTotal: amount, paidAmount: amount,
  });
const pay = (invoice: any, amount: number, date: string) =>
  service.recordInvoicePayment('u1', { invoice, amount, date, paymentMethod: 'Bank Transfer', paymentAccount: bank, accounts, business: business() });

// Period 1: January to March.
const pur1 = await bill('PUR-1', '2026-01-05', [line(P, 20, 110, { discountPercent: 10, ...gst })]);
await bill('PUR-2', '2026-01-10', [line(Q, 10, 50)], { party: null });
const inv1 = await sale('INV-1', '2026-01-15', [line(P, 5, 200, gst)], { tax: true, party: cust });
await sale('INV-2', '2026-01-20', [line(Q, 4, 118, gst)], { tax: true, mode: 'inclusive' });
const inv3 = await sale('INV-3', '2026-02-01', [line(P, 10, 200)], { tax: true, scope: 'invoice', rate: 18, discountPercent: 10, party: cust, paid: 1000 });
await pay(inv1, 500, '2026-02-10');
await giveBack('SR-1', '2026-02-12', get('vouchers', inv3.id), [line(P, 2, 200)]);
await money('payment', 'PAY-1', '2026-02-15', 1000, pur1);
await giveBack('PR-1', '2026-02-20', get('vouchers', pur1.id), [line(P, 2, 110, { discountPercent: 10, discountAmount: 22, ...gst })]);
await service.recordExpense('u1', { expenseAccount: acc('rent'), paymentAccount: cash, category: 'Rent', date: '2026-02-25', amount: 800 });
await service.recordStockMovement('u1', {
  product: get('products', P.id), movementType: 'damaged', quantity: 1, rate: 0, date: '2026-03-01', accounts, postToLedger: true,
});
const inv4 = await sale('INV-4', '2026-03-05', [line(P, 3, 200)]);
await service.cancelVoucherWithReversal('u1', inv4, 'wrong entry');
const inv5 = await sale('INV-5', '2026-03-10', [line(Q, 2, 100)], { party: cust });
await sale('INV-5', '2026-03-10', [line(Q, 3, 100)], { party: cust }, { replaces: get('vouchers', inv5.id), idempotencyKey: 'edit' });
const inv6 = await sale('INV-6', '2026-03-15', [line(P, 1, 200, gst)], { tax: true });
await post({ voucherType: 'contra', voucherNumber: 'CNT-1', date: '2026-03-20', primaryAccount: bank, paymentAccount: cash, subtotal: 0, grandTotal: 1000, paidAmount: 1000 });

const books = () => ({ accounts, journalEntries: all('journalEntries'), vouchers: all('vouchers'), products: products(), taxRates: [], stockMovements: all('stockMovements') });
const net = (id: string, to = '9999') =>
  round2(all('journalEntries').filter((e) => e.accountId === id && e.date <= to).reduce((s, e) => s + e.debit - e.credit, 0));
const balanceOf = (a: any, to?: string) => round2((a.openingType === 'Dr' ? 1 : -1) * a.openingBalance + net(a.id, to));

// --------------------------------------------------------------------------------------------- period 1
const P1 = { dateFrom: '2026-01-01', dateTo: '2026-03-31' };
function period1(label: string) {
  const fin = engine.generateFinancialReports({ ...books(), ...P1 });
  check(`${label} P&L net sales`, fin.netSales, 3340);
  check(`${label} trading net purchases`, fin.netPurchases, 2282);
  check(`${label} opening stock`, fin.openingStockValue, 1000);
  check(`${label} closing stock (weighted)`, fin.closingStockValue, 1441.91, 0.01);
  check(`${label} gross profit`, fin.grossProfit, 1606.13, 0.01);
  check(`${label} operating expenses`, fin.operatingExpenses, 906.22);
  check(`${label} net profit`, fin.netProfit, 699.91, 0.01);
  check(`${label} trial balance balances`, fin.trialTotalDebit, fin.trialTotalCredit);
  check(`${label} FIFO closing stock`, engine.generateFinancialReports({ ...books(), ...P1, valuationMethod: 'fifo' }).closingStockValue, 1437);

  const tax = fin.taxSummary;
  const sum = (k: 'outputTax' | 'inputTax' | 'salesTaxable' | 'purchaseTaxable') => round2(tax.reduce((s, t) => s + t[k], 0));
  check(`${label} tax summary`, [sum('salesTaxable'), sum('outputTax'), sum('purchaseTaxable'), sum('inputTax')], [3340, 547.2, 2282, 320.76]);
  const reg = buildSalesTaxRegister({ vouchers: all('vouchers'), accounts, from: P1.dateFrom, to: P1.dateTo });
  check(`${label} sales tax register`, [reg.outputTaxable, reg.outputTax, reg.inputTaxable, reg.inputTax], [3340, 547.2, 2282, 320.76]);
  check(`${label} tax ledger`, -net(acc('TAX_PAYABLE').id, P1.dateTo), 226.44);

  const sales = buildRegister({ side: 'sales', ...books(), ...P1 }).totals;
  check(`${label} sales register`, [sales.value, sales.revenue, sales.cost, sales.profit, sales.outstanding], [3887.2, 3340, 1842.89, 1497.11, 1679.2], 0.01);
  const purchases = buildRegister({ side: 'purchase', ...books(), ...P1 }).totals;
  check(`${label} purchase register`, [purchases.value, purchases.revenue, purchases.outstanding], [2602.76, 2282, 1102.76]);

  const a = engine.generateProductAndCustomerAnalytics({ ...books(), ...P1 });
  const prod = (name: string) => a.productStats.find((r) => r.name === name)!;
  check(`${label} product P`, [prod('P').qtySold, prod('P').salesRevenue, prod('P').estimatedCost], [14, 2640, 1492.89], 0.01);
  check(`${label} product Q`, [prod('Q').qtySold, prod('Q').salesRevenue, prod('Q').estimatedCost], [7, 700, 350]);
  const top = a.topCustomers.find((r) => r.accountId === 'cust')!;
  check(`${label} top customer`, [top.totalVolume, top.outstanding], [3179.2, 1679.2]);

  const expenses = engine.generateLedgerExpenseAnalytics({ accounts, journalEntries: all('journalEntries'), ...P1 });
  check(`${label} expense analytics`, expenses.totalAmount, 906.22);
  check(`${label} expense by department`, engine.generateExpenseAnalytics({ expenses: all('expenses'), ...P1 }).totalAmount, 800);

  const flow = engine.generateCashFlowStatement({ accounts, journalEntries: all('journalEntries'), ...P1 });
  check(`${label} cash flow`, [flow.openingCashAndBank, flow.netOperatingCash, flow.investingCashFlow, flow.financingCashFlow, flow.closingCashAndBank], [60000, -92, 0, 0, 59908]);
  check(`${label} cash book closing`, balanceOf(cash, P1.dateTo), 9408);
  check(`${label} bank book closing`, balanceOf(bank, P1.dateTo), 50500);
  const ledger = engine.buildAccountLedger(cash, all('journalEntries'), P1.dateFrom, P1.dateTo);
  check(`${label} cash account ledger`, [ledger.openingSigned, ledger.closingSigned], [10000, 9408]);
  check(`${label} day-end cash closing`, engine.computeCashClosing({ account: cash, journalEntries: all('journalEntries'), date: P1.dateTo }).expectedClosing, 9408);

  for (const [side, rows] of [['receivable', [680, 699.2, 300]], ['payable', [1102.76]]] as const) {
    const aging = engine.generateAgingReport({ vouchers: all('vouchers'), side, asOfDate: P1.dateTo, atDate: true });
    check(`${label} ${side} aging total`, aging.totals.totalOutstanding, round2(rows.reduce((s, x) => s + x, 0)));
    if (side === 'receivable') check(`${label} AR buckets`, [aging.totals.bucket0to30, aging.totals.bucket31to60, aging.totals.bucket61to90], [300, 699.2, 680]);
  }
}

function balanceSheet(label: string, asOf: string | undefined, assets: number, equityProfit: number, method: 'weighted_avg' | 'fifo' = 'weighted_avg') {
  const bs = buildBalanceSheet({ ...books(), asOf, valuationMethod: method });
  check(`${label} balance sheet difference`, bs.difference, 0);
  check(`${label} total assets`, bs.totalAssets, assets, 0.02);
  check(`${label} profit line`, bs.equity.flatMap((g) => g.lines).find((l) => /Net (Profit|Loss)/.test(l.name))?.amount ?? 0, equityProfit, 0.02);
}

period1('Q1');
balanceSheet('Q1', '2026-03-31', 63529.11, 699.91);
check('Q1 customer ledger', balanceOf(cust), 2179.2);
check('Q1 supplier ledger', -balanceOf(supp), 2102.76);
check('Q1 stock quantities', [get('products', P.id).currentStock, get('products', Q.id).currentStock], [13, 3]);

// --------------------------------------------------------------------------------------------- year close
const closed = await service.closeFinancialYear('u1', {
  closingDate: '2026-03-31', equityAccount: acc('OWNER_CAPITAL'), accounts, journalEntries: all('journalEntries'), business: business(),
});
check('year close moves the ledger profit', closed.netProfit, 788.89);
period1('Q1 after close');
// The 88.98 is the discount on goods still unsold: the ledger (and so the close) counted it, the stock value does not.
balanceSheet('Q1 after close', '2026-03-31', 63529.11, -88.98);

// --------------------------------------------------------------------------------------------- period 2
const pur3 = await bill('PUR-3', '2026-04-05', [line(P, 10, 120, gst)], { invoiceDiscount: 100 });
const inv7 = await sale('INV-7', '2026-04-10', [line(P, 4, 200, gst)], { tax: true, party: cust });
await pay(inv7, 400, '2026-04-20');
// Money back on the cash sale INV-6 (dated today by the app).
const cashPayment = all('payments').find((p) => p.voucherId === inv6.id);
await service.refundPaymentRecord('u1', { payment: cashPayment, invoice: get('vouchers', inv6.id), accounts, business: business() });
check('a refunded cash sale leaves nothing to collect', [get('vouchers', inv6.id).remainingAmount, get('vouchers', inv6.id).status], [0, 'paid']);

const P2 = { dateFrom: '2026-04-01' };
{
  const fin = engine.generateFinancialReports({ ...books(), ...P2 });
  check('Q2 net sales', fin.netSales, 600);
  check('Q2 net purchases', fin.netPurchases, 1100);
  check('Q2 opening stock', fin.openingStockValue, 1441.91, 0.01);
  check('Q2 closing stock', fin.closingStockValue, 2125.93, 0.02);
  check('Q2 net profit', fin.netProfit, 184.02, 0.03);
  check('Q2 trial balance balances', fin.trialTotalDebit, fin.trialTotalCredit);
  const sum = (k: 'outputTax' | 'inputTax' | 'salesTaxable' | 'purchaseTaxable') => round2(fin.taxSummary.reduce((s, t) => s + t[k], 0));
  check('Q2 tax summary', [sum('salesTaxable'), sum('outputTax'), sum('purchaseTaxable'), sum('inputTax')], [600, 108, 1100, 216]);
  const reg = buildSalesTaxRegister({ vouchers: all('vouchers'), accounts, from: P2.dateFrom });
  check('Q2 sales tax register', [reg.outputTaxable, reg.outputTax, reg.inputTaxable, reg.inputTax], [600, 108, 1100, 216]);
  const sales = buildRegister({ side: 'sales', ...books(), ...P2 }).totals;
  check('Q2 sales register', [sales.value, sales.revenue, sales.cost, sales.profit, sales.paid, sales.outstanding], [708, 600, 448.85, 151.15, 164, 544], 0.01);
  const a = engine.generateProductAndCustomerAnalytics({ ...books(), ...P2 });
  const p = a.productStats.find((r) => r.name === 'P')!;
  check('Q2 product P', [p.qtySold, p.salesRevenue, p.estimatedCost], [4, 600, 448.85], 0.01);
  const flow = engine.generateCashFlowStatement({ accounts, journalEntries: all('journalEntries'), ...P2 });
  check('Q2 cash flow', [flow.openingCashAndBank, flow.netCashChange, flow.closingCashAndBank], [59908, 164, 60072]);
}
balanceSheet('today', undefined, 64921.13, 95.04);
check('customer ledger today', balanceOf(cust), 2723.2);
check('supplier ledger today', -balanceOf(supp), 3418.76);
const ar = engine.generateAgingReport({ vouchers: all('vouchers'), side: 'receivable', asOfDate: '2026-12-31' });
check('AR aging today', ar.totals.totalOutstanding, 2223.2);
check('AP aging today', engine.generateAgingReport({ vouchers: all('vouchers'), side: 'payable', asOfDate: '2026-12-31' }).totals.totalOutstanding, 2418.76);
check('dashboard unpaid = AR aging', round2(dueClients(all('vouchers'), 'unpaid', '2026-12-31').reduce((s, c) => s + c.amount, 0)), 2223.2);
check('AR aging at 31 March still agrees after later entries', engine.generateAgingReport({ vouchers: all('vouchers'), side: 'receivable', asOfDate: '2026-03-31', atDate: true }).totals.totalOutstanding, 1679.2);
{
  // Inventory report screen and dashboard tile.
  const moves = all('stockMovements');
  const vouchers = all('vouchers');
  const now = engine.computeInventoryValuation(products(), moves, 'weighted_avg', vouchers);
  check('inventory report today', now.totalSelectedValue, 2125.93, 0.02);
  const march = productsAsOf(products(), moves, '2026-03-31');
  check('inventory report at 31 March', engine.computeInventoryValuation(march.products, march.movements, 'weighted_avg', vouchers).totalSelectedValue, 1441.91, 0.01);
}
const plan: any = { id: 'i1', partyAccountId: 'cust', title: 'Plan', totalAmount: 600, startDate: '2026-04-01', status: 'active', installments: [{ dueDate: '2026-05-01', amount: 300 }, { dueDate: '2026-06-01', amount: 300 }] };
const loose = await money('receipt', 'REC-9', '2026-04-25', 100, inv1);
// 400 paid with Record Payment on a sale entered after the plan started, and 100 on an older invoice.
check('installments count every receipt since the start', computeProgress(plan, planReceipts(plan, all('vouchers')).map((v) => v.grandTotal), '2026-07-01').paidTotal, 500);
const portal = buildPortalSnapshot({ account: cust, business: business(), journalEntries: all('journalEntries'), vouchers: all('vouchers'), plans: [plan], today: '2026-12-31' });
check('customer portal closing = ledger', [portal.closingBalance, portalIsConsistent(portal)], [balanceOf(cust), true]);
check('balance after the last receipt', [portal.closingBalance, get('vouchers', loose.id).grandTotal], [2623.2, 100]);
check('debits equal credits in the whole journal', round2(all('journalEntries').reduce((s, e) => s + e.debit - e.credit, 0)), 0);

// A return with "Return goods to stock" switched off moves no stock and reverses no cost.
const before = get('products', P.id).currentStock;
const noStock = await giveBack('SR-2', '2026-05-02', get('vouchers', inv7.id), [line(P, 1, 200, gst)], false);
check('return without stock leaves stock alone', get('products', P.id).currentStock, before);
{
  const rows = buildRegister({ side: 'sales', ...books(), dateFrom: '2026-05-02', dateTo: '2026-05-02' }).rows;
  check('return without stock has no cost in the register', rows.find((r) => r.voucher.id === noStock.id)?.cost, 0);
  const a = engine.generateProductAndCustomerAnalytics({ ...books(), dateFrom: '2026-05-02', dateTo: '2026-05-02' });
  check('return without stock has no cost in profitability', a.productStats[0]?.estimatedCost, 0);
}
void pur3;

// A return against an invoice already paid in full stays owed to the customer.
const inv8 = await sale('INV-8', '2026-05-10', [line(Q, 1, 100)], { party: cust, paid: 100 });
await giveBack('SR-3', '2026-05-11', get('vouchers', inv8.id), [line(Q, 1, 100)]);
{
  const t = buildRegister({ side: 'sales', ...books(), dateFrom: '2026-05-10', dateTo: '2026-05-11' }).totals;
  check('return of a paid invoice is owed back', [t.value, t.paid, t.outstanding], [0, 100, -100]);
}

// Money back on the cash purchase PUR-2 turns part of the purchase back.
{
  const before = engine.generateFinancialReports({ ...books(), ...P2 }).netPurchases;
  const pur2 = all('vouchers').find((v) => v.voucherNumber === 'PUR-2');
  await service.refundPaymentRecord('u1', { payment: all('payments').find((p) => p.voucherId === pur2.id), invoice: pur2, accounts, business: business() });
  const after = get('vouchers', pur2.id);
  check('a refunded cash purchase leaves nothing to pay', [after.remainingAmount, after.status], [0, 'paid']);
  const t = buildRegister({ side: 'purchase', ...books(), ...P2 }).totals;
  check('refunded cash purchase in the register', [t.value, t.paid, t.outstanding], [816, -500, 1316]);
  const tax = buildSalesTaxRegister({ vouchers: all('vouchers'), accounts, from: P2.dateFrom });
  check('refunded cash purchase in the tax register', tax.inputTaxable, 600);
  check('refunded cash purchase in net purchases', engine.generateFinancialReports({ ...books(), ...P2 }).netPurchases, round2(before - 500));
}

// An old return saved with the stock switch off, when stock moved anyway: editing it leaves the stock as it was.
{
  const inv = await sale('INV-9', '2026-05-12', [line(Q, 2, 100)], { party: cust });
  const ret = await giveBack('SR-9', '2026-05-13', get('vouchers', inv.id), [line(Q, 1, 100)]);
  store.set(`${B}/vouchers/${ret.id}`, { ...get('vouchers', ret.id), returnStock: false });
  const stock = get('products', Q.id).currentStock;
  const r = computeReturnTotals(get('vouchers', inv.id), [line(Q, 1, 100)], 0, 0);
  await post({
    voucherType: 'sales_return', voucherNumber: 'SR-9', date: '2026-05-13', partyAccount: cust, primaryAccount: acc('SALES_MAIN'), paymentAccount: cash,
    linkedVoucher: get('vouchers', inv.id), items: r.computedItems, subtotal: r.subtotal, discountAmount: r.discountAmount, taxAmount: r.taxAmount,
    grandTotal: r.grandTotal, returnStock: false, replaces: get('vouchers', ret.id), narration: 'spelling corrected',
  });
  check('editing an old return keeps the stock it had moved', get('products', Q.id).currentStock, stock);
}

// Records saved by older versions: no journal lines on the voucher, no tax scope, taxable amounts or stock switch.
{
  const items = [{ productId: P.id, name: 'P', quantity: 2, rate: 100, taxRate: 0, taxName: 'No Tax', taxAmount: 0, lineTotal: 200 }];
  const old = (id: string, voucherType: string, extra: Record<string, unknown>) =>
    ({ id, voucherType, voucherNumber: id, date: '2025-01-05', status: 'posted', items, subtotal: 200, grandTotal: 180, discountAmount: 20, taxAmount: 0, paidAmount: 0, remainingAmount: 180, partyAccountId: 'cust', ...extra }) as any;
  const vouchers = [old('OLD-1', 'sales', {}), old('OLD-2', 'sales_return', { linkedVoucherId: 'OLD-1', remainingAmount: 180 })];
  const rows = buildRegister({ side: 'sales', vouchers, products: products() }).rows;
  check('old records in the register', rows.map((r) => [r.value, r.paid, r.outstanding].join()), ['180,0,180', '-180,0,-180']);
  const fin = engine.generateFinancialReports({ accounts, journalEntries: [], vouchers: [vouchers[0]], products: products(), taxRates: [], stockMovements: [] });
  check('old record in the tax summary', fin.taxSummary[0].salesTaxable, 180);
  check('old record in the tax register', buildSalesTaxRegister({ vouchers, accounts }).outputTaxable, 0);
  const stats = engine.generateProductAndCustomerAnalytics({ vouchers: [vouchers[0]], products: products() });
  check('old record in profitability', [stats.productStats[0].salesRevenue, Number.isFinite(stats.productStats[0].estimatedCost)], [180, true]);
}

if (failures.length) {
  console.log(failures.join('\n'));
  console.log(`FAILED: ${failures.length} of ${n} checks`);
  process.exit(1);
}
console.log(`All ${n} report scenario checks passed.`);
