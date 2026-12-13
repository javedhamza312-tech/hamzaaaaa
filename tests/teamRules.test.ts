/** The team rules the callable functions enforce (mirror of firestore.rules). Run: npx tsx tests/teamRules.test.ts */
import assert from 'node:assert/strict';
import { isDirectOwner, teamChangeError } from '../functions/src/teamRules.ts';

const actor = { role: 'Manager', status: 'active', permissions: { manageTeam: true, createInvoices: true } };
const invite = (over: Partial<Parameters<typeof teamChangeError>[0]>) =>
  teamChangeError({ directOwner: false, actor, role: 'Cashier', permissions: { createInvoices: true }, existing: null, status: 'active', ...over });

assert.equal(invite({}), null);
assert.match(invite({ permissions: { deleteInvoices: true } })!, /do not have yourself/);
assert.match(invite({ permissions: { everything: true } })!, /not valid/);
assert.match(invite({ role: 'Admin' })!, /Only the Business Owner/);
assert.match(invite({ role: 'Owner', directOwner: true })!, /Owner role/);
const admin = { role: 'Admin', status: 'active', permissions: {} };
assert.match(invite({ actor: admin, existing: admin, role: 'Viewer', permissions: {} })!, /Only the Business Owner/);
assert.equal(invite({ directOwner: true, existing: admin, role: 'Viewer' }), null);
// Permissions the member already has may stay, but not come back through reactivation by someone without them.
const member = { role: 'Cashier', status: 'active', permissions: { deleteInvoices: true } };
assert.equal(invite({ existing: member, permissions: member.permissions }), null);
assert.equal(invite({ existing: member, permissions: member.permissions, status: 'suspended' }), null);
assert.match(invite({ existing: { ...member, status: 'suspended' }, permissions: member.permissions })!, /do not have yourself/);
assert.equal(isDirectOwner('biz_1', 'u1', { userId: 'u1' }), true);
assert.equal(isDirectOwner('biz_1', 'u2', { ownerId: 'u1', userId: 'u2' }), false);
console.log('All team rule checks passed.');
