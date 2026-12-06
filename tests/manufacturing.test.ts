/**
 * Manufacturing Journal arithmetic.
 * Run: npx tsx tests/manufacturing.test.ts
 */
import assert from 'node:assert/strict';
import { averageCost, computeManufacturing, nextManufacturingNumber } from '../src/lib/manufacturing';
import type { Voucher } from '../src/types/accounting';

const line = (productId: string, quantity: number, rate = 0) => ({ productId, quantity, rate });

// The journal from the Book Keeper screenshot.
const materials = [
  line('cotton', 8500, 53),
  line('nonwoven', 6500, 48.42),
  line('fabric', 1881, 1089),
  line('lace', 600, 650),
  line('yarn', 100, 990),
  line('bardana', 80, 200),
];
const mats = computeManufacturing(materials, [{ productId: 'mat', quantity: 3000 }], []);
assert.equal(mats.componentsCost, 3318639);
assert.equal(mats.totalCost, 3318639);
assert.equal(mats.produced[0].value, 3318639);
assert.equal(mats.produced[0].unitCost, 1106.213);

// Expenses are part of the cost of what is produced.
const withLabour = computeManufacturing([line('a', 10, 5)], [{ productId: 'p', quantity: 4 }], [{ amount: 30 }]);
assert.equal(withLabour.totalCost, 80);
assert.equal(withLabour.produced[0].unitCost, 20);

// Several outputs share by quantity, and nothing is lost to rounding.
const shared = computeManufacturing(
  [line('a', 1, 100)],
  [
    { productId: 'x', quantity: 1 },
    { productId: 'y', quantity: 1 },
    { productId: 'z', quantity: 1 },
  ],
  []
);
assert.deepEqual(shared.produced.map((p) => p.value), [33.33, 33.33, 33.34]);

// A typed rate is kept; the other output takes the rest.
const typed = computeManufacturing(
  [line('a', 1, 100)],
  [
    { productId: 'x', quantity: 2, rate: 10 },
    { productId: 'y', quantity: 4 },
  ],
  []
);
assert.deepEqual(typed.produced.map((p) => p.value), [20, 80]);

assert.throws(() => computeManufacturing([], [{ productId: 'p', quantity: 1 }], []), /consumed/);
assert.throws(() => computeManufacturing([line('a', 1, 1)], [], []), /produced/);
assert.throws(() => computeManufacturing([line('a', 0, 1)], [{ productId: 'p', quantity: 1 }], []), /quantity/);
assert.throws(() => computeManufacturing([line('', 1, 1)], [{ productId: 'p', quantity: 1 }], []), /Select/);
assert.throws(() => computeManufacturing([line('a', 1, -1)], [{ productId: 'p', quantity: 1 }], []), /negative/);
assert.throws(() => computeManufacturing([line('a', 1, 1)], [{ productId: 'a', quantity: 1 }], []), /both/);
assert.throws(() => computeManufacturing([line('a', 1, 1)], [{ productId: 'p', quantity: 1 }], [{ amount: 0 }]), /expense/);
// Every rate typed: they only decide how the real cost is shared. Making goods never creates profit or loss.
const gain = computeManufacturing(
  [line('a', 1, 100)],
  [
    { productId: 'x', quantity: 1, rate: 90 },
    { productId: 'y', quantity: 1, rate: 90 },
  ],
  []
);
assert.equal(gain.difference, 0);
assert.deepEqual(gain.produced.map((p) => p.value), [50, 50]);
const uneven = computeManufacturing([line('a', 1, 100)], [{ productId: 'x', quantity: 1, rate: 30 }, { productId: 'y', quantity: 1, rate: 10 }], []);
assert.deepEqual(uneven.produced.map((p) => p.value), [75, 25]);
const noRates = computeManufacturing([line('a', 1, 100)], [{ productId: 'x', quantity: 1, rate: 0 }, { productId: 'y', quantity: 3, rate: 0 }], []);
assert.deepEqual(noRates.produced.map((p) => p.value), [25, 75]);
const own = computeManufacturing([line('a', 1, 100)], [{ productId: 'p', quantity: 4, rate: 20 }], []);
assert.deepEqual([own.produced[0].value, own.produced[0].unitCost, own.difference], [100, 25, 0]);
assert.equal(computeManufacturing([line('a', 1, 100)], [{ productId: 'p', quantity: 4 }], []).difference, 0);
// With one rate left empty, the typed ones cannot exceed the cost.
assert.throws(
  () =>
    computeManufacturing(
      [line('a', 1, 100)],
      [
        { productId: 'x', quantity: 1, rate: 150 },
        { productId: 'y', quantity: 1 },
      ],
      []
    ),
  /more than the total cost/
);
// A rounded rate is not treated as a gain or loss.
assert.equal(mats.difference, 0);
assert.equal(computeManufacturing(materials, [{ productId: 'mat', quantity: 3000, rate: 1106.21 }], []).difference, 0);

// Weighted average, and taking the same stock back restores the earlier cost.
const after = averageCost(10, 100, 10, 200);
assert.equal(after, 150);
assert.equal(averageCost(20, after, -10, 200), 100);
assert.equal(averageCost(-5, 100, 10, 200), 200);
assert.equal(averageCost(10, 100, -10, 100), 100);

const journal = (voucherNumber: string) => ({ voucherNumber, convertedFromType: 'manufacturing' }) as Voucher;
assert.equal(nextManufacturingNumber([]), 'MFG1');
assert.equal(nextManufacturingNumber([journal('MFG178'), journal('MFG9')]), 'MFG179');
assert.equal(nextManufacturingNumber([journal('M-007'), { voucherNumber: 'INV900' } as Voucher]), 'M-008');

console.log('manufacturing: all tests passed');
