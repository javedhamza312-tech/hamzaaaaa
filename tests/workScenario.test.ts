/**
 * Manufacturing, payroll, piece work and instalments posted with the app's own code (same in-memory stand-in as
 * reportScenario.test.ts), then compared with figures worked out by hand. Run: npx tsx tests/workScenario.test.ts
 */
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
const { SYSTEM_ACCOUNT_DEFINITIONS } = await import('../src/lib/chartOfAccounts.ts');
const { productsAsOf } = await import('../src/lib/stockAsOf.ts');
const { computeInvoiceTotals } = await import('../src/lib/invoiceTotals.ts');
const { computeProgress, planReceipts, buildSchedule } = await import('../src/lib/installments.ts');
const { summarizeProduction } = await import('../src/lib/manufacturing.ts');
const { employeeMonth, monthTotals } = await import('../src/lib/payroll.ts');
const { pieceWeek, weekSummaries } = await import('../src/lib/pieceWork.ts');
const { round2 } = await import('../src/types/accounting.ts');

const B = 'businesses/u1';
const accounts: any[] = SYSTEM_ACCOUNT_DEFINITIONS.map((d) => ({
  id: d.id, userId: 'u1', businessId: 'u1', name: d.name, category: d.category, systemCode: d.code, accountCode: d.accountCode,
  openingBalance: d.code === 'CASH_MAIN' ? 10000 : d.code === 'BANK_MAIN' ? 50000 : 0, openingType: d.openingType, isSystem: true, isActive: true,
}));
const account = (id: string, category: string) =>
  ({ id, userId: 'u1', businessId: 'u1', name: id, category, openingBalance: 0, openingType: 'Dr', isActive: true });
accounts.push(account('cust', 'Customers'), account('supp', 'Suppliers'), account('labour', 'Expense Accounts'), account('salaries', 'Expense Accounts'), account('wages', 'Expense Accounts'));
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
const check = (name: string, actual: unknown, expected: unknown, slack = 0) => {
  n++;
  const same = (a: any, e: any): boolean =>
    typeof e === 'number' ? Math.abs(a - e) <= slack + 0.001 : Array.isArray(e) ? Array.isArray(a) && a.length === e.length && e.every((x, i) => same(a[i], x)) : a === e;
  if (!same(actual, expected)) failures.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

let seq = 0;
const post = (params: Record<string, unknown>) =>
  service.postVoucher('u1', {
    otherCharges: 0, discountAmount: 0, taxAmount: 0, paidAmount: 0, accounts, products: products(), business: business(),
    idempotencyKey: `k${++seq}`, ...params,
  } as any);
const line = (p: any, quantity: number, rate: number) => ({
  productId: p.id, name: p.name, unit: 'Pcs', quantity, rate, discountPercent: 0, discountAmount: 0,
  taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: round2(quantity * rate),
});
const sale = (voucherNumber: string, date: string, items: any[], party: any = null) => {
  const c = computeInvoiceTotals({
    items, applyDiscount: false, discountType: 'percent', discountPercentInput: '0', discountFixedInput: '0', taxEnabled: false,
    taxScope: 'item', taxMode: 'exclusive', customTaxRateInput: '0', selectedTaxIds: [], activeTaxes: [], otherChargesList: [],
    partySelectionMode: party ? 'customer' : 'cash', partyAccountId: party?.id || '', paidAmountInput: '0',
  });
  return post({
    voucherType: 'sales', voucherNumber, date, dueDate: date, partyAccount: party, primaryAccount: acc('SALES_MAIN'), paymentAccount: cash,
    items: c.computedItems, subtotal: c.grossSubtotal, grandTotal: c.grandTotal, paidAmount: c.paidAmount,
  });
};
/** The expense form, as Payroll and Piece Work open it (also used to correct an earlier expense). */
let expenseNo = 0;
const expense = (accountId: string, amount: number, date: string, from: any = cash, replaces?: any) =>
  post({
    voucherType: 'payment', voucherNumber: replaces ? replaces.voucherNumber : `EXP-${++expenseNo}`, date, partyAccount: acc(accountId),
    paymentAccount: from, subtotal: amount, grandTotal: amount, paidAmount: amount, ...(replaces ? { replaces } : {}),
  });
const voucher = (v: any) => get('vouchers', v.id);
const net = (id: string) => round2(all('journalEntries').filter((e) => e.accountId === id).reduce((s, e) => s + e.debit - e.credit, 0));
const balanceOf = (a: any) => round2((a.openingType === 'Dr' ? 1 : -1) * a.openingBalance + net(a.id));
const books = () => ({ accounts, journalEntries: all('journalEntries'), vouchers: all('vouchers'), products: products(), taxRates: [], stockMovements: all('stockMovements') });
const stock = (p: any) => [get('products', p.id).currentStock, get('products', p.id).purchaseRate];

// ------------------------------------------------------------------------------------------- manufacturing
const item = (name: string, purchaseRate: number, openingStock: number) =>
  service.saveProduct('u1', { name, unit: 'Pcs', purchaseRate, saleRate: 200, openingStock, currentStock: openingStock, minStock: 0 });
const A = await item('A', 10, 100);
const Bm = await item('B', 20, 0);
const F = await item('F', 0, 0);
await post({
  voucherType: 'purchase', voucherNumber: 'PUR-1', date: '2026-01-05', partyAccount: supp, primaryAccount: acc('INVENTORY_MAIN'), paymentAccount: cash,
  items: [line(Bm, 50, 20)], subtotal: 1000, grandTotal: 1000,
});
const make = (voucherId: string, voucherNumber: string, date: string, consumed: [any, number][], made: number, labour: number, replaces?: any) =>
  service.postManufacturingJournal('u1', {
    voucherId, voucherNumber, date, accounts, replaces,
    consumed: consumed.map(([p, quantity]) => ({ productId: p.id, quantity, rate: 999 })), // the typed rate is ignored
    produced: [{ productId: F.id, quantity: made }],
    expenses: labour ? [{ accountId: 'labour', amount: labour }] : [],
  });
await expense('labour', 200, '2026-01-08');
await make('m1', 'MFG1', '2026-01-10', [[A, 40], [Bm, 20]], 10, 200);
check('MFG1 stock', [stock(A), stock(Bm), stock(F)].flat(), [60, 10, 30, 20, 10, 100]);
await make('m2', 'MFG2', '2026-01-15', [[A, 10]], 1, 0);
await service.cancelVoucherWithReversal('u1', get('vouchers', 'm2'), 'wrong');
check('cancelled journal puts stock and cost back', [stock(A), stock(F)].flat(), [60, 10, 10, 100]);
await expense('labour', 100, '2026-01-18');
await make('m3', 'MFG3', '2026-01-20', [[A, 20]], 5, 100);
await make('m4', 'MFG3', '2026-01-20', [[A, 30]], 5, 100, get('vouchers', 'm3'));
check('edited journal stock', [stock(A), stock(F)].flat(), [30, 10, 15, 93.3333]);
const made = summarizeProduction(all('vouchers'));
check('production report', [made.journals, made.materialCost, made.expenses, made.totalCost, made.produced[0].quantity, made.produced[0].value], [2, 1100, 300, 1400, 15, 1400]);
check('labour absorbed into the goods', balanceOf(acc('labour')), 0);
await sale('INV-1', '2026-01-25', [line(F, 6, 200)]);
const inv2 = await sale('INV-2', '2026-02-10', [line(F, 3, 200)], cust);

// ------------------------------------------------------------------------------------------- payroll
const empId = await service.saveEmployee('u1', { name: 'Ali', monthlySalary: 12000 });
const ali = () => get('employees', empId);
await service.saveSalarySlip('u1', { employee: ali(), month: '2026-01', basic: 12000, additions: 500, absentDays: 2, otherDeductions: 100, isNew: true });
check('January net (12000 + 500 - 12000 x 2/31 - 100)', get('salarySlips', `${empId}_2026-01`).net, 11625.81);
const salary = async (amount: number, date: string, kind: any, from: any = cash) => {
  const v = await expense('salaries', amount, date, from);
  const id = await service.recordSalaryPayment('u1', { employee: ali(), month: '2026-01', date, amount, kind, voucherId: v.id });
  return { id, v };
};
await salary(3000, '2026-01-07', 'weekly');
const adv = await salary(2000, '2026-01-14', 'advance', bank);
// Corrected to 2500: the old expense is replaced, the line moves to the new one.
const adv2 = await expense('salaries', 2500, '2026-01-14', bank, voucher(adv.v));
await service.recordSalaryPayment('u1', { employee: ali(), month: '2026-01', date: '2026-01-14', amount: 2500, kind: 'advance', voucherId: adv2.id });
await service.deleteSalaryPayment('u1', adv.id);
// Deleted on the payroll screen: the expense is cancelled and the line removed.
const gone = await salary(1000, '2026-01-21', 'weekly');
await service.cancelVoucherWithReversal('u1', voucher(gone.v), 'Payroll payment deleted');
await service.deleteSalaryPayment('u1', gone.id);
await salary(6625.81, '2026-01-31', 'final', bank);
const month = (m: string) => employeeMonth({ employeeId: empId, month: m, slips: all('salarySlips'), payments: all('salaryPayments'), vouchers: all('vouchers'), employee: ali() });
const jan = month('2026-01');
check('January', [jan.net, jan.carry, jan.given, jan.balance], [11625.81, 0, 12125.81, -500]);
check('January weeks', jan.weeks.map((w) => w.amount), [3000, 2500, 0, 0, 6625.81]);
const feb = month('2026-02');
check('February takes the advance off', [feb.net, feb.carry, feb.given, feb.balance], [12000, -500, 0, 11500]);
const mt = monthTotals(all('salarySlips'), all('vouchers'), '2026-01');
check('month slips', [mt.count, mt.net], [1, 11625.81]);
check('salary expense in the books', balanceOf(acc('salaries')), 12125.81);

// ------------------------------------------------------------------------------------------- piece work
const weekStart = '2026-02-02';
const entry = (date: string, pieces: number, rate: number) => service.addPieceEntry('u1', { date, weekStart, pieces, rate });
await entry('2026-02-02', 1000, 2.5);
await entry('2026-02-03', 1.15, 1.1); // 1.265 rounds to 1.27
const e3 = await entry('2026-02-04', 200, 2.75);
await service.updatePieceEntry('u1', e3, { date: '2026-02-04', weekStart, pieces: 300, rate: 2.75 });
const e4 = await entry('2026-02-05', 10, 10);
await service.deletePieceRecord('u1', e4);
const piecePay = async (amount: number, date: string) => {
  const v = await expense('wages', amount, date);
  const id = await service.recordPiecePayment('u1', { weekStart, date, amount, voucherId: v.id });
  return { id, v };
};
await piecePay(1500, '2026-02-07');
const wrong = await piecePay(1000, '2026-02-07');
await service.cancelVoucherWithReversal('u1', voucher(wrong.v), 'wrong'); // cancelled from Transactions: the line stays but does not count
const small = await piecePay(500, '2026-02-08');
const fixed = await expense('wages', 800, '2026-02-08', cash, voucher(small.v));
await service.recordPiecePayment('u1', { weekStart, date: '2026-02-08', amount: 800, voucherId: fixed.id });
await service.deletePieceRecord('u1', small.id);
const week = pieceWeek({ weekStart, records: all('pieceRecords'), vouchers: all('vouchers') });
check('piece week', [week.pieces, week.total, week.paid, week.balance], [1301.15, 3326.27, 2300, 1026.27]);
check('piece work still to give', weekSummaries(all('pieceRecords'), all('vouchers')).toGive, 1026.27);
check('piece wages in the books', balanceOf(acc('wages')), 2300);

// ------------------------------------------------------------------------------------------- instalments
const planId = await service.saveInstallmentPlan('u1', {
  partyAccount: cust, title: 'F', totalAmount: 600, startDate: '2026-02-10',
  installments: buildSchedule({ total: 600, count: 3, firstDueDate: '2026-03-01', frequency: 'monthly' }),
});
await service.recordInvoicePayment('u1', { invoice: voucher(inv2), amount: 150, date: '2026-03-01', paymentMethod: 'Bank Transfer', paymentAccount: bank, accounts, business: business() });
const receipt = (voucherNumber: string, date: string, amount: number, replaces?: any) =>
  post({
    voucherType: 'receipt', voucherNumber, date, partyAccount: cust, paymentAccount: bank, linkedVoucher: voucher(inv2),
    subtotal: 0, grandTotal: amount, paidAmount: amount, ...(replaces ? { replaces } : {}),
  });
const r1 = await receipt('REC-90', '2026-03-15', 100);
await service.cancelVoucherWithReversal('u1', voucher(r1), 'wrong');
const r2 = await receipt('REC-91', '2026-04-01', 250);
await receipt('REC-91', '2026-04-01', 200, voucher(r2));
const plan = () => get('installmentPlans', planId);
const progress = () => computeProgress(plan(), planReceipts(plan(), all('vouchers'), all('installmentPlans')).map((v) => v.grandTotal), '2026-04-15');
const p = progress();
check('plan progress', [p.paidTotal, p.remainingTotal, p.overdueCount, p.overdueAmount], [350, 250, 1, 50]);
check('plan lines', p.lines.map((l) => `${l.state}:${l.remaining}`).join(), 'paid:0,overdue:50,upcoming:200');
check('instalment invoice outstanding', [voucher(inv2).paidAmount, voucher(inv2).remainingAmount], [350, 250]);

// ------------------------------------------------------------------------------------------- reports
// Sales 1200 + 600. Cost of the 9 F sold at 93.3333 = 840. Stock left: A 30 x 10 + B 30 x 20 + F 6 x 93.3333 = 1460.
// Expenses: salaries 12125.81 + piece wages 2300; the labour (300) is inside the cost of F.
const P1 = { dateFrom: '2026-01-01', dateTo: '2026-04-15' };
const fin = engine.generateFinancialReports({ ...books(), ...P1 });
check('net sales', fin.netSales, 1800);
check('closing stock', fin.closingStockValue, 1460, 0.01);
check('gross profit', fin.grossProfit, 960, 0.01);
check('operating expenses', fin.operatingExpenses, 14425.81);
check('net profit', fin.netProfit, -13465.81, 0.01);
check('trial balance', fin.trialTotalDebit, fin.trialTotalCredit);
// FIFO: the 9 F sold come from the 10 @ 100 first, leaving 1 @ 100 + 5 @ 80 = 500; with A 300 and B 600 that is 1400.
check('FIFO closing stock', engine.generateFinancialReports({ ...books(), ...P1, valuationMethod: 'fifo' }).closingStockValue, 1400);
check('cash', balanceOf(cash), 5600);
check('bank', balanceOf(bank), 41224.19);
check('customer', balanceOf(cust), 250);
check('supplier', -balanceOf(supp), 1000);
check('AR aging', engine.generateAgingReport({ vouchers: all('vouchers'), side: 'receivable', asOfDate: '2026-04-15' }).totals.totalOutstanding, 250);
const bs = buildBalanceSheet({ ...books() });
check('balance sheet', [bs.difference, bs.totalAssets], [0, 48534.19], 0.01);
const past = productsAsOf(products(), all('stockMovements'), '2026-01-19');
check('stock as at 19 January', ['A', 'F'].flatMap((name) => { const x = past.products.find((y) => y.name === name)!; return [x.currentStock, x.purchaseRate]; }), [60, 10, 10, 100]);
check('debits equal credits', round2(all('journalEntries').reduce((s, e) => s + e.debit - e.credit, 0)), 0);

// A closed plan takes nothing received after the day it was closed, with one plan as with several.
await service.saveInstallmentPlan('u1', { id: planId, partyAccount: cust, title: 'F', totalAmount: 600, startDate: '2026-02-10', installments: plan().installments, status: 'closed' });
store.set(`${B}/installmentPlans/${planId}`, { ...plan(), updatedAt: { seconds: Date.parse('2026-04-15T12:00:00Z') / 1000 } });
await receipt('REC-92', '2026-05-01', 50);
check('closed plan ignores later receipts', progress().paidTotal, 350);

if (failures.length) {
  console.log(failures.join('\n'));
  console.log(`FAILED: ${failures.length} of ${n} checks`);
  process.exit(1);
}
console.log(`All ${n} payroll, piece work, instalment and manufacturing checks passed.`);
