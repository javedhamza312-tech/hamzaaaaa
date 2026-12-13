import * as admin from 'firebase-admin';
import { onCall, HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { isDirectOwner, teamChangeError } from './teamRules';

if (!admin.apps.length) {
  admin.initializeApp();
}

const DATABASE_ID = 'ai-studio-bfa43aec-0b62-4e0a-abc4-c7cab306998d';
const db = admin.firestore();
try {
  db.settings({ databaseId: DATABASE_ID });
} catch {
  // ignore if already configured
}

const VALID_ROLES = [
  'Owner',
  'Admin',
  'Manager',
  'Accountant',
  'Salesperson',
  'Cashier',
  'Inventory Manager',
  'Viewer',
  'Custom Role',
] as const;

type BusinessRole = (typeof VALID_ROLES)[number];

interface MemberData {
  uid: string;
  businessId: string;
  role: BusinessRole;
  status: 'active' | 'invited' | 'suspended';
  permissions: Record<string, boolean>;
}

function requireVerifiedAuth(request: CallableRequest<unknown>): {
  uid: string;
  email: string;
  name: string;
} {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }
  if (!request.auth.token.email_verified) {
    throw new HttpsError('permission-denied', 'Email verification is required.');
  }
  return {
    uid: request.auth.uid,
    email: String(request.auth.token.email || '').toLowerCase(),
    name: String(request.auth.token.name || request.auth.token.email || 'User'),
  };
}

function safeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

async function assertBusinessPermission(
  businessId: string,
  uid: string,
  permissionKey: string
): Promise<{ isOwner: boolean; member: MemberData | null }> {
  const bizSnap = await db.doc(`businesses/${businessId}`).get();
  if (!bizSnap.exists) {
    throw new HttpsError('not-found', 'Business not found.');
  }
  const bizData = bizSnap.data() || {};
  const memberSnap = await db.doc(`businesses/${businessId}/members/${uid}`).get();

  if (memberSnap.exists) {
    const member = memberSnap.data() as MemberData;
    if (member.status !== 'active') {
      throw new HttpsError('permission-denied', 'Membership is suspended or inactive.');
    }
    if (member.role === 'Owner') {
      return { isOwner: true, member };
    }
    if (member.role === 'Admin' || member.permissions?.[permissionKey] === true) {
      return { isOwner: false, member };
    }
    throw new HttpsError('permission-denied', `Missing permission: ${permissionKey}`);
  }

  // Legacy single-owner fallback before migration
  if (bizData.ownerId === uid || bizData.userId === uid) {
    return { isOwner: true, member: null };
  }

  throw new HttpsError('permission-denied', 'You are not an active member of this business.');
}

export const createBusiness = onCall({ enforceAppCheck: false }, async (request) => {
  const actor = requireVerifiedAuth(request);
  const data = (request.data || {}) as Record<string, unknown>;
  const businessName = String(data.businessName || '').trim().slice(0, 120);
  if (!businessName) {
    throw new HttpsError('invalid-argument', 'Business Name is required.');
  }

  const businessId = safeId('biz');
  const currency = String(data.currency || 'PKR').trim().slice(0, 10) || 'PKR';
  const country = String(data.country || 'Pakistan').trim().slice(0, 80) || 'Pakistan';
  const timeZone = String(data.timeZone || 'Asia/Karachi').trim().slice(0, 60) || 'Asia/Karachi';
  const language = data.language === 'ur' ? 'ur' : 'en';
  const now = admin.firestore.FieldValue.serverTimestamp();

  const batch = db.batch();
  batch.set(db.doc(`businesses/${businessId}`), {
    businessId,
    ownerId: actor.uid,
    userId: actor.uid,
    businessName,
    ownerName: actor.name.slice(0, 100),
    businessLogo: String(data.businessLogo || '').slice(0, 1200),
    email: String(data.email || actor.email).slice(0, 150),
    phone: String(data.phone || '').slice(0, 30),
    address: String(data.address || '').slice(0, 250),
    city: String(data.city || '').slice(0, 60),
    country,
    currency,
    timeZone,
    language,
    financialYearStart: String(data.financialYearStart || `${new Date().getFullYear()}-07-01`).slice(0, 10),
    financialYearEnd: String(data.financialYearEnd || `${new Date().getFullYear() + 1}-06-30`).slice(0, 10),
    taxProfile: {
      isTaxRegistered: Boolean(data.ntn),
      taxSystem: String(data.taxSystem || 'GST').slice(0, 40),
    },
    registrationDetails: {
      registrationType: String(data.registrationType || 'Sole Proprietorship').slice(0, 60),
      registrationNumber: String(data.registrationNumber || '').slice(0, 60),
    },
    prefixes: {
      sales: 'INV-',
      purchase: 'PUR-',
      receipt: 'REC-',
      payment: 'PAY-',
      journal: 'JRN-',
      contra: 'CNT-',
      sales_return: 'SR-',
      purchase_return: 'PR-',
      credit_note: 'CN-',
      debit_note: 'DN-',
      proforma: 'PI-',
      quotation: 'QUO-',
      estimate: 'EST-',
      delivery_challan: 'DC-',
      recurring: 'REC-',
    },
    sequences: {
      sales: 1,
      purchase: 1,
      receipt: 1,
      payment: 1,
      journal: 1,
      contra: 1,
      sales_return: 1,
      purchase_return: 1,
      credit_note: 1,
      debit_note: 1,
      proforma: 1,
      quotation: 1,
      estimate: 1,
      delivery_challan: 1,
      recurring: 1,
    },
    initialized: true,
    migrationVersion: 2,
    createdAt: now,
    updatedAt: now,
  });

  const ownerPerms = {
    manageBusiness: true,
    manageTeam: true,
    viewAccounts: true,
    manageAccounts: true,
    manageCustomers: true,
    manageSuppliers: true,
    viewInventory: true,
    manageInventory: true,
    viewInvoices: true,
    createInvoices: true,
    approveInvoices: true,
    deleteInvoices: true,
    recordPayments: true,
    manageExpenses: true,
    postJournals: true,
    viewReports: true,
    viewAuditLogs: true,
    exportBackup: true,
  };

  batch.set(db.doc(`businesses/${businessId}/members/${actor.uid}`), {
    uid: actor.uid,
    businessId,
    userId: actor.uid,
    email: actor.email,
    displayName: actor.name.slice(0, 120),
    role: 'Owner',
    permissions: ownerPerms,
    status: 'active',
    invitedBy: actor.uid,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(db.doc(`users/${actor.uid}/businessMemberships/${businessId}`), {
    businessId,
    userId: actor.uid,
    businessName,
    ownerId: actor.uid,
    role: 'Owner',
    status: 'active',
    currency,
    country,
    joinedAt: now,
    updatedAt: now,
  });

  batch.set(
    db.doc(`users/${actor.uid}`),
    {
      uid: actor.uid,
      activeBusinessId: businessId,
      updatedAt: now,
    },
    { merge: true }
  );

  const logId = safeId('log');
  batch.set(db.doc(`businesses/${businessId}/auditLogs/${logId}`), {
    id: logId,
    userId: actor.uid,
    businessId,
    action: 'CREATE_BUSINESS',
    entityType: 'BusinessProfile',
    entityId: businessId,
    summary: `Created business ${businessName} (${currency})`.slice(0, 300),
    createdAt: now,
  });

  await batch.commit();
  return { businessId, businessName };
});

export const inviteBusinessMember = onCall({ enforceAppCheck: false }, async (request) => {
  const actor = requireVerifiedAuth(request);
  const data = (request.data || {}) as Record<string, unknown>;
  const businessId = String(data.businessId || '').trim();
  const inviteeEmail = String(data.inviteeEmail || '').trim().toLowerCase();
  const role = String(data.role || 'Salesperson') as BusinessRole;

  if (!businessId || !inviteeEmail || !VALID_ROLES.includes(role)) {
    throw new HttpsError('invalid-argument', 'Valid businessId, inviteeEmail, and role are required.');
  }
  if (role === 'Owner') {
    throw new HttpsError('permission-denied', 'Cannot invite another Owner directly.');
  }

  const { member } = await assertBusinessPermission(businessId, actor.uid, 'manageTeam');

  const bizSnap = await db.doc(`businesses/${businessId}`).get();
  const biz = bizSnap.data() || {};
  const permissions = data.permissions || {};
  const refused = teamChangeError({
    directOwner: isDirectOwner(businessId, actor.uid, biz),
    actor: member,
    role,
    permissions,
    existing: null,
    status: 'active',
  });
  if (refused) {
    throw new HttpsError('permission-denied', refused);
  }
  const inviteId = safeId('inv');
  const now = admin.firestore.FieldValue.serverTimestamp();

  const batch = db.batch();
  batch.set(db.doc(`businessInvites/${inviteId}`), {
    id: inviteId,
    businessId,
    businessName: String(biz.businessName || 'Business').slice(0, 120),
    ownerId: String(biz.ownerId || biz.userId || businessId),
    inviteeEmail: inviteeEmail.slice(0, 150),
    inviteeName: String(data.inviteeName || '').slice(0, 120),
    role,
    customRoleName: String(data.customRoleName || '').slice(0, 60),
    permissions,
    status: 'pending',
    invitedBy: actor.uid,
    invitedByName: actor.name.slice(0, 120),
    createdAt: now,
    updatedAt: now,
  });

  const logId = safeId('log');
  batch.set(db.doc(`businesses/${businessId}/auditLogs/${logId}`), {
    id: logId,
    userId: actor.uid,
    businessId,
    action: 'INVITE_MEMBER',
    entityType: 'BusinessInvitation',
    entityId: inviteId,
    summary: `Invited ${inviteeEmail} as ${role}`.slice(0, 300),
    createdAt: now,
  });

  await batch.commit();
  return { inviteId, status: 'pending' };
});

export const acceptBusinessInvitation = onCall({ enforceAppCheck: false }, async (request) => {
  const actor = requireVerifiedAuth(request);
  const data = (request.data || {}) as Record<string, unknown>;
  const inviteId = String(data.inviteId || '').trim();
  if (!inviteId) {
    throw new HttpsError('invalid-argument', 'inviteId is required.');
  }

  const inviteRef = db.doc(`businessInvites/${inviteId}`);
  const inviteSnap = await inviteRef.get();
  if (!inviteSnap.exists) {
    throw new HttpsError('not-found', 'Invitation not found.');
  }
  const invite = inviteSnap.data() || {};
  if (invite.status !== 'pending') {
    throw new HttpsError('failed-precondition', 'Invitation is no longer pending.');
  }
  if (String(invite.inviteeEmail || '').toLowerCase() !== actor.email) {
    throw new HttpsError('permission-denied', 'Invitation email does not match signed-in account.');
  }

  const businessId = String(invite.businessId);
  const bizSnap = await db.doc(`businesses/${businessId}`).get();
  if (!bizSnap.exists) {
    throw new HttpsError('not-found', 'Target business no longer exists.');
  }
  const biz = bizSnap.data() || {};
  const now = admin.firestore.FieldValue.serverTimestamp();

  const batch = db.batch();
  batch.set(db.doc(`businesses/${businessId}/members/${actor.uid}`), {
    uid: actor.uid,
    businessId,
    userId: actor.uid,
    email: actor.email,
    displayName: actor.name.slice(0, 120),
    role: invite.role,
    customRoleName: invite.customRoleName || '',
    permissions: invite.permissions || {},
    status: 'active',
    invitedBy: invite.invitedBy,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(db.doc(`users/${actor.uid}/businessMemberships/${businessId}`), {
    businessId,
    userId: actor.uid,
    businessName: String(biz.businessName || invite.businessName || 'Business').slice(0, 120),
    ownerId: String(biz.ownerId || biz.userId || businessId),
    role: invite.role,
    customRoleName: invite.customRoleName || '',
    status: 'active',
    currency: String(biz.currency || 'PKR').slice(0, 10),
    country: String(biz.country || 'Pakistan').slice(0, 80),
    joinedAt: now,
    updatedAt: now,
  });

  batch.update(inviteRef, { status: 'accepted', updatedAt: now });

  const logId = safeId('log');
  batch.set(db.doc(`businesses/${businessId}/auditLogs/${logId}`), {
    id: logId,
    userId: actor.uid,
    businessId,
    action: 'ACCEPT_INVITE',
    entityType: 'BusinessMember',
    entityId: actor.uid,
    summary: `${actor.email} joined as ${invite.role}`.slice(0, 300),
    createdAt: now,
  });

  await batch.commit();
  return { businessId, role: invite.role };
});

export const updateMemberRole = onCall({ enforceAppCheck: false }, async (request) => {
  const actor = requireVerifiedAuth(request);
  const data = (request.data || {}) as Record<string, unknown>;
  const businessId = String(data.businessId || '').trim();
  const targetUid = String(data.targetUid || '').trim();
  const role = String(data.role || '') as BusinessRole;

  if (!businessId || !targetUid || !VALID_ROLES.includes(role)) {
    throw new HttpsError('invalid-argument', 'businessId, targetUid, and valid role are required.');
  }
  if (targetUid === actor.uid) {
    throw new HttpsError('permission-denied', 'Users cannot alter their own role or privileges.');
  }

  const { member } = await assertBusinessPermission(businessId, actor.uid, 'manageTeam');

  const memberRef = db.doc(`businesses/${businessId}/members/${targetUid}`);
  const memberSnap = await memberRef.get();
  if (!memberSnap.exists) {
    throw new HttpsError('not-found', 'Team member not found.');
  }
  const existingMember = memberSnap.data() || {};
  const bizSnap = await db.doc(`businesses/${businessId}`).get();
  const permissions = data.permissions || existingMember.permissions || {};
  const status = data.status === 'suspended' ? 'suspended' : 'active';
  const refused = teamChangeError({
    directOwner: isDirectOwner(businessId, actor.uid, bizSnap.data() || {}),
    actor: member,
    role,
    permissions,
    existing: existingMember,
    status,
  });
  if (refused) {
    throw new HttpsError('permission-denied', refused);
  }

  const now = admin.firestore.FieldValue.serverTimestamp();
  const batch = db.batch();
  batch.update(memberRef, {
    role,
    customRoleName: String(data.customRoleName || '').slice(0, 60),
    permissions,
    status,
    updatedAt: now,
  });

  batch.set(
    db.doc(`users/${targetUid}/businessMemberships/${businessId}`),
    {
      role,
      customRoleName: String(data.customRoleName || '').slice(0, 60),
      status,
      updatedAt: now,
    },
    { merge: true }
  );

  const logId = safeId('log');
  batch.set(db.doc(`businesses/${businessId}/auditLogs/${logId}`), {
    id: logId,
    userId: actor.uid,
    businessId,
    action: 'UPDATE_MEMBER_ROLE',
    entityType: 'BusinessMember',
    entityId: targetUid,
    summary: `Updated member ${targetUid} role to ${role}`.slice(0, 300),
    createdAt: now,
  });

  await batch.commit();
  return { ok: true };
});

export const approveVoucher = onCall({ enforceAppCheck: false }, async (request) => {
  const actor = requireVerifiedAuth(request);
  const data = (request.data || {}) as Record<string, unknown>;
  const businessId = String(data.businessId || '').trim();
  const voucherId = String(data.voucherId || '').trim();
  if (!businessId || !voucherId) {
    throw new HttpsError('invalid-argument', 'businessId and voucherId are required.');
  }

  await assertBusinessPermission(businessId, actor.uid, 'approveInvoices');
  const vRef = db.doc(`businesses/${businessId}/vouchers/${voucherId}`);
  const vSnap = await vRef.get();
  if (!vSnap.exists) {
    throw new HttpsError('not-found', 'Voucher not found.');
  }

  const v = vSnap.data() || {};
  if (v.status === 'cancelled') {
    throw new HttpsError('failed-precondition', 'Cancelled vouchers cannot be approved.');
  }

  const now = admin.firestore.FieldValue.serverTimestamp();
  const batch = db.batch();
  batch.update(vRef, {
    workflowStatus: 'approved',
    updatedAt: now,
  });

  const logId = safeId('log');
  batch.set(db.doc(`businesses/${businessId}/auditLogs/${logId}`), {
    id: logId,
    userId: actor.uid,
    businessId,
    action: 'APPROVE_VOUCHER',
    entityType: 'Voucher',
    entityId: voucherId,
    summary: `Approved voucher #${v.voucherNumber || voucherId}`.slice(0, 300),
    createdAt: now,
  });

  await batch.commit();
  return { voucherId, workflowStatus: 'approved' };
});

export const migrateLegacyBusiness = onCall({ enforceAppCheck: false }, async (request) => {
  const actor = requireVerifiedAuth(request);
  const data = (request.data || {}) as Record<string, unknown>;
  const businessId = String(data.businessId || actor.uid).trim();

  const { isOwner } = await assertBusinessPermission(businessId, actor.uid, 'exportBackup');
  if (!isOwner) {
    throw new HttpsError('permission-denied', 'Only the Business Owner can run server migration.');
  }

  const now = admin.firestore.FieldValue.serverTimestamp();
  const bizRef = db.doc(`businesses/${businessId}`);
  const bizSnap = await bizRef.get();
  if (!bizSnap.exists) {
    throw new HttpsError('not-found', 'Business document does not exist.');
  }
  const biz = bizSnap.data() || {};

  // Non-destructive backup manifest
  const counts: Record<string, number> = {};
  const subCols = [
    'accounts',
    'customers',
    'suppliers',
    'products',
    'vouchers',
    'payments',
    'journalEntries',
    'stockMovements',
  ];
  for (const col of subCols) {
    const snap = await db.collection(`businesses/${businessId}/${col}`).get();
    counts[col] = snap.size;
  }

  const backupId = safeId('bak');
  await db.doc(`businesses/${businessId}/backups/${backupId}`).set({
    id: backupId,
    userId: actor.uid,
    businessId,
    migrationVersion: 2,
    counts,
    notes: 'Pre-migration automated server snapshot manifest (non-destructive).',
    createdAt: now,
  });

  await bizRef.set(
    {
      businessId,
      ownerId: biz.ownerId || biz.userId || actor.uid,
      migrationVersion: 2,
      updatedAt: now,
    },
    { merge: true }
  );

  return { backupId, counts, migrationVersion: 2 };
});
