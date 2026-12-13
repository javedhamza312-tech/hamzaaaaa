/**
 * The reader that unpacks only changed records must always give exactly what unpacking everything gives, in the
 * same order. Runs the real database library offline (no emulator, no network): npx tsx tests/snapshotRows.test.ts
 */
import assert from 'node:assert/strict';
import { initializeApp } from 'firebase/app';
import {
  collection, deleteDoc, disableNetwork, doc, initializeFirestore, onSnapshot, query, setDoc, terminate, updateDoc,
  where, type QuerySnapshot,
} from 'firebase/firestore';
import { createSnapshotRows } from '../src/lib/snapshotRows.ts';

const app = initializeApp({ projectId: 'demo-offline', apiKey: 'x', appId: 'x' });
const db = initializeFirestore(app, {});
await disableNetwork(db);
const col = collection(db, 'rows');
// Writes made offline are answered only by a server, so they are not awaited.
const put = (id: string, data: object) => void setDoc(doc(col, id), data).catch(() => undefined);

put('b', { businessId: 'x', n: 2 });
put('d', { businessId: 'x', n: 4 });
put('other', { businessId: 'y', n: 0 });

const read = createSnapshotRows<{ n: number }>();
let rows = new Map<string, { n: number }>();
let latest: QuerySnapshot | undefined;
const stop = onSnapshot(query(col, where('businessId', '==', 'x')), (snap) => {
  latest = snap;
  rows = read(snap);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
const check = async (ids: string[], step: string) => {
  await settle();
  assert.deepEqual([...rows.keys()], ids, step);
  assert.deepEqual([...rows.values()], latest!.docs.map((d) => d.data()), step);
};

await check(['b', 'd'], 'first answer');
const untouched = rows.get('b');

put('a', { businessId: 'x', n: 1 });
put('c', { businessId: 'x', n: 3 });
await check(['a', 'b', 'c', 'd'], 'added records take their place in order');
assert.equal(rows.get('b'), untouched, 'an unchanged record is not unpacked again');

void updateDoc(doc(col, 'b'), { n: 20 }).catch(() => undefined);
await check(['a', 'b', 'c', 'd'], 'changed record');
assert.equal(rows.get('b')!.n, 20);

void deleteDoc(doc(col, 'c')).catch(() => undefined);
void updateDoc(doc(col, 'd'), { businessId: 'y' }).catch(() => undefined);
await check(['a', 'b'], 'deleted, and moved out of the query');

put('c', { businessId: 'x', n: 33 });
await check(['a', 'b', 'c'], 'saved again after deletion');
assert.equal(rows.get('c')!.n, 33);

stop();
await terminate(db);
console.log('snapshotRows: all checks passed');
process.exit(0);
