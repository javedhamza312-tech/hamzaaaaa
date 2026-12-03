import { BusinessMember, BusinessRole, PermissionKey, RolePermissions } from '../types/accounting';

export const ALL_PERMISSION_KEYS: PermissionKey[] = [
  'manageBusiness',
  'manageTeam',
  'viewAccounts',
  'manageAccounts',
  'manageCustomers',
  'manageSuppliers',
  'viewInventory',
  'manageInventory',
  'viewInvoices',
  'createInvoices',
  'approveInvoices',
  'deleteInvoices',
  'recordPayments',
  'manageExpenses',
  'postJournals',
  'viewReports',
  'viewAuditLogs',
  'exportBackup',
];

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  manageBusiness: 'Manage Business Profile & Settings',
  manageTeam: 'Manage Team & Assign Roles',
  viewAccounts: 'View Chart of Accounts & Balances',
  manageAccounts: 'Create / Edit / Delete Accounts',
  manageCustomers: 'Manage Customers',
  manageSuppliers: 'Manage Suppliers',
  viewInventory: 'View Products & Stock',
  manageInventory: 'Manage Inventory & Warehouses',
  viewInvoices: 'View Sales & Purchase Invoices',
  createInvoices: 'Create Invoices, Quotations & Drafts',
  approveInvoices: 'Approve & Issue Pending Invoices',
  deleteInvoices: 'Cancel / Reverse / Delete Invoices',
  recordPayments: 'Record Receipts & Refunds',
  manageExpenses: 'Record Expenses & Receipts',
  postJournals: 'Post Journals, Contra & Purchases',
  viewReports: 'View Financial & Tax Reports',
  viewAuditLogs: 'View Audit Trail Logs',
  exportBackup: 'Export Backups & Run Safe Migration',
};

const NONE: RolePermissions = {
  manageBusiness: false,
  manageTeam: false,
  viewAccounts: false,
  manageAccounts: false,
  manageCustomers: false,
  manageSuppliers: false,
  viewInventory: false,
  manageInventory: false,
  viewInvoices: false,
  createInvoices: false,
  approveInvoices: false,
  deleteInvoices: false,
  recordPayments: false,
  manageExpenses: false,
  postJournals: false,
  viewReports: false,
  viewAuditLogs: false,
  exportBackup: false,
};

export const ROLE_PERMISSION_PRESETS: Record<BusinessRole, RolePermissions> = {
  Owner: {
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
  },
  Admin: {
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
  },
  Accountant: {
    ...NONE,
    viewAccounts: true,
    manageAccounts: true,
    manageCustomers: true,
    manageSuppliers: true,
    viewInventory: true,
    viewInvoices: true,
    createInvoices: true,
    approveInvoices: true,
    recordPayments: true,
    manageExpenses: true,
    postJournals: true,
    viewReports: true,
    viewAuditLogs: true,
    exportBackup: true,
  },
  // Runs day-to-day operations and the books; cannot manage the team, business profile,
  // backups/migration, or cancel/delete posted documents.
  Manager: {
    ...NONE,
    viewAccounts: true,
    manageAccounts: true,
    manageCustomers: true,
    manageSuppliers: true,
    viewInventory: true,
    manageInventory: true,
    viewInvoices: true,
    createInvoices: true,
    approveInvoices: true,
    recordPayments: true,
    manageExpenses: true,
    postJournals: true,
    viewReports: true,
    viewAuditLogs: true,
  },
  Salesperson: {
    ...NONE,
    viewAccounts: true,
    manageCustomers: true,
    viewInventory: true,
    viewInvoices: true,
    createInvoices: true,
  },
  Cashier: {
    ...NONE,
    viewAccounts: true,
    manageCustomers: true,
    viewInventory: true,
    viewInvoices: true,
    createInvoices: true,
    recordPayments: true,
    manageExpenses: true,
  },
  'Inventory Manager': {
    ...NONE,
    viewAccounts: true,
    manageSuppliers: true,
    viewInventory: true,
    manageInventory: true,
    viewReports: true,
  },
  Viewer: {
    ...NONE,
    viewAccounts: true,
    viewInventory: true,
    viewInvoices: true,
    viewReports: true,
  },
  'Custom Role': {
    ...NONE,
    viewAccounts: true,
    viewInvoices: true,
  },
};

export function normalizeRolePermissions(
  role: BusinessRole,
  override?: Partial<RolePermissions> | null
): RolePermissions {
  if (role === 'Owner') {
    return { ...ROLE_PERMISSION_PRESETS.Owner };
  }
  const base = ROLE_PERMISSION_PRESETS[role] || ROLE_PERMISSION_PRESETS['Custom Role'];
  const result: RolePermissions = { ...base };
  if (override && typeof override === 'object') {
    for (const key of ALL_PERMISSION_KEYS) {
      if (typeof override[key] === 'boolean') {
        result[key] = override[key] as boolean;
      }
    }
  }
  return result;
}

export function hasMemberPermission(
  member: BusinessMember | null | undefined,
  permission: PermissionKey,
  isLegacyOwner = false
): boolean {
  if (isLegacyOwner) return true;
  if (!member || member.status !== 'active') return false;
  if (member.role === 'Owner') return true;
  return Boolean(member.permissions?.[permission]);
}

export function getRoleBadgeClasses(role: BusinessRole): string {
  switch (role) {
    case 'Owner':
      return 'bg-[#087C46] text-white';
    case 'Admin':
      return 'bg-emerald-100 text-[#087C46] border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
    case 'Manager':
      return 'bg-cyan-50 text-cyan-800 border border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800';
    case 'Accountant':
      return 'bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800';
    case 'Salesperson':
      return 'bg-teal-50 text-teal-700 border border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800';
    case 'Cashier':
      return 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
    case 'Inventory Manager':
      return 'bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800';
    case 'Viewer':
      return 'bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
    default:
      return 'bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}
