import fs from 'node:fs';
import assert from 'node:assert';
import { SENTENCES, URDU, translateText } from '../src/lib/autoTranslate';
import { URDU_RECENT } from '../src/lib/urduDictionaryRecent';
import { LANGUAGE_CODES, isRtlLanguage, normalizeLanguage } from '../src/lib/languages';

const keys: string[] = JSON.parse(fs.readFileSync(new URL('../tests/languageKeys.json', import.meta.url), 'utf8'));
for (const code of LANGUAGE_CODES.filter((c) => c !== 'en' && c !== 'ur')) {
  const words = JSON.parse(fs.readFileSync(new URL(`../src/lib/lang/${code}.json`, import.meta.url), 'utf8')) as Record<string, string>;
  for (const k of keys) assert.ok(typeof words[k] === 'string' && words[k].trim(), `${code} is missing: ${k}`);
  assert.strictEqual(translateText('Save', words, false), words['Save']);
  assert.strictEqual(translateText('Text nobody translated', words, false), null);
  assert.ok(translateText('Customers (3)', words, false)?.endsWith('(3)') ?? true);
}
assert.strictEqual(normalizeLanguage('xx'), 'en');
assert.strictEqual(normalizeLanguage(undefined), 'en');
assert.strictEqual(normalizeLanguage('ar'), 'ar');
assert.ok(isRtlLanguage('ar') && isRtlLanguage('ur') && !isRtlLanguage('hi') && !isRtlLanguage('en'));
// Texts with a figure in them: every language has them, with the same blanks, and they are filled in.
const holes = (t: string) => (t.match(/\{\w+\}/g) || []).sort().join();
for (const code of LANGUAGE_CODES.filter((c) => c !== 'en')) {
  const words: Record<string, string> =
    code === 'ur' ? URDU : JSON.parse(fs.readFileSync(new URL(`../src/lib/lang/${code}.json`, import.meta.url), 'utf8'));
  for (const k of keys.filter((key) => /\{\w+\}/.test(key))) assert.strictEqual(holes(words[k] || ''), holes(k), `${code}: ${k}`);
  for (const s of SENTENCES) {
    assert.ok(words[s], `${code} is missing: ${s}`);
    const out = translateText(s.replace(/\{\w+\}/g, '7'), words, false);
    assert.strictEqual(out, words[s].replace(/\{\w+\}/g, '7'), `${code} not filled: ${s}`);
  }
}
// Every text of the newer screens has Urdu too.
for (const k of Object.keys(URDU_RECENT)) assert.ok(keys.includes(k) || k in URDU, k);
console.log('languages: all checks passed');
