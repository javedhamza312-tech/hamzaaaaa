import assert from 'node:assert/strict';
import { claimDeviceSlot, normalizeDevices, getDeviceId, STALE_DAYS, type DeviceSlot, type DeviceStore } from '../src/lib/deviceLimit.ts';

const day = 86_400_000;
const now = Date.UTC(2027, 0, 10);
let n = 0;
const check = (name: string, fn: () => Promise<void> | void) => Promise.resolve(fn()).then(() => { n++; console.log('PASS', name); });
function fake(initial: DeviceSlot[], fail = false) {
  const slots = [...initial];
  const writes: string[] = [];
  const store: DeviceStore = {
    async list() { if (fail) throw new Error('offline'); return slots.map((s) => ({ ...s })); },
    async write(slot, deviceId) { writes.push(slot); const i = slots.findIndex((s) => s.slot === slot); const v = { slot, deviceId, lastSeen: now }; if (i >= 0) slots[i] = v; else slots.push(v); },
  };
  return { store, writes, slots };
}
const s = (slot: string, deviceId: string, ageDays = 0): DeviceSlot => ({ slot, deviceId, lastSeen: now - ageDays * day });

await check('devices value: missing/odd means 1, capped at 20', () => {
  for (const v of [undefined, null, 0, -3, 'x', NaN]) assert.equal(normalizeDevices(v), 1);
  assert.equal(normalizeDevices(2), 2);
  assert.equal(normalizeDevices('3'), 3);
  assert.equal(normalizeDevices(99), 20);
});
await check('first device takes slot1', async () => {
  const f = fake([]);
  assert.equal(await claimDeviceSlot(f.store, 'dev-aaaaaaaa', 1, now), 'ok');
  assert.deepEqual(f.writes, ['slot1']);
});
await check('second device on a 1-device plan is refused', async () => {
  const f = fake([s('slot1', 'dev-aaaaaaaa', 2)]);
  assert.equal(await claimDeviceSlot(f.store, 'dev-bbbbbbbb', 1, now), 'full');
  assert.deepEqual(f.writes, []);
});
await check('2-device plan: second device ok, third refused', async () => {
  const f = fake([s('slot1', 'dev-aaaaaaaa', 2)]);
  assert.equal(await claimDeviceSlot(f.store, 'dev-bbbbbbbb', 2, now), 'ok');
  assert.equal(await claimDeviceSlot(f.store, 'dev-cccccccc', 2, now), 'full');
});
await check('a device that already has a place is never refused, and is refreshed at most daily', async () => {
  const f = fake([s('slot1', 'dev-aaaaaaaa', 0.5)]);
  assert.equal(await claimDeviceSlot(f.store, 'dev-aaaaaaaa', 1, now), 'ok');
  assert.deepEqual(f.writes, []);
  const g = fake([s('slot1', 'dev-aaaaaaaa', 2)]);
  assert.equal(await claimDeviceSlot(g.store, 'dev-aaaaaaaa', 1, now), 'ok');
  assert.deepEqual(g.writes, ['slot1']);
});
await check('a place unused for 30+ days can be taken over; a recent one cannot', async () => {
  const f = fake([s('slot1', 'dev-aaaaaaaa', STALE_DAYS + 1)]);
  assert.equal(await claimDeviceSlot(f.store, 'dev-bbbbbbbb', 1, now), 'ok');
  assert.deepEqual(f.writes, ['slot1']);
  const g = fake([s('slot1', 'dev-aaaaaaaa', STALE_DAYS - 1)]);
  assert.equal(await claimDeviceSlot(g.store, 'dev-bbbbbbbb', 1, now), 'full');
});
await check('a lowered limit does not lock out a device that already holds a place', async () => {
  const f = fake([s('slot1', 'dev-aaaaaaaa', 1), s('slot2', 'dev-bbbbbbbb', 1)]);
  assert.equal(await claimDeviceSlot(f.store, 'dev-bbbbbbbb', 1, now), 'ok');
});
await check('no internet or a refusal never locks anyone out', async () => {
  assert.equal(await claimDeviceSlot(fake([], true).store, 'dev-aaaaaaaa', 1, now), 'unknown');
});
await check('device id is random, long enough and kept', () => {
  const mem = new Map<string, string>();
  const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const a = getDeviceId(st);
  assert.ok(a.length >= 8 && a.length <= 64);
  assert.equal(getDeviceId(st), a);
});

await check('two devices racing for the last place: the loser is told "full", not let in', async () => {
  let taken = false;
  const slots: DeviceSlot[] = [];
  const store: DeviceStore = {
    async list() { if (taken) return [{ slot: 'slot1', deviceId: 'dev-winner-1', lastSeen: now }]; return slots; },
    async write() { taken = true; throw Object.assign(new Error('denied'), { code: 'permission-denied' }); },
  };
  assert.equal(await claimDeviceSlot(store, 'dev-loser-22', 1, now), 'full');
});
console.log(`${n} passed`);
