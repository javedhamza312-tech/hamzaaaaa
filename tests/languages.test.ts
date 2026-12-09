import fs from 'node:fs';
import assert from 'node:assert';
import { translateText } from '../src/lib/autoTranslate';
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
console.log('languages: all checks passed');
