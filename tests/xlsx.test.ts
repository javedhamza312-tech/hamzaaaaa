import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';

// The import/export screens depend on these XLSX calls; this guards the library upgrade.
const rows = [['Name', 'Qty', 'Rate'], ['Mat', 5, 12.5], ['Chair', 2, 100]];
const sheet = XLSX.utils.aoa_to_sheet(rows);
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, sheet, 'Items');
const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
const back = XLSX.read(bytes, { type: 'array' });
const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(back.Sheets[back.SheetNames[0]]);
assert.deepEqual(json, [{ Name: 'Mat', Qty: 5, Rate: 12.5 }, { Name: 'Chair', Qty: 2, Rate: 100 }]);
const csv = XLSX.read('a,b\n1,2\n', { type: 'string' });
assert.deepEqual(XLSX.utils.sheet_to_json(csv.Sheets[csv.SheetNames[0]]), [{ a: 1, b: 2 }]);
// A crafted file must not pollute Object.prototype.
const evil = XLSX.read('__proto__,x\n1,2\n', { type: 'string' });
XLSX.utils.sheet_to_json(evil.Sheets[evil.SheetNames[0]]);
assert.equal(({} as Record<string, unknown>).x, undefined);
console.log('xlsx: write, read, csv and a hostile header all behave');
