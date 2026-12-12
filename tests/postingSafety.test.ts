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

console.log(`All ${n} posting safety checks passed.`);
