/**
 * Editing a posted invoice, refunding and paying, run against an in-memory stand-in for Firestore (no network,
 * no rules). Run: npx tsx tests/postingSafety.test.ts
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const stub = (source: string) => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
const FIRESTORE = `
const store = (globalThis.__store ||= new Map());
let auto = 0;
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
export const serverTimestamp = () => 'now';
export const runTransaction = async (_db, fn) => {
  const writes = [];
  const written = new Set();
  const add = (r, w) => { assert(!written.has(r.path), 'written twice: ' + r.path); written.add(r.path); writes.push(w); };
  const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
  const tx = {
    get: async (r) => { assert(writes.length === 0, 'read after write: ' + r.path); return snap(r.path); },
    set: (r, d) => add(r, () => store.set(r.path, structuredClone(d))),
    update: (r, d) => add(r, () => store.set(r.path, { ...store.get(r.path), ...structuredClone(d) })),
    delete: (r) => add(r, () => store.delete(r.path)),
  };
  const result = await fn(tx);
  if (globalThis.__dropCommit && writes.length) throw new Error('connection lost');
  writes.forEach((w) => w());
  return result;
};
const no = () => { throw new Error('not in the stand-in'); };
export { no as setDoc, no as updateDoc, no as deleteDoc, no as addDoc, no as writeBatch, no as orderBy, no as limit, no as onSnapshot, no as deleteField, no as increment, no as arrayUnion, no as arrayRemove, no as documentId, no as startAfter, no as getCountFromServer, no as Timestamp, no as or, no as and };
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
const { EDIT_REASON } = await import('../src/lib/correctVoucher.ts');

const B = 'businesses/u1';
const account = (id: string, category: string, systemCode = '') => ({ id, name: id, category, systemCode, businessId: 'u1', isActive: true });
const accounts: any[] = [
  account('cash', 'Cash-in-hand', 'CASH_MAIN'), account('sales', 'Income Accounts', 'SALES_MAIN'), account('cust', 'Customers'),
  account('cogs', 'Expense Accounts', 'COST_OF_GOODS_SOLD'), account('stock', 'Assets', 'INVENTORY_MAIN'),
];
const business: any = { businessId: 'u1', userId: 'u1', sequences: {} };
const product = { id: 'p1', name: 'Widget', unit: 'Pcs', currentStock: 10, purchaseRate: 50, saleRate: 100 };
store.set(B, business);
accounts.forEach((a) => store.set(`${B}/accounts/${a.id}`, a));
store.set(`${B}/products/p1`, product);

const docs = (col: string) => [...store.entries()].filter(([k]) => k.startsWith(`${B}/${col}/`)).map(([, v]) => v);
const get = (col: string, id: string) => store.get(`${B}/${col}/${id}`);
const balance = (accountId: string) =>
  Math.round(docs('journalEntries').filter((j) => j.accountId === accountId).reduce((s, j) => s + j.debit - j.credit, 0) * 100) / 100;

let n = 0;
const check = (name: string, actual: unknown, expected: unknown) => {
  assert.deepEqual(actual, expected, name);
  n++;
  console.log('PASS: ' + name);
};

const sale = (quantity: number, extra: Record<string, unknown> = {}) => ({
  voucherType: 'sales' as const, voucherNumber: 'INV-1', date: '2026-05-01',
  partyAccount: accounts[2], primaryAccount: accounts[1], paymentAccount: accounts[0],
  items: [{ productId: 'p1', name: 'Widget', unit: 'Pcs', quantity, rate: 100, discountPercent: 0, discountAmount: 0, taxRateId: '', taxName: 'No Tax', taxRate: 0, taxAmount: 0, lineTotal: quantity * 100 }],
  subtotal: quantity * 100, discountAmount: 0, taxAmount: 0, otherCharges: 0, grandTotal: quantity * 100, paidAmount: 100,
  accounts, products: [product] as any, business, ...extra,
});

const first = await service.postVoucher('u1', sale(4, { idempotencyKey: 'one' }));
await service.recordInvoicePayment('u1', { invoice: first, amount: 150, date: '2026-05-02', paymentMethod: 'Cash', paymentAccount: accounts[0], accounts, business });
check('invoice with a later receipt', [get('vouchers', first.id).paidAmount, get('products', 'p1').currentStock], [250, 6]);

await assert.rejects(
  service.recordInvoicePayment('u1', { invoice: first, amount: 200, date: '2026-05-02', paymentMethod: 'Cash', paymentAccount: accounts[0], accounts, business }),
  /exceeds remaining invoice balance \(150\)/
);
check('a stale screen cannot overpay', get('vouchers', first.id).paidAmount, 250);

const before = JSON.stringify([...store]);
await assert.rejects(
  service.postVoucher('u1', sale(3, { idempotencyKey: 'two', replaces: first, items: [{ ...sale(3).items[0], productId: 'gone' }] })),
  /no longer exists/
);
check('a failed edit leaves the original exactly as it was', JSON.stringify([...store]) === before, true);

const edited = await service.postVoucher('u1', sale(3, { idempotencyKey: 'three', replaces: first }));
check('the original is cancelled', get('vouchers', first.id).status, 'cancelled');
check('stock reflects only the corrected invoice', get('products', 'p1').currentStock, 7);
check('the earlier receipt stays counted', [edited.paidAmount, edited.remainingAmount, get('vouchers', edited.id).paidAmount], [250, 50, 250]);
check('the books hold only the corrected invoice', [balance('sales'), balance('cust'), balance('cash'), balance('cogs')], [-300, 50, 250, 150]);
check('retrying the same save changes nothing', (await service.postVoucher('u1', sale(3, { idempotencyKey: 'three', replaces: first }))).id, edited.id);
await assert.rejects(service.postVoucher('u1', sale(2, { voucherNumber: 'INV-9', idempotencyKey: 'four', replaces: first })), /already edited or cancelled/);
check('a second device cannot edit the replaced entry', get('products', 'p1').currentStock, 7);

const receipt = docs('payments').find((p) => p.amount === 150);
const paidOn = docs('payments').find((p) => p.voucherId === edited.id && p.recordType === 'payment');
await service.refundPaymentRecord('u1', { payment: paidOn, invoice: edited, accounts, business });
await assert.rejects(service.refundPaymentRecord('u1', { payment: paidOn, invoice: edited, accounts, business }), /already been reversed/);
check('a payment is refunded once', [get('vouchers', edited.id).paidAmount, balance('cash'), Boolean(receipt)], [150, 150, true]);

// A cash sale: the refund must really take cash out.
const walkIn = await service.postVoucher('u1', sale(1, { voucherNumber: 'INV-2', idempotencyKey: 'five', partyAccount: null, paidAmount: 100 }));
const cashPayment = docs('payments').find((p) => p.voucherId === walkIn.id);
const [cashBefore, salesBefore] = [balance('cash'), balance('sales')];
await service.refundPaymentRecord('u1', { payment: cashPayment, invoice: walkIn, accounts, business });
check('refunding a cash sale pays cash out and reverses the sale', [balance('cash') - cashBefore, balance('sales') - salesBefore], [-100, 100]);

// Money only: the refund above gave the cash back and left the goods sold.
check('a cash refund does not move stock', [get('products', 'p1').currentStock, balance('cogs')], [6, 200]);

// Goods that came back for cash go through a return, which restores the stock and pays the money out.
const counter = await service.postVoucher('u1', sale(2, { voucherNumber: 'INV-3', idempotencyKey: 'six', partyAccount: null, paidAmount: 200 }));
const cashHeld = balance('cash');
await service.postVoucher('u1', sale(2, { voucherType: 'sales_return', voucherNumber: 'SR-1', idempotencyKey: 'seven', partyAccount: null, paidAmount: 200, linkedVoucher: counter }));
check('a cash sales return restores stock and cost and pays cash out', [get('products', 'p1').currentStock, balance('cogs'), balance('cash') - cashHeld], [6, 200, -200]);

// Editing a manufacturing journal: one write, with the same result as cancelling and then posting.
store.set(`${B}/accounts/adj`, account('adj', 'Expense Accounts', 'INVENTORY_ADJ'));
const books = [...accounts, account('adj', 'Expense Accounts', 'INVENTORY_ADJ')] as any[];
const item = (id: string, currentStock: number, purchaseRate: number) =>
  store.set(`${B}/products/${id}`, { id, name: id, unit: 'Pcs', currentStock, purchaseRate, saleRate: 0, businessId: 'u1' });
item('flour', 100, 10);
item('sugar', 50, 20);
item('salt', 30, 5);
item('cake', 2, 40);
const line = (productId: string, quantity: number, rate = 0) => ({ productId, quantity, rate });
const journal = (voucherId: string, extra: Record<string, unknown> = {}) => ({
  voucherId, voucherNumber: 'MFG1', date: '2026-05-03', accounts: books, expenses: [{ accountId: 'cash', amount: 30 }],
  consumed: [line('flour', 10), line('sugar', 5)], produced: [{ productId: 'cake', quantity: 4 }], ...extra,
});
// The corrected entry drops sugar (only the old one has it) and adds salt.
const correction = { consumed: [line('flour', 20), line('salt', 6)], produced: [{ productId: 'cake', quantity: 5 }] };
await service.postManufacturingJournal('u1', journal('m1'));
const old = { ...get('vouchers', 'm1') };
const snapshot = [...store].map(([k, v]) => [k, structuredClone(v)] as [string, any]);
const restore = () => {
  store.clear();
  snapshot.forEach(([k, v]) => store.set(k, structuredClone(v)));
};
/** Everything stored, ignoring the generated ids. */
const state = () =>
  [...store.entries()]
    .map(([k, v]) => JSON.stringify([k.replace(/\/(jr|stk|log)_[^/]*$/, '/$1'), /\/(journalEntries|stockMovements|auditLogs)\//.test(k) ? { ...v, id: '' } : v]))
    .sort();

await service.cancelVoucherWithReversal('u1', old, EDIT_REASON);
await service.postManufacturingJournal('u1', journal('m2', correction));
const twoSteps = state();
restore();

(globalThis as any).__dropCommit = true;
await assert.rejects(service.postManufacturingJournal('u1', journal('m2', { ...correction, replaces: old })), /connection lost/);
(globalThis as any).__dropCommit = false;
check('a dropped connection leaves the old journal exactly as it was', JSON.stringify([...store]) === JSON.stringify(snapshot), true);

await assert.rejects(service.postManufacturingJournal('u1', journal('m2', { ...correction, consumed: [line('gone', 1)], replaces: old })), /no longer exists/);
check('a refused edit changes nothing', JSON.stringify([...store]) === JSON.stringify(snapshot), true);

await service.postManufacturingJournal('u1', journal('m2', { ...correction, replaces: old }));
assert.deepEqual(state(), twoSteps);
check('the one-write edit stores exactly what cancel then post did', [get('vouchers', 'm1').status, get('vouchers', 'm2').voucherNumber, get('products', 'sugar').currentStock], ['cancelled', 'MFG1', 50]);

await service.postManufacturingJournal('u1', journal('m2', { ...correction, replaces: old }));
assert.deepEqual(state(), twoSteps);
check('saving the same edit again changes nothing', true, true);
await assert.rejects(service.postManufacturingJournal('u1', journal('m3', { ...correction, voucherNumber: 'MFG2', replaces: old })), /already edited or cancelled/);
check('a journal that was already replaced cannot be replaced again', get('vouchers', 'm3'), undefined);

// Money refunded on an invoice is not paid out again by a return, whichever comes first.
const till = [...books, account('buy', 'Expense Accounts', 'PURCHASE_MAIN'), account('sup', 'Suppliers'), account('capital', 'Capital Accounts', 'OWNER_CAPITAL')] as any[];
till.forEach((a) => store.set(`${B}/accounts/${a.id}`, a));
const stockOf = (id: string) => get('products', id).currentStock;
const trade = (voucherType: string, voucherNumber: string, productId: string, quantity: number, rate: number, extra: Record<string, unknown> = {}) => {
  const buying = voucherType.startsWith('purchase');
  return service.postVoucher('u1', {
    ...sale(quantity),
    voucherType: voucherType as any,
    voucherNumber,
    idempotencyKey: voucherNumber,
    partyAccount: null,
    primaryAccount: till.find((a) => a.id === (buying ? 'buy' : 'sales')),
    items: [{ ...sale(quantity).items[0], productId, name: productId, quantity, rate, lineTotal: quantity * rate }],
    subtotal: quantity * rate,
    grandTotal: quantity * rate,
    paidAmount: quantity * rate,
    accounts: till,
    ...extra,
  });
};
const paymentOf = (v: { id: string }) => docs('payments').find((p) => p.voucherId === v.id && p.recordType === 'payment');
const refund = (invoice: any, payment = paymentOf(invoice)) => service.refundPaymentRecord('u1', { payment, invoice, accounts: till, business });
const books3 = () => [balance('cash'), balance('sales'), balance('buy'), balance('cust'), balance('sup')];
const since = (from: number[]) => books3().map((x, i) => Math.round((x - from[i]) * 100) / 100);
for (const id of ['tea', 'oil', 'rice', 'ghee', 'dal']) item(id, 20, 50);

// Cash sale: refunded, then the goods come back.
let from = books3();
const s1 = await trade('sales', 'S1', 'tea', 2, 100);
await refund(s1);
await assert.rejects(trade('credit_note', 'N1', 'tea', 2, 100, { linkedVoucher: s1, returnStock: false }), /already refunded/);
const r1 = await trade('sales_return', 'R1', 'tea', 2, 100, { linkedVoucher: s1 });
check('a return after a refund brings the goods back and pays nothing', [r1.grandTotal, get('vouchers', r1.id).paidAmount, stockOf('tea'), ...since(from)], [0, 0, 20, 0, 0, 0, 0, 0]);
check('and takes the cost of the goods back', docs('journalEntries').filter((j) => j.voucherId === r1.id).map((j) => [j.accountId, j.debit, j.credit]), [['stock', 100, 0], ['cogs', 0, 100]]);

// Returned in part first, then refunded, then the rest of the goods.
from = books3();
const s2 = await trade('sales', 'S2', 'oil', 2, 100);
await trade('sales_return', 'R2', 'oil', 1, 100, { linkedVoucher: s2 });
check('a refund after a part return pays only the rest', await refund(s2), 100);
const r3 = await trade('sales_return', 'R3', 'oil', 1, 100, { linkedVoucher: s2 });
check('the last goods then come back for no money', [r3.grandTotal, stockOf('oil'), ...since(from)], [0, 20, 0, 0, 0, 0, 0]);

// Returned in full first.
from = books3();
const s3 = await trade('sales', 'S3', 'rice', 2, 100);
await trade('sales_return', 'R4', 'rice', 2, 100, { linkedVoucher: s3 });
await assert.rejects(refund(s3), /already paid back with a return/);
check('a fully returned cash sale cannot also be refunded', [stockOf('rice'), ...since(from)], [20, 0, 0, 0, 0, 0]);

// Cash purchase, both orders.
from = books3();
const p1 = await trade('purchase', 'P1', 'ghee', 2, 50);
await refund(p1);
const pr1 = await trade('purchase_return', 'PR1', 'ghee', 2, 50, { linkedVoucher: p1 });
check('a purchase return after a refund sends the goods back and receives nothing', [pr1.grandTotal, stockOf('ghee'), ...since(from)], [0, 20, 0, 0, 0, 0, 0]);
const p2 = await trade('purchase', 'P2', 'ghee', 2, 50);
await trade('purchase_return', 'PR2', 'ghee', 2, 50, { linkedVoucher: p2 });
await assert.rejects(refund(p2), /already paid back with a return/);
check('a returned cash purchase cannot also be refunded', since(from), [0, 0, 0, 0, 0]);

// With a customer: the refund leaves the sale standing, so the return reduces what is owed but pays no cash.
from = books3();
const cust = till.find((a) => a.id === 'cust');
const s4 = await trade('sales', 'S4', 'dal', 1, 100, { partyAccount: cust });
await refund(s4);
await assert.rejects(trade('sales_return', 'R5', 'dal', 1, 100, { partyAccount: cust, linkedVoucher: s4 }), /already refunded/);
await assert.rejects(trade('sales_return', 'R6', 'dal', 1, 100, { linkedVoucher: s4 }), /Select its customer/);
await trade('sales_return', 'R7', 'dal', 1, 100, { partyAccount: cust, linkedVoucher: s4, paidAmount: 0 });
check('a customer return after a refund settles the invoice without cash', [get('vouchers', s4.id).remainingAmount, stockOf('dal'), ...since(from)], [0, 20, 0, 0, 0, 0, 0]);
const s5 = await trade('sales', 'S5', 'dal', 1, 100, { partyAccount: cust });
await trade('sales_return', 'R8', 'dal', 1, 100, { partyAccount: cust, linkedVoucher: s5 });
await assert.rejects(refund(s5), /already paid back with a return/);
const s6 = await trade('sales', 'S6', 'dal', 1, 100, { partyAccount: cust });
await trade('sales_return', 'R9', 'dal', 1, 100, { partyAccount: cust, linkedVoucher: s6, paidAmount: 0 });
check('money can still be refunded after a return that paid none', await refund(s6), 100);
check('the customer ends with nothing owing', since(from), [0, 0, 0, 0, 0]);

// Editing a manual stock entry: one write, with the same result as cancelling and then recording.
const move = (productId: string, movementType: string, quantity: number, extra: Record<string, unknown> = {}) =>
  service.recordStockMovement('u1', {
    product: get('products', productId), movementType: movementType as any, quantity, rate: 80, date: '2026-05-04',
    fromLocation: 'Main Warehouse', toLocation: 'Main Warehouse', defaultWarehouse: 'Main Warehouse', accounts: till, postToLedger: true, ...extra,
  });
for (const [type, next, id, postToLedger] of [['in', 'in', 'tea', true], ['out', 'damaged', 'oil', true], ['in', 'adjustment', 'rice', false]] as const) {
  const entry = await move(id, type, 6);
  const voucher = { ...get('vouchers', entry.voucherId) };
  const saved = [...store].map(([k, v]) => [k, structuredClone(v)] as [string, any]);
  const reset = () => { store.clear(); saved.forEach(([k, v]) => store.set(k, structuredClone(v))); };
  const result = () => ({
    product: get('products', id),
    balances: ['stock', 'adj', 'capital'].map(balance),
    movements: docs('stockMovements').filter((m) => m.productId === id).map((m) => [m.movementType, m.quantity, m.rate]).sort(),
    old: get('vouchers', voucher.id).status,
    entries: docs('journalEntries').length,
  });
  await service.cancelVoucherWithReversal('u1', voucher, EDIT_REASON);
  await move(id, next, 4, { postToLedger });
  const expected = result();
  reset();
  (globalThis as any).__dropCommit = true;
  await assert.rejects(move(id, next, 4, { postToLedger, replaces: voucher }), /connection lost/);
  (globalThis as any).__dropCommit = false;
  assert.deepEqual([...store], saved);
  await move(id, next, 4, { postToLedger, replaces: voucher });
  check(`editing a stock ${type} entry to ${next} stores what cancel then record did`, result(), expected);
  await assert.rejects(move(id, next, 4, { postToLedger, replaces: voucher }), /already edited or cancelled/);
}

// A return recorded for less because of a refund: the refund cannot be taken away from under it.
from = books3();
const s7 = await trade('sales', 'S7', 'tea', 2, 100);
await refund(s7);
const refundOf = (v: { id: string }) => docs('vouchers').find((x) => x.linkedVoucherId === v.id && x.voucherType === 'payment');
const r10 = await trade('sales_return', 'R10', 'tea', 2, 100, { linkedVoucher: s7 });
await assert.rejects(service.cancelVoucherWithReversal('u1', refundOf(s7), 'mistake'), /Cancel return #R10 first/);
await assert.rejects(service.deleteVoucherAndReverse('u1', refundOf(s7)), /Cancel return #R10 first/);
await service.cancelVoucherWithReversal('u1', get('vouchers', r10.id), 'redo');
await service.cancelVoucherWithReversal('u1', refundOf(s7), 'mistake');
check('after cancelling the return, the refund can be cancelled', since(from), [200, -200, 0, 0, 0]);

// An applied advance is money held on the invoice, not a return taken off it.
const { givenBack } = await import('../src/lib/settlement.ts');
const s8 = await trade('sales', 'S8', 'dal', 1, 100, { partyAccount: cust, paidAmount: 0 });
store.set(`${B}/vouchers/${s8.id}`, { ...get('vouchers', s8.id), paidAmount: 60, remainingAmount: 40, status: 'partial' });
store.set(`${B}/payments/adv`, { id: 'adv', userId: 'u1', businessId: 'u1', voucherId: s8.id, partyAccountId: 'cust', amount: 60, recordType: 'advance_applied', isReversed: false });
await trade('sales_return', 'R11', 'dal', 0.4, 100, { partyAccount: cust, linkedVoucher: s8, paidAmount: 0 });
check(
  'the advance stays counted after a return that only reduced what was due',
  givenBack(get('vouchers', s8.id), docs('vouchers').filter((v) => v.linkedVoucherId === s8.id), undefined, docs('payments').filter((p) => p.voucherId === s8.id)).left,
  60
);
await trade('sales_return', 'R12', 'dal', 0.6, 100, { partyAccount: cust, linkedVoucher: s8, paidAmount: 60 });
check('and can be paid back with the rest of the goods', get('vouchers', s8.id).remainingAmount, 0);

console.log(`All ${n} posting safety checks passed.`);
