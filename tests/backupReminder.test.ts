import assert from 'node:assert/strict';
import { backupDue } from '../src/lib/backupReminder.ts';

const DAY = 86_400_000;
const now = Date.parse('2026-12-07T12:00:00Z');
let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log('PASS', name); };

check('off never reminds', () => {
  assert.equal(backupDue('off', null, now).due, false);
  assert.equal(backupDue('off', now - 400 * DAY, now).due, false);
});
check('daily: due after a full day, not before', () => {
  assert.equal(backupDue('daily', now - 23 * 3600_000, now).due, false);
  assert.equal(backupDue('daily', now - DAY, now).due, true);
  assert.equal(backupDue('daily', now - 5 * DAY, now).daysAgo, 5);
});
check('weekly: due after 7 days, not before', () => {
  assert.equal(backupDue('weekly', now - 6 * DAY, now).due, false);
  assert.equal(backupDue('weekly', now - 7 * DAY, now).due, true);
});
check('a reminder is due when no copy was ever recorded here', () => {
  assert.deepEqual(backupDue('daily', null, now), { due: true, daysAgo: null });
  assert.deepEqual(backupDue('weekly', null, now), { due: true, daysAgo: null });
});
check('a copy dated in the future (wrong clock) is not an error', () => {
  const r = backupDue('daily', now + 3 * DAY, now);
  assert.equal(r.due, false);
  assert.equal(r.daysAgo, 0);
});
console.log(`${n} passed`);
