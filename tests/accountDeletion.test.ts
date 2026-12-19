/** Account deletion must cover every collection the rules allow under a business. */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const source = fs.readFileSync(new URL('../src/services/accountDeletion.ts', import.meta.url), 'utf8');
const list = source.slice(source.indexOf('BUSINESS_COLLECTIONS = ['), source.indexOf('] as const'));

const business = rules.slice(rules.indexOf('// 6. Multi-Business Tenant Root'));
const names = [...business.matchAll(/match \/([A-Za-z]+)\/\{[A-Za-z]+\} \{/g)].map((m) => m[1]).filter((n) => n !== 'businesses');
assert.ok(names.length > 30, `found only ${names.length} collections in the rules`);
for (const name of names) assert.ok(list.includes(`'${name}'`), `account deletion misses the "${name}" collection`);
console.log('account deletion: covers every business collection');
