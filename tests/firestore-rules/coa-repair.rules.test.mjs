import fs from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
// System account definitions are parsed from the app's single source of truth.
const coaSrc = fs.readFileSync(new URL('../../src/lib/chartOfAccounts.ts', import.meta.url), 'utf8');
const defs = [
  ...coaSrc.matchAll(
    /code: '(\w+)', id: '(\w+)', name: (['"])(.+?)\3, accountCode: '(\d+)', category: '([^']+)', openingType: '(\w+)', groupName: '([^']+)'/g
  ),
].map((m) => ({ code: m[1], id: m[2], name: m[4], accountCode: m[5], category: m[6], openingType: m[7], groupName: m[8] }));
if (defs.length !== 21) throw new Error(`Could not parse SYSTEM_ACCOUNT_DEFINITIONS (${defs.length})`);
const env = await initializeTestEnvironment({ projectId: 'demo-coabatch', firestore: { rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: Number(process.env.RULES_PORT || 8089) } });
await env.withSecurityRulesDisabled(async (ctx) => { const db = ctx.firestore();
  for (const b of ['biz_o', 'biz_m']) await setDoc(doc(db, 'businesses', b), { businessId: b, ownerId: 'owner_x', userId: 'owner_x', businessName: b, currency: 'PKR', language: 'en', initialized: true });
  await setDoc(doc(db, 'businesses/biz_m/members/admin_x'), { uid: 'admin_x', userId: 'admin_x', businessId: 'biz_m', role: 'Admin', status: 'active', permissions: {} });
  await setDoc(doc(db, 'businesses/biz_m/accounts/acc_cash_user'), { id: 'acc_cash_user', userId: 'owner_x', businessId: 'biz_m', name: 'Cash', category: 'Cash-in-hand', openingBalance: 1000, openingType: 'Dr', isSystem: false, systemCode: '', createdAt: new Date(), updatedAt: new Date() });
});
for (const [uid, biz, label] of [['owner_x', 'biz_o', 'owner: create all 21 system accounts + audit log in one transaction'], ['admin_x', 'biz_m', 'admin member: create 20 + link existing Cash + audit log in one transaction']]) {
  const db = env.authenticatedContext(uid, { email: `${uid}@t.dev`, email_verified: true }).firestore();
  const b = writeBatch(db);
  for (const d of defs) {
    if (biz === 'biz_m' && d.code === 'CASH_MAIN') continue;
    b.set(doc(db, 'businesses', biz, 'accounts', d.id), { id: d.id, userId: uid, businessId: biz, name: d.name, category: d.category, groupName: d.groupName, accountCode: d.accountCode, openingBalance: 0, openingType: d.openingType, phone: '', address: '', ntn: '', notes: '', isSystem: true, systemCode: d.code, isActive: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  }
  if (biz === 'biz_m') b.update(doc(db, 'businesses/biz_m/accounts/acc_cash_user'), { isSystem: true, systemCode: 'CASH_MAIN', accountCode: '1010', updatedAt: serverTimestamp() });
  b.set(doc(db, 'businesses', biz, 'auditLogs', 'log_coa'), { id: 'log_coa', userId: uid, businessId: biz, action: 'REPAIR_CHART_OF_ACCOUNTS', entityType: 'Account', entityId: biz, summary: 'Chart of accounts repaired.', createdAt: serverTimestamp() });
  try {
    await b.commit();
    console.log('PASS: ' + label);
  } catch (e) {
    console.error('FAIL: ' + label + ' ' + (/1000 expressions/.test(e.message) ? '[EXPRESSION LIMIT]' : String(e.message).slice(0, 200)));
    process.exitCode = 1;
  }
}
await env.cleanup();
