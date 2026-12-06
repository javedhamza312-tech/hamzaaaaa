import assert from 'node:assert/strict';
import { computeAccess, isAccessPinValid, paidUntilEnd, sha256Hex, ROLLOUT_DATE, TRIAL_DAYS, TRIAL_ENDED_FOR_ACCOUNTS_BEFORE, formatPlanPrice } from '../src/lib/subscription.ts';

const day = 86_400_000;
const rollout = new Date(`${ROLLOUT_DATE}T00:00:00Z`).getTime();
let n = 0;
const check = (name: string, fn: () => void | Promise<void>) =>
  Promise.resolve(fn()).then(() => { n++; console.log('PASS', name); });

await check('new account: full trial, then expires', () => {
  const created = rollout + 10 * day;
  assert.deepEqual(computeAccess({ accountCreatedAt: created, now: created + 1000 }), { allowed: true, reason: 'trial', daysLeft: TRIAL_DAYS });
  assert.equal(computeAccess({ accountCreatedAt: created, now: created + (TRIAL_DAYS - 1) * day + 1000 }).daysLeft, 1);
  assert.equal(computeAccess({ accountCreatedAt: created, now: created + TRIAL_DAYS * day + 1 }).allowed, false);
});
await check('accounts created before the cutoff have no trial; later ones do', () => {
  const cutoff = new Date(TRIAL_ENDED_FOR_ACCOUNTS_BEFORE).getTime();
  assert.equal(computeAccess({ accountCreatedAt: rollout - 400 * day, now: cutoff + 1000 }).allowed, false);
  assert.equal(computeAccess({ accountCreatedAt: cutoff - 1000, now: cutoff + 1000 }).allowed, false);
  assert.equal(computeAccess({ accountCreatedAt: cutoff + 1000, now: cutoff + 2000 }).reason, 'trial');
  // the owner's PIN and a paid date still open an old account
  assert.equal(computeAccess({ accountCreatedAt: rollout - 400 * day, now: cutoff + 1000, unlocked: true }).allowed, true);
  assert.equal(computeAccess({ accountCreatedAt: rollout - 400 * day, now: cutoff + 1000, paidUntil: '2027-12-06' }).reason, 'paid');
});
await check('unknown creation time never locks anyone out', () => {
  assert.equal(computeAccess({ accountCreatedAt: null, now: rollout + 900 * day }).allowed, true);
});
await check('unlocked account stays allowed after the trial', () => {
  assert.equal(computeAccess({ accountCreatedAt: rollout, now: rollout + 900 * day, unlocked: true }).reason, 'unlocked');
});
await check('paid account: works until the end of the paidUntil day, then falls back to the trial rules', () => {
  const created = rollout - 400 * day; // trial long over
  const at = (iso: string) => new Date(iso).getTime();
  const a = computeAccess({ accountCreatedAt: created, paidUntil: '2027-12-06', now: at('2027-12-06T20:00:00Z') });
  assert.deepEqual([a.allowed, a.reason, a.daysLeft, a.paidUntil], [true, 'paid', 1, '2027-12-06']);
  assert.equal(computeAccess({ accountCreatedAt: created, paidUntil: '2027-12-06', now: at('2027-06-06T00:00:00Z') }).daysLeft, 184);
  const over = computeAccess({ accountCreatedAt: created, paidUntil: '2027-12-06', now: at('2027-12-07T00:00:01Z') });
  assert.deepEqual([over.allowed, over.reason, over.paidUntil], [false, 'expired', '2027-12-06']);
});
await check('a paidUntil that is not a real date is ignored (no free access by typing anything)', () => {
  for (const bad of ['', 'forever', '2027-13-45', '2027/12/06', '12-06-2027', null, undefined]) {
    assert.ok(Number.isNaN(paidUntilEnd(bad)), String(bad));
    assert.equal(computeAccess({ accountCreatedAt: rollout - 400 * day, paidUntil: bad, now: rollout + 900 * day }).allowed, false, String(bad));
  }
});
await check('a PIN unlock still wins, and paid time does not shorten a running trial', () => {
  assert.equal(computeAccess({ accountCreatedAt: rollout, now: rollout + 900 * day, unlocked: true, paidUntil: '2020-01-01' }).reason, 'unlocked');
  const fresh = new Date(TRIAL_ENDED_FOR_ACCOUNTS_BEFORE).getTime() + 1000;
  assert.equal(computeAccess({ accountCreatedAt: fresh, now: fresh + day, paidUntil: '2020-01-01' }).reason, 'trial');
});
await check('PIN: matches only its own fingerprint', async () => {
  const h = await sha256Hex('4827');
  const asked: string[] = [];
  const registered = async (hash: string) => (asked.push(hash), hash === h);
  assert.equal(await isAccessPinValid('4827', registered), true);
  assert.equal(await isAccessPinValid(' 4827 ', registered), true);
  assert.equal(await isAccessPinValid('4828', registered), false);
  assert.equal(await isAccessPinValid('', registered), false);
  assert.equal(await isAccessPinValid('   ', registered), false);
  // Only the fingerprint is ever sent to the database, never the PIN itself, and an empty PIN asks nothing.
  assert.equal(asked.length, 3);
  assert.ok(asked.every((x) => /^[0-9a-f]{64}$/.test(x) && x !== '4827'));
  // A database that cannot answer must not unlock anyone.
  await assert.rejects(isAccessPinValid('4827', async () => { throw new Error('offline'); }));
});
await check('plan prices read as whole rupees', () => {
  assert.equal(formatPlanPrice(12000), 'PKR 12,000');
  assert.equal(formatPlanPrice(60000), 'PKR 60,000');
});
console.log(`${n} passed`);
