import assert from 'node:assert/strict';
import { addDays, entryAmount, pieceWeek, validatePiecePayment, validatePieces, weekDates, weekStartOf, weekSummaries } from '../src/lib/pieceWork.ts';

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS ' + name); };
const W = '2026-12-07'; // a Monday
const day = (id: string, date: string, pieces: number, rate: number, weekStart = W) => ({ id, userId: 'u', kind: 'day', date, weekStart, pieces, rate }) as never;
const pay = (id: string, amount: number, voucherId: string, date = '2026-12-12', weekStart = W) => ({ id, userId: 'u', kind: 'pay', date, weekStart, amount, voucherId }) as never;
const live = (id: string) => ({ id, status: 'posted', voucherNumber: 'PAY-' + id }) as never;

check('week starts: Monday-based and Saturday-based', () => {
  assert.equal(weekStartOf('2026-12-10', 1), '2026-12-07');
  assert.equal(weekStartOf('2026-12-07', 1), '2026-12-07');
  assert.equal(weekStartOf('2026-12-06', 1), '2026-11-30');
  assert.equal(weekStartOf('2026-12-10', 6), '2026-12-05');
  assert.equal(weekStartOf('2026-12-05', 6), '2026-12-05');
});
check('dates roll over month and year ends', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.deepEqual(weekDates('2026-12-28'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
});
check('each entry is pieces x its own rate; the week is the sum', () => {
  const w = pieceWeek({ weekStart: W, records: [day('a', '2026-12-07', 120, 10), day('b', '2026-12-07', 30, 12), day('c', '2026-12-09', 200, 10)], vouchers: [] });
  assert.equal(w.days[0].pieces, 150);
  assert.equal(w.days[0].amount, 1560);
  assert.equal(w.days[2].amount, 2000);
  assert.equal(w.pieces, 350);
  assert.equal(w.total, 3560);
  assert.equal(w.balance, 3560);
});
check('a rate change in the middle of the week only affects the entries after it', () => {
  const w = pieceWeek({ weekStart: W, records: [day('a', '2026-12-07', 100, 10), day('b', '2026-12-08', 100, 15)], vouchers: [] });
  assert.equal(w.total, 2500);
});
check('payments reduce what is left; a cancelled payment does not count', () => {
  const vs = [live('v1'), { id: 'v2', status: 'cancelled', voucherNumber: 'PAY-2' } as never];
  const w = pieceWeek({ weekStart: W, records: [day('a', '2026-12-07', 100, 10), pay('p1', 400, 'v1'), pay('p2', 300, 'v2')], vouchers: vs });
  assert.equal(w.total, 1000);
  assert.equal(w.paid, 400);
  assert.equal(w.balance, 600);
  assert.equal(w.payments.find((p) => p.id === 'p2')!.live, false);
});
check('overpaying leaves a minus balance', () => {
  const w = pieceWeek({ weekStart: W, records: [day('a', '2026-12-07', 10, 10), pay('p1', 150, 'v1')], vouchers: [live('v1')] });
  assert.equal(w.balance, -50);
});
check('records of other weeks and days outside the week are ignored', () => {
  const w = pieceWeek({ weekStart: W, records: [day('a', '2026-12-07', 10, 1), day('b', '2026-12-14', 99, 1, '2026-12-14'), day('c', '2026-12-20', 5, 1)], vouchers: [] });
  assert.equal(w.pieces, 10);
});
check('a payment whose expense was edited from Transactions is flagged and not counted', () => {
  const edited = { id: 'v1', status: 'cancelled', cancelledReason: 'Edited: replaced by a corrected entry', voucherNumber: 'PAY-1' } as never;
  const w = pieceWeek({ weekStart: W, records: [day('a', '2026-12-07', 10, 10), pay('p1', 50, 'v1')], vouchers: [edited] });
  assert.equal(w.paid, 0);
  assert.equal(w.payments[0].editedElsewhere, true);
});
check('pennies: 333 pieces at 0.33 is exactly 109.89', () => {
  assert.equal(entryAmount(333, 0.33), 109.89);
  assert.equal(entryAmount(3, 0.1), 0.3);
  assert.equal(entryAmount(1.5, 3), 4.5);
});
check('summaries: newest week first, still-to-give takes off what was overpaid in another week', () => {
  const recs = [day('a', '2026-12-07', 100, 10), pay('p1', 1500, 'v1'), day('b', '2026-12-14', 50, 10, '2026-12-14')];
  const s = weekSummaries(recs, [live('v1')]);
  assert.deepEqual(s.weeks.map((w) => w.weekStart), ['2026-12-14', '2026-12-07']);
  assert.equal(s.weeks[0].balance, 500);
  assert.equal(s.weeks[1].balance, -500);
  assert.equal(s.toGive, 0);
  assert.equal(weekSummaries([...recs, day('c', '2026-12-15', 30, 10, '2026-12-14')], [live('v1')]).toGive, 300);
});
check('validation', () => {
  assert.deepEqual(validatePieces({ pieces: 10, rate: 5, date: '2026-12-08', weekStart: W }), []);
  assert.ok(validatePieces({ pieces: 0, rate: 5, date: '2026-12-08', weekStart: W }).length);
  assert.ok(validatePieces({ pieces: 10, rate: 0, date: '2026-12-08', weekStart: W }).length);
  assert.ok(validatePieces({ pieces: 10, rate: 5, date: '2026-12-20', weekStart: W }).length);
  assert.ok(validatePiecePayment({ amount: 0, date: '2026-12-08' }).length);
});
check('speed: 3 years of daily entries and payments is summed in well under a second', () => {
  const recs: never[] = [];
  const vouchers: never[] = [];
  for (let w = 0; w < 156; w++) {
    const ws = addDays('2023-01-02', w * 7);
    for (let d = 0; d < 7; d++) recs.push(day('d' + w + '_' + d, addDays(ws, d), 100 + d, 10, ws));
    recs.push(pay('p' + w, 3000, 'v' + w, addDays(ws, 6), ws));
    vouchers.push(live('v' + w));
  }
  const t0 = Date.now();
  const s = weekSummaries(recs, vouchers);
  assert.equal(s.weeks.length, 156);
  assert.ok(Date.now() - t0 < 1000, 'took ' + (Date.now() - t0) + ' ms');
});
console.log(n + ' checks passed (piece work)');
