// Who may give what to a team member. The same rules as firestore.rules (mayManageTeam and the members and
// businessInvites matches); the callable functions bypass those rules, so they are repeated here.

const PERMISSION_KEYS = [
  'manageBusiness', 'manageTeam', 'viewAccounts', 'manageAccounts',
  'manageCustomers', 'manageSuppliers', 'viewInventory', 'manageInventory',
  'viewInvoices', 'createInvoices', 'approveInvoices', 'deleteInvoices',
  'recordPayments', 'manageExpenses', 'postJournals', 'viewReports',
  'viewAuditLogs', 'exportBackup',
];

interface Member {
  role?: string;
  status?: string;
  permissions?: Record<string, unknown>;
}

/** The owner named on the business: ownerId, or userId on old records without one. */
export function isDirectOwner(businessId: string, uid: string, business: { ownerId?: unknown; userId?: unknown }): boolean {
  return uid === businessId || uid === (business.ownerId ?? business.userId);
}

/** Why a member may not be invited or changed this way; null when it is allowed. */
export function teamChangeError(change: {
  directOwner: boolean;
  /** The signed-in person's own membership. */
  actor: Member | null;
  role: string;
  permissions: unknown;
  /** The member being changed; null for an invitation. */
  existing: Member | null;
  status: 'active' | 'suspended';
}): string | null {
  const { directOwner, actor, role, existing, status } = change;
  const map = change.permissions as Record<string, unknown>;
  if (
    !map ||
    typeof map !== 'object' ||
    Array.isArray(map) ||
    Object.entries(map).some(([key, value]) => !PERMISSION_KEYS.includes(key) || typeof value !== 'boolean')
  ) {
    return 'The list of permissions is not valid.';
  }
  if (role === 'Owner' || existing?.role === 'Owner') return 'The Owner role cannot be given or changed here.';
  if ((role === 'Admin' || existing?.role === 'Admin') && !directOwner) return 'Only the Business Owner can add or change Admins.';
  if (directOwner) return null;
  if (!actor || actor.status !== 'active') return 'Membership is suspended or inactive.';
  if (actor.role === 'Owner' || actor.role === 'Admin') return null;
  if (actor.permissions?.manageTeam !== true) return 'Missing permission: manageTeam';
  // Only newly given permissions count. Reactivating a suspended member gives all of them again.
  const had = existing && !(existing.status !== 'active' && status === 'active') ? existing.permissions || {} : {};
  const extra = PERMISSION_KEYS.some((key) => map[key] === true && had[key] !== true && actor.permissions?.[key] !== true);
  return extra ? 'You cannot give a permission that you do not have yourself.' : null;
}
