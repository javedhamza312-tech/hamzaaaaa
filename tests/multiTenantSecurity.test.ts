import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_PERMISSION_KEYS,
  ROLE_PERMISSION_PRESETS,
  hasMemberPermission,
  normalizeRolePermissions,
} from '../src/lib/rbac.ts';
import {
  buildVoucherJournalLines,
  computeInventoryValuation,
  generateAgingReport,
  generateCashFlowStatement,
} from '../src/lib/accountingEngine.ts';
import {
  BUSINESS_ROLES,
  BusinessMember,
  Account,
  Product,
  StockMovement,
  JournalEntry,
  Voucher,
  addMoney,
} from '../src/types/accounting.ts';
import {
  buildStorageObjectPath,
  validateStorageUpload,
} from '../src/services/storageService.ts';

function runTest(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

const rootDir = process.cwd();
const firestoreRules = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
const storageRules = fs.readFileSync(path.join(rootDir, 'storage.rules'), 'utf8');
const blueprintRaw = fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8');
const blueprint = JSON.parse(blueprintRaw) as {
  entities: Record<string, unknown>;
  firestore: Record<string, unknown>;
};

// 1. RBAC Matrix Verification across all 8 Roles
runTest('RBAC covers all 8 required roles with 18 granular permissions', () => {
  assert.equal(BUSINESS_ROLES.length, 9);
  assert.equal(ALL_PERMISSION_KEYS.length, 18);
  for (const role of BUSINESS_ROLES) {
    const preset = ROLE_PERMISSION_PRESETS[role];
    assert.ok(preset, `Missing preset for role ${role}`);
    for (const key of ALL_PERMISSION_KEYS) {
      assert.equal(typeof preset[key], 'boolean', `Permission ${key} must be boolean on ${role}`);
    }
  }
});

runTest('Owner and Admin retain full administrative & accounting permissions', () => {
  for (const key of ALL_PERMISSION_KEYS) {
    assert.equal(ROLE_PERMISSION_PRESETS.Owner[key], true);
    assert.equal(ROLE_PERMISSION_PRESETS.Admin[key], true);
  }
});

runTest('Cashier & Salesperson cannot delete invoices, post journals, or manage team', () => {
  const makeMember = (role: BusinessMember['role'], status: BusinessMember['status'] = 'active'): BusinessMember => ({
    uid: 'user_staff',
    businessId: 'biz_1',
    userId: 'user_staff',
    email: 'staff@example.com',
    displayName: 'Staff User',
    role,
    permissions: ROLE_PERMISSION_PRESETS[role],
    status,
  });

  const cashier = makeMember('Cashier');
  assert.equal(hasMemberPermission(cashier, 'createInvoices'), true);
  assert.equal(hasMemberPermission(cashier, 'recordPayments'), true);
  assert.equal(hasMemberPermission(cashier, 'deleteInvoices'), false);
  assert.equal(hasMemberPermission(cashier, 'postJournals'), false);
  assert.equal(hasMemberPermission(cashier, 'manageTeam'), false);
  assert.equal(hasMemberPermission(cashier, 'manageBusiness'), false);

  const salesperson = makeMember('Salesperson');
  assert.equal(hasMemberPermission(salesperson, 'createInvoices'), true);
  assert.equal(hasMemberPermission(salesperson, 'manageCustomers'), true);
  assert.equal(hasMemberPermission(salesperson, 'approveInvoices'), false);
  assert.equal(hasMemberPermission(salesperson, 'deleteInvoices'), false);

  const invMgr = makeMember('Inventory Manager');
  assert.equal(hasMemberPermission(invMgr, 'manageInventory'), true);
  assert.equal(hasMemberPermission(invMgr, 'manageSuppliers'), true);
  assert.equal(hasMemberPermission(invMgr, 'createInvoices'), false);

  const viewer = makeMember('Viewer');
  assert.equal(hasMemberPermission(viewer, 'viewAccounts'), true);
  assert.equal(hasMemberPermission(viewer, 'viewReports'), true);
  assert.equal(hasMemberPermission(viewer, 'createInvoices'), false);
  assert.equal(hasMemberPermission(viewer, 'manageBusiness'), false);
  assert.equal(hasMemberPermission(viewer, 'manageInventory'), false);

  const suspended = makeMember('Admin', 'suspended');
  assert.equal(hasMemberPermission(suspended, 'viewInvoices'), false);
  assert.equal(hasMemberPermission(suspended, 'manageBusiness'), false);
});

runTest('Legacy workspace owner keeps full fallback permissions', () => {
  assert.equal(hasMemberPermission(null, 'manageBusiness', true), true);
  assert.equal(hasMemberPermission(null, 'exportBackup', true), true);
  assert.equal(hasMemberPermission(null, 'manageBusiness', false), false);
});

runTest('Custom Role permission overrides normalize safely', () => {
  const perms = normalizeRolePermissions('Custom Role', {
    viewReports: true,
    viewAuditLogs: true,
    deleteInvoices: false,
  });
  assert.equal(perms.viewReports, true);
  assert.equal(perms.viewAuditLogs, true);
  assert.equal(perms.deleteInvoices, false);
  assert.equal(perms.manageTeam, false);
});

// 2. Firestore Security Rules Hardening Checks
runTest('Firestore rules enforce default-deny, email verification, and self-escalation guard', () => {
  assert.match(firestoreRules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  // Writes need a verified email, or a phone (verified by OTP) or Facebook sign-in.
  assert.match(firestoreRules, /sign_in_provider in \['phone', 'facebook\.com'\]/);
  assert.match(firestoreRules, /token\.get\('email_verified', false\) == true/);
  // Invitations are matched by email, so they require a verified EMAIL (phone is not enough).
  assert.match(firestoreRules, /function hasVerifiedEmail\(\) \{\s*return isSignedIn\(\)\s*&& request\.auth\.token\.get\('email_verified', false\) == true/);
  assert.match(firestoreRules, /request\.auth\.uid != memberUid/);
  assert.match(firestoreRules, /existing\(\)\.role != 'Owner'/);
  assert.match(firestoreRules, /incoming\(\)\.role != 'Owner'/);
  assert.match(firestoreRules, /inviteeEmail == request\.auth\.token\.email\.lower\(\)/);
  assert.match(firestoreRules, /allow delete: if false;/);
});

runTest('Firestore rules preserve legacy /businesses/{uid} AND guard all multi-business collections', () => {
  const requiredMatches = [
    '/users/{uid}',
    '/businessMemberships/{businessId}',
    '/businessInvites/{inviteId}',
    '/businesses/{businessId}',
    '/members/{memberUid}',
    '/accounts/{accountId}',
    '/customers/{customerId}',
    '/suppliers/{supplierId}',
    '/warehouses/{warehouseId}',
    '/expenses/{expenseId}',
    '/taxProfiles/{taxProfileId}',
    '/salesOrders/{docId}',
    '/purchaseOrders/{docId}',
    '/vouchers/{voucherId}',
    '/payments/{paymentId}',
    '/journalEntries/{entryId}',
    '/stockMovements/{movementId}',
    '/auditLogs/{logId}',
    '/backups/{backupId}',
  ];
  for (const m of requiredMatches) {
    assert.ok(firestoreRules.includes(m), `Missing rules match block for ${m}`);
  }
});

// 3. Firebase Blueprint Synchronization Checks
runTest('firebase-blueprint.json includes all multi-business & accounting entities and paths', () => {
  const expectedEntities = [
    'UserProfile',
    'UserBusinessMembership',
    'BusinessMember',
    'BusinessInvitation',
    'BusinessProfile',
    'SupplierRecord',
    'WarehouseRecord',
    'ExpenseRecord',
    'TaxProfileRecord',
    'BackupSnapshotMeta',
  ];
  for (const entity of expectedEntities) {
    assert.ok(blueprint.entities[entity], `Missing blueprint entity: ${entity}`);
  }
  assert.ok(blueprint.firestore['/users/{uid}']);
  assert.ok(blueprint.firestore['/businesses/{businessId}/members/{uid}']);
  assert.ok(blueprint.firestore['/businesses/{businessId}/suppliers/{supplierId}']);
  assert.ok(blueprint.firestore['/businesses/{businessId}/warehouses/{warehouseId}']);
  assert.ok(blueprint.firestore['/businesses/{businessId}/expenses/{expenseId}']);
  assert.ok(blueprint.firestore['/businesses/{businessId}/taxProfiles/{taxProfileId}']);
});

// 4. Storage Rules & Path Isolation Checks
runTest('storage.rules enforces tenant paths, MIME restrictions, and size caps', () => {
  assert.match(storageRules, /match \/users\/\{uid\}\/avatar\/\{fileName\}/);
  assert.match(storageRules, /match \/businesses\/\{businessId\}\/logos\/\{fileName\}/);
  assert.match(storageRules, /match \/businesses\/\{businessId\}\/invoices\/\{invoiceId\}\/\{fileName\}/);
  assert.match(storageRules, /match \/businesses\/\{businessId\}\/customers\/\{customerId\}\/\{fileName\}/);
  assert.match(storageRules, /match \/businesses\/\{businessId\}\/suppliers\/\{supplierId\}\/\{fileName\}/);
  assert.match(storageRules, /match \/businesses\/\{businessId\}\/expenses\/\{expenseId\}\/\{fileName\}/);
  assert.match(storageRules, /allow read, write: if false;/);

  const avatarPath = buildStorageObjectPath({
    category: 'user_avatar',
    uid: 'u_123',
    fileName: 'me portrait.png',
  });
  assert.match(avatarPath, /^users\/u_123\/avatar\/f_.*_me_portrait\.png$/);

  const logoPath = buildStorageObjectPath({
    category: 'business_logo',
    businessId: 'biz_999',
    fileName: 'logo.webp',
  });
  assert.match(logoPath, /^businesses\/biz_999\/logos\/f_.*_logo\.webp$/);

  assert.throws(
    () =>
      validateStorageUpload('business_logo', new Blob(['bad'], { type: 'application/x-msdownload' })),
    /Only PNG, JPG, or WebP/
  );
  assert.throws(
    () => validateStorageUpload('expense_receipt', new Blob([], { type: 'application/pdf' })),
    /empty/
  );
});

// 5. Double-Entry Ledger Engine Regression Check
runTest('Double-entry voucher lines remain strictly balanced (Debit == Credit)', () => {
  const accounts: Account[] = [
    {
      id: 'cust_1',
      userId: 'u_1',
      name: 'Ahmed Store',
      category: 'Customers',
      openingBalance: 0,
      openingType: 'Dr',
      isSystem: false,
    },
    {
      id: 'sys_sales_main',
      userId: 'u_1',
      name: 'Sales Account',
      category: 'Income Accounts',
      openingBalance: 0,
      openingType: 'Cr',
      systemCode: 'SALES_MAIN',
      isSystem: true,
    },
    {
      id: 'sys_cash_main',
      userId: 'u_1',
      name: 'Cash-in-Hand',
      category: 'Cash-in-hand',
      openingBalance: 0,
      openingType: 'Dr',
      systemCode: 'CASH_MAIN',
      isSystem: true,
    },
    {
      id: 'sys_tax_payable',
      userId: 'u_1',
      name: 'GST / Tax Account',
      category: 'Liabilities',
      openingBalance: 0,
      openingType: 'Cr',
      systemCode: 'TAX_PAYABLE',
      isSystem: true,
    },
    {
      id: 'sys_purchase_main',
      userId: 'u_1',
      name: 'Purchases Account',
      category: 'Expense Accounts',
      openingBalance: 0,
      openingType: 'Dr',
      systemCode: 'PURCHASE_MAIN',
      isSystem: true,
    },
    {
      id: 'sys_disc_allowed',
      userId: 'u_1',
      name: 'Discount Allowed',
      category: 'Expense Accounts',
      openingBalance: 0,
      openingType: 'Dr',
      systemCode: 'DISCOUNT_ALLOWED',
      isSystem: true,
    },
    {
      id: 'sys_disc_received',
      userId: 'u_1',
      name: 'Discount Received',
      category: 'Income Accounts',
      openingBalance: 0,
      openingType: 'Cr',
      systemCode: 'DISCOUNT_RECEIVED',
      isSystem: true,
    },
    {
      id: 'sys_other_charges',
      userId: 'u_1',
      name: 'Other Charges',
      category: 'Income Accounts',
      openingBalance: 0,
      openingType: 'Cr',
      systemCode: 'OTHER_CHARGES',
      isSystem: true,
    },
  ];

  const lines = buildVoucherJournalLines({
    voucherType: 'sales',
    partyAccount: accounts[0],
    primaryAccount: accounts[1],
    paymentAccount: accounts[2],
    accounts,
    subtotal: 1000,
    discountAmount: 50,
    taxAmount: 171,
    otherCharges: 29,
    grandTotal: 1150,
    paidAmount: 500,
    narration: 'Test Multi-Business Invoice',
  });

  const totalDr = Math.round(lines.reduce((s, l) => s + l.debit, 0) * 100) / 100;
  const totalCr = Math.round(lines.reduce((s, l) => s + l.credit, 0) * 100) / 100;
  assert.equal(totalDr, totalCr);
  assert.ok(totalDr > 0);
});

runTest('Integer minor-unit math prevents float drift and computes FIFO, Cash Flow, and Aging accurately', () => {
  assert.equal(addMoney(0.1, 0.2), 0.3);

  const products: Product[] = [
    {
      id: 'p1',
      userId: 'u_1',
      name: 'Widget A',
      unit: 'Pcs',
      purchaseRate: 15,
      saleRate: 25,
      openingStock: 10,
      currentStock: 12,
      minStock: 2,
      valuationMethod: 'fifo',
    },
  ];
  const movements: StockMovement[] = [
    {
      id: 'm1',
      userId: 'u_1',
      productId: 'p1',
      productName: 'Widget A',
      movementType: 'purchase',
      quantity: 10,
      rate: 20,
      date: '2026-11-02',
    },
    {
      id: 'm2',
      userId: 'u_1',
      productId: 'p1',
      productName: 'Widget A',
      movementType: 'sale',
      quantity: 8,
      rate: 25,
      date: '2026-11-05',
    },
  ];
  // Opening 10 @ 15 + Purchase 10 @ 20 - Sold 8 (from 10@15 layer) = 2@15 + 10@20 = 30 + 200 = 230
  const val = computeInventoryValuation(products, movements, 'fifo');
  assert.equal(val.totalFifoValue, 230);

  const cashAcc: Account = {
    id: 'sys_cash_main',
    userId: 'u_1',
    name: 'Cash',
    category: 'Cash-in-hand',
    openingBalance: 1000,
    openingType: 'Dr',
    isSystem: true,
    systemCode: 'CASH_MAIN',
  };
  const salesAcc: Account = {
    id: 'sys_sales_main',
    userId: 'u_1',
    name: 'Sales',
    category: 'Income Accounts',
    openingBalance: 0,
    openingType: 'Cr',
    isSystem: true,
    systemCode: 'SALES_MAIN',
  };
  const entries: JournalEntry[] = [
    {
      id: 'je1',
      userId: 'u_1',
      voucherId: 'v1',
      voucherNumber: 'INV-1',
      voucherType: 'sales',
      date: '2026-11-10',
      accountId: 'sys_cash_main',
      accountName: 'Cash',
      accountCategory: 'Cash-in-hand',
      debit: 500,
      credit: 0,
    },
    {
      id: 'je2',
      userId: 'u_1',
      voucherId: 'v1',
      voucherNumber: 'INV-1',
      voucherType: 'sales',
      date: '2026-11-10',
      accountId: 'sys_sales_main',
      accountName: 'Sales',
      accountCategory: 'Income Accounts',
      debit: 0,
      credit: 500,
    },
  ];
  const cf = generateCashFlowStatement({
    accounts: [cashAcc, salesAcc],
    journalEntries: entries,
  });
  assert.equal(cf.openingCashAndBank, 1000);
  assert.equal(cf.netCashChange, 500);
  assert.equal(cf.closingCashAndBank, 1500);

  const agingVouchers: Voucher[] = [
    {
      id: 'v_old',
      userId: 'u_1',
      voucherType: 'sales',
      voucherNumber: 'INV-OLD',
      date: '2026-08-01',
      dueDate: '2026-08-01',
      partyAccountId: 'c1',
      partyName: 'Alpha Co',
      grandTotal: 400,
      paidAmount: 0,
      remainingAmount: 400,
      status: 'unpaid',
    },
  ];
  const aging = generateAgingReport({
    vouchers: agingVouchers,
    side: 'receivable',
    asOfDate: '2026-11-16',
  });
  assert.equal(aging.totals.bucket90Plus, 400);
});

console.log('All BOOK GENIUS Multi-Tenant Security, RBAC, Storage, and Ledger checks passed!');
