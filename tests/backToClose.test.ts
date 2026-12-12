import assert from 'node:assert/strict';
import { test } from 'node:test';

// A small stand-in for the browser's history: "back" arrives later, as a popstate, like the real one.
const entries: unknown[] = [null];
let index = 0;
const window_ = Object.assign(new EventTarget(), {
  history: {
    get state() {
      return entries[index];
    },
    pushState(state: unknown) {
      entries.splice(++index, entries.length, state);
    },
    back() {
      setImmediate(() => {
        if (index === 0) return;
        index--;
        window_.dispatchEvent(new Event('popstate'));
      });
    },
  },
});
Object.assign(globalThis, { window: window_ });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('back closes only the newest screen, and closing leaves no extra history entry', async () => {
  const { openBackScreen, hasOpenScreen } = await import('../src/lib/useBackToClose');
  const closed: string[] = [];
  const open = (name: string) => {
    const done: () => void = openBackScreen(() => {
      closed.push(name);
      done();
    });
    return done;
  };
  const form = open('form');
  open('popup');
  window_.history.back();
  await settle();
  assert.deepEqual(closed, ['popup']);
  assert.equal(index, 1);
  window_.history.back();
  await settle();
  assert.deepEqual(closed, ['popup', 'form']);
  assert.equal(index, 0);
  assert.equal(hasOpenScreen(), false);
  form();

  // One screen replaces another in the same step (a menu item opening a form).
  const menu = open('menu');
  menu();
  const next = open('next');
  await settle();
  assert.equal(index, 1);
  next();
  await settle();
  assert.equal(index, 0);

  // A screen and its pop-up closed together (lower one first) leave nothing behind.
  const lower = open('lower');
  const upper = open('upper');
  lower();
  upper();
  await settle();
  assert.equal(index, 0);

  // A question opened by a menu item before the menu is gone.
  const list = open('list');
  const question = open('question');
  list();
  question();
  await settle();
  assert.equal(index, 0);
});
