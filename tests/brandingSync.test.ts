import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyCloudBranding,
  brandingToUpload,
  getBusinessLogo,
  setBusinessLogo,
} from '../src/lib/brandingStorage';

const store = new Map<string, string>();
Object.assign(globalThis, {
  window: new EventTarget(),
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
});

test('a logo saved before syncing is uploaded only where the business has none', () => {
  store.clear();
  store.set('hisabpro_biz_logo_b', 'old');
  assert.deepEqual(brandingToUpload('b', {}), { logo: 'old', logoAt: 0 });
  assert.equal(brandingToUpload('b', { logo: 'newer', logoAt: 5 }), null);
  assert.equal(brandingToUpload('b', { logo: 'other', logoAt: 0 }), null);
  applyCloudBranding('b', { logo: 'newer', logoAt: 5 });
  assert.equal(getBusinessLogo('b'), 'newer');
});

test('the newer change wins, including a removal', () => {
  store.clear();
  setBusinessLogo('b', 'mine');
  applyCloudBranding('b', { logo: 'older', logoAt: 1 });
  assert.equal(getBusinessLogo('b'), 'mine');
  assert.equal(brandingToUpload('b', { logo: 'older', logoAt: 1 })?.logo, 'mine');
  setBusinessLogo('b', '');
  assert.equal(brandingToUpload('b', { logo: 'mine', logoAt: 1 })?.logo, '');
  applyCloudBranding('b', { logo: 'later', logoAt: Date.now() + 1000 });
  assert.equal(getBusinessLogo('b'), 'later');
});
