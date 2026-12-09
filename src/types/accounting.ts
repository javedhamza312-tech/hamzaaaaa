export type AccountCategory =
  | 'Cash-in-hand'
  | 'Bank Accounts'
  | 'Customers'
  | 'Suppliers'
  | 'Income Accounts'
  | 'Expense Accounts'
  | 'Assets'
  | 'Liabilities'
  | 'Capital Accounts';

export const ACCOUNT_CATEGORIES: AccountCategory[] = [
  'Cash-in-hand',
  'Bank Accounts',
  'Customers',
  'Suppliers',
  'Income Accounts',
  'Expense Accounts',
  'Assets',
  'Liabilities',
  'Capital Accounts',
];

export const ACCOUNT_SUBGROUPS: Record<AccountCategory, string[]> = {
  'Cash-in-hand': ['Petty Cash', 'Cash Register', 'Safe Vault'],
  'Bank Accounts': ['Current Account', 'Savings Account', 'Merchant / Wallet'],
  Customers: ['Retail Customers', 'Wholesale Customers', 'Corporate Clients', 'International Buyers'],
  Suppliers: ['Local Vendors', 'Wholesalers', 'Manufacturers', 'Service Providers'],
  'Income Accounts': ['Product Sales', 'Service Revenue', 'Other Income', 'FX Gain'],
  'Expense Accounts': ['Cost of Goods Sold', 'Operating Expenses', 'Payroll & HR', 'Rent & Utilities', 'Marketing', 'FX Loss'],
  Assets: ['Current Assets', 'Fixed Assets', 'Inventory & Stock', 'Prepayments'],
  Liabilities: ['Current Liabilities', 'Taxes Payable', 'Loans & Credit', 'Accrued Expenses'],
  'Capital Accounts': ['Owner Equity', 'Retained Earnings', 'Drawings'],
};

export type VoucherType =
  | 'sales'
  | 'purchase'
  | 'receipt'
  | 'payment'
  | 'journal'
  | 'contra'
  | 'sales_return'
  | 'purchase_return'
  | 'credit_note'
  | 'debit_note';

export const VOUCHER_TYPES: VoucherType[] = [
  'sales',
  'purchase',
  'receipt',
  'payment',
  'journal',
  'contra',
  'sales_return',
  'purchase_return',
  'credit_note',
  'debit_note',
];

export type CommercialDocType =
  | 'proforma'
  | 'quotation'
  | 'estimate'
  | 'delivery_challan'
  | 'sales_order'
  | 'purchase_order';

export const COMMERCIAL_DOC_TYPES: CommercialDocType[] = [
  'proforma',
  'quotation',
  'estimate',
  'delivery_challan',
  'sales_order',
  'purchase_order',
];

export type NumberingDocKey = VoucherType | CommercialDocType | 'recurring';

export const ALL_NUMBERING_KEYS: NumberingDocKey[] = [
  'sales',
  'purchase',
  'credit_note',
  'debit_note',
  'sales_return',
  'purchase_return',
  'proforma',
  'quotation',
  'estimate',
  'delivery_challan',
  'sales_order',
  'purchase_order',
  'recurring',
  'receipt',
  'payment',
  'journal',
  'contra',
];

export type DocumentWorkflowStatus =
  | 'draft'
  | 'pending'
  | 'approved'
  | 'sent'
  | 'issued'
  | 'partial'
  | 'paid'
  | 'overdue'
  | 'cancelled'
  | 'reversed';

export type CommercialDocStatus =
  | 'draft'
  | 'sent'
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'expired'
  | 'partial_delivered'
  | 'delivered'
  | 'converted'
  | 'cancelled';

export type LanguageCode = 'en' | 'ur';
/** The language the person chose. Only English and Urdu have their own text packs; the rest are translated on screen. */
export type AppLanguage = LanguageCode | 'ar' | 'hi' | 'bn' | 'fa' | 'ps' | 'sd' | 'pa' | 'tr' | 'id' | 'fr' | 'es' | 'zh';

export type BusinessRole =
  | 'Owner'
  | 'Admin'
  | 'Manager'
  | 'Accountant'
  | 'Salesperson'
  | 'Cashier'
  | 'Inventory Manager'
  | 'Viewer'
  | 'Custom Role';

export const BUSINESS_ROLES: BusinessRole[] = [
  'Owner',
  'Admin',
  'Manager',
  'Accountant',
  'Salesperson',
  'Cashier',
  'Inventory Manager',
  'Viewer',
  'Custom Role',
];

export type PermissionKey =
  | 'manageBusiness'
  | 'manageTeam'
  | 'viewAccounts'
  | 'manageAccounts'
  | 'manageCustomers'
  | 'manageSuppliers'
  | 'viewInventory'
  | 'manageInventory'
  | 'viewInvoices'
  | 'createInvoices'
  | 'approveInvoices'
  | 'deleteInvoices'
  | 'recordPayments'
  | 'manageExpenses'
  | 'postJournals'
  | 'viewReports'
  | 'viewAuditLogs'
  | 'exportBackup';

export type RolePermissions = Record<PermissionKey, boolean>;

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  profileImage?: string;
  accountStatus: 'active' | 'suspended' | 'pending';
  activeBusinessId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserBusinessMembership {
  businessId: string;
  userId: string;
  businessName: string;
  ownerId: string;
  role: BusinessRole;
  customRoleName?: string;
  status: 'active' | 'invited' | 'suspended';
  currency: string;
  country?: string;
  businessLogo?: string;
  joinedAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessMember {
  uid: string;
  businessId: string;
  userId: string;
  email: string;
  displayName: string;
  role: BusinessRole;
  customRoleName?: string;
  permissions: RolePermissions;
  status: 'active' | 'invited' | 'suspended';
  invitedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessInvitation {
  id: string;
  businessId: string;
  businessName: string;
  ownerId: string;
  inviteeEmail: string;
  inviteeName?: string;
  role: BusinessRole;
  customRoleName?: string;
  permissions: RolePermissions;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  invitedBy: string;
  invitedByName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessTaxProfileMeta {
  isTaxRegistered: boolean;
  taxSystem?: string;
  taxOffice?: string;
  defaultTaxRateId?: string;
}

export interface BusinessRegistrationDetails {
  registrationType?: string;
  registrationNumber?: string;
  incorporationDate?: string;
  jurisdiction?: string;
}

export interface ExchangeRateEntry {
  currency: string;
  rateToBase: number;
  updatedDate?: string;
}

export interface BusinessProfile {
  businessId?: string;
  ownerId?: string;
  userId: string;
  businessName: string;
  ownerName?: string;
  businessLogo?: string;
  email?: string;
  phone?: string;
  website?: string;
  address?: string;
  city?: string;
  country?: string;
  ntn?: string;
  strn?: string;
  currency: string;
  timeZone?: string;
  language: AppLanguage;
  dateFormat?: 'YYYY-MM-DD' | 'DD-MM-YYYY' | 'MM/DD/YYYY';
  numberFormatLocale?: string;
  /** Decimals shown for money (0, 1 or 2). Amounts are always kept to 2 decimals; this only changes how they read. */
  amountDecimals?: 0 | 1 | 2;
  /** Short text shown instead of the currency code in front of amounts (for example "Rs"). Empty = the code. */
  currencySymbol?: string;
  /** One method for the whole business: it values the stock on the Balance Sheet and in every stock report. */
  inventoryValuationMethod?: 'weighted_avg' | 'fifo';
  exchangeRates?: ExchangeRateEntry[];
  financialYearStart?: string;
  financialYearEnd?: string;
  closedThroughDate?: string;
  taxProfile?: BusinessTaxProfileMeta;
  registrationDetails?: BusinessRegistrationDetails;
  invoiceFooter?: string;
  defaultTerms?: string;
  bankDetails?: string;
  defaultTemplateId?: string;
  enableYearPrefix?: boolean;
  prefixes: Record<string, string>;
  sequences: Record<string, number>;
  initialized: boolean;
  migrationVersion?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Account {
  id: string;
  userId: string;
  name: string;
  category: AccountCategory;
  subGroup?: string;
  groupName?: string;
  openingBalance: number;
  openingType: 'Dr' | 'Cr';
  phone?: string;
  whatsappNumber?: string;
  email?: string;
  businessName?: string;
  address?: string;
  city?: string;
  country?: string;
  ntn?: string;
  creditLimit?: number;
  paymentTerms?: string;
  notes?: string;
  source?: 'manual' | 'phone_contact';
  isSystem: boolean;
  systemCode?: string;
  /** Chart-of-accounts code, e.g. "1010". Optional for legacy accounts. */
  accountCode?: string;
  /** Inactive accounts are hidden from selectors and cannot receive new postings. Undefined = active (legacy). */
  isActive?: boolean;
  businessId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerRecord {
  customerId: string;
  userId: string;
  businessId: string;
  accountId: string;
  customerName: string;
  businessName?: string;
  groupName?: string;
  phone: string;
  whatsappNumber?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  taxNumber?: string;
  openingBalance: number;
  creditLimit: number;
  paymentTerms?: string;
  notes?: string;
  attachmentUrl?: string;
  source: 'manual' | 'phone_contact';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SupplierRecord {
  supplierId: string;
  userId: string;
  businessId: string;
  accountId: string;
  supplierName: string;
  businessName?: string;
  groupName?: string;
  phone: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  taxNumber?: string;
  openingBalance: number;
  paymentTerms?: string;
  notes?: string;
  documentUrl?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WarehouseRecord {
  id: string;
  userId: string;
  businessId: string;
  name: string;
  code?: string;
  city?: string;
  address?: string;
  managerName?: string;
  isDefault: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExpenseRecord {
  id: string;
  userId: string;
  businessId: string;
  voucherId?: string;
  voucherNumber?: string;
  expenseAccountId: string;
  expenseAccountName: string;
  paymentAccountId: string;
  paymentAccountName: string;
  category: string;
  date: string;
  amount: number;
  vendorName?: string;
  department?: string;
  employeeName?: string;
  status?: 'pending' | 'approved' | 'rejected' | 'paid';
  isRecurring?: boolean;
  frequency?: RecurringFrequency;
  reference?: string;
  receiptUrl?: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaxProfileRecord {
  id: string;
  userId: string;
  businessId: string;
  profileName: string;
  country: string;
  taxSystem: string;
  registrationNumber?: string;
  secondaryTaxNumber?: string;
  isDefault: boolean;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BackupSnapshotMeta {
  id: string;
  userId: string;
  businessId: string;
  migrationVersion: number;
  counts: Record<string, number>;
  notes?: string;
  createdAt?: unknown;
}

export interface MigrationReport {
  businessId: string;
  needsMigration: boolean;
  alreadyMigrated: boolean;
  legacyBusinessMissingFields: string[];
  recordsToBackfill: Record<string, number>;
  totalExistingRecords: number;
  lastBackupAt?: string;
}

export interface AccountWithBalance extends Account {
  totalDebit: number;
  totalCredit: number;
  netBalance: number;
  balanceSide: 'Dr' | 'Cr';
  displayBalance: number;
  transactionCount: number;
}

export type TaxRateType =
  | 'GST'
  | 'VAT'
  | 'HST'
  | 'FED'
  | 'WHT'
  | 'PST'
  | 'State'
  | 'Exempt'
  | 'Zero-Rated'
  | 'Other';

export interface TaxRate {
  id: string;
  userId: string;
  name: string;
  rate: number;
  taxType: TaxRateType;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductCategory {
  id: string;
  userId: string;
  name: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  userId: string;
  name: string;
  sku?: string;
  barcode?: string;
  category?: string;
  unit: string;
  secondaryUnit?: string;
  conversionFactor?: number;
  variant?: string;
  imageUrl?: string;
  purchaseRate: number;
  saleRate: number;
  wholesaleRate?: number;
  taxRateId?: string;
  openingStock: number;
  currentStock: number;
  minStock: number;
  maxStock?: number;
  batchNumber?: string;
  expiryDate?: string;
  serialNumbers?: string[];
  valuationMethod?: 'weighted_avg' | 'fifo';
  location?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PaymentMethod =
  | 'Cash'
  | 'Bank'
  | 'Bank Transfer'
  | 'Card'
  | 'Cheque'
  | 'Online Payment'
  | 'Other';

export const PAYMENT_METHODS: PaymentMethod[] = [
  'Cash',
  'Bank Transfer',
  'Card',
  'Cheque',
  'Online Payment',
  'Other',
];

export interface TaxBreakdownItem {
  taxRateId?: string;
  taxName: string;
  rate: number;
  taxMode: 'exclusive' | 'inclusive';
  taxableAmount: number;
  taxAmount: number;
}

export interface VoucherLineItem {
  productId: string;
  name: string;
  itemType?: 'product' | 'service';
  unit: string;
  quantity: number;
  deliveredQty?: number;
  rate: number;
  discountType?: 'percent' | 'fixed';
  discountPercent: number;
  discountAmount: number;
  taxRateId: string;
  taxName: string;
  taxRate: number;
  taxableAmount?: number;
  taxAmount: number;
  lineTotal: number;
  /** Manufacturing journals only. */
  role?: 'consumed' | 'produced';
  location?: string;
}

export interface JournalLineInput {
  accountId: string;
  accountName: string;
  accountCategory: AccountCategory;
  debit: number;
  credit: number;
  narration?: string;
}

export interface OtherChargeItem {
  label: string;
  category: 'additional' | 'delivery' | 'service' | 'custom';
  amount: number;
}

export interface Voucher {
  id: string;
  userId: string;
  voucherType: VoucherType;
  voucherNumber: string;
  date: string;
  dueDate?: string;
  poNumber?: string;
  partyAccountId?: string;
  partyName?: string;
  primaryAccountId?: string;
  primaryAccountName?: string;
  paymentAccountId?: string;
  linkedVoucherId?: string;
  linkedInvoiceNumber?: string;
  convertedFromId?: string;
  convertedFromType?: string;
  items?: VoucherLineItem[];
  journalLines?: JournalLineInput[];
  subtotal?: number;
  itemDiscountTotal?: number;
  invoiceDiscountAmount?: number;
  discountAmount?: number;
  discountType?: 'percent' | 'fixed';
  discountPercent?: number;
  taxAmount?: number;
  taxEnabled?: boolean;
  taxScope?: 'item' | 'invoice';
  taxMode?: 'exclusive' | 'inclusive';
  taxRatePercent?: number;
  taxableAmount?: number;
  taxBreakdown?: TaxBreakdownItem[];
  otherCharges?: number;
  otherChargeLabel?: string;
  otherChargesList?: OtherChargeItem[];
  attachmentName?: string;
  paymentMethod?: PaymentMethod;
  paymentAccountName?: string;
  paymentReference?: string;
  chequeNumber?: string;
  chequeDate?: string;
  chequeStatus?: 'pending' | 'cleared' | 'bounced';
  currencyCode?: string;
  exchangeRate?: number;
  baseGrandTotal?: number;
  fxGainLoss?: number;
  customerPhone?: string;
  customerAddress?: string;
  customerNtn?: string;
  signatureName?: string;
  grandTotal: number;
  paidAmount: number;
  remainingAmount: number;
  status: 'paid' | 'partial' | 'unpaid' | 'posted' | 'draft' | 'cancelled';
  workflowStatus?: DocumentWorkflowStatus;
  isDraft?: boolean;
  returnStock?: boolean;
  cancelledReason?: string;
  templateId?: string;
  termsAndConditions?: string;
  idempotencyKey?: string;
  warehouseName?: string;
  narration?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommercialDocument {
  id: string;
  userId: string;
  docType: CommercialDocType;
  docNumber: string;
  date: string;
  validUntil?: string;
  poNumber?: string;
  partyAccountId?: string;
  partyName?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerNtn?: string;
  items: VoucherLineItem[];
  subtotal: number;
  itemDiscountTotal?: number;
  invoiceDiscountAmount?: number;
  discountAmount: number;
  discountType?: 'percent' | 'fixed';
  discountPercent?: number;
  taxAmount: number;
  taxEnabled?: boolean;
  taxScope?: 'item' | 'invoice';
  taxMode?: 'exclusive' | 'inclusive';
  taxRatePercent?: number;
  taxableAmount?: number;
  taxBreakdown?: TaxBreakdownItem[];
  otherCharges: number;
  otherChargeLabel?: string;
  otherChargesList?: OtherChargeItem[];
  grandTotal: number;
  status: CommercialDocStatus;
  vehicleNumber?: string;
  driverName?: string;
  warehouseName?: string;
  receiverName?: string;
  templateId?: string;
  termsAndConditions?: string;
  narration?: string;
  convertedVoucherId?: string;
  convertedVoucherNumber?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type RecurringFrequency =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'half_yearly'
  | 'yearly'
  | 'custom';

export interface RecurringInvoiceRule {
  id: string;
  userId: string;
  ruleNumber: string;
  title: string;
  partyAccountId?: string;
  partyName: string;
  customerPhone?: string;
  customerAddress?: string;
  customerNtn?: string;
  items: VoucherLineItem[];
  subtotal: number;
  discountAmount: number;
  discountType?: 'percent' | 'fixed';
  discountPercent?: number;
  taxAmount: number;
  taxEnabled?: boolean;
  taxMode?: 'exclusive' | 'inclusive';
  taxRatePercent?: number;
  taxBreakdown?: TaxBreakdownItem[];
  otherCharges: number;
  grandTotal: number;
  frequency: RecurringFrequency;
  customIntervalDays?: number;
  startDate: string;
  endDate?: string;
  nextRunDate: string;
  lastRunDate?: string;
  generatedCount: number;
  status: 'active' | 'paused' | 'cancelled' | 'completed';
  autoMode: 'draft' | 'issued';
  templateId?: string;
  termsAndConditions?: string;
  narration?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type InvoiceTemplatePreset =
  | 'classic_green'
  | 'modern_professional'
  | 'minimal_white'
  | 'corporate'
  | 'international_tax'
  | 'compact';

export interface InvoiceTemplateConfig {
  id: string;
  userId: string;
  name: string;
  preset: InvoiceTemplatePreset;
  accentColor: string;
  fontStyle: 'sans' | 'serif' | 'mono';
  paperSize: 'a4' | 'receipt_80mm';
  invoiceTitle?: string;
  headerNote?: string;
  footerNote?: string;
  termsAndConditions?: string;
  bankPaymentDetails?: string;
  showLogo: boolean;
  showSignature: boolean;
  showTaxBreakdown: boolean;
  showAmountInWords: boolean;
  showPaymentHistory: boolean;
  isDefault: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvoiceItemRecord {
  id: string;
  userId: string;
  voucherId: string;
  voucherNumber: string;
  productId?: string;
  name: string;
  itemType: 'product' | 'service';
  unit: string;
  quantity: number;
  rate: number;
  discountType?: 'percent' | 'fixed';
  discountPercent?: number;
  discountAmount: number;
  taxRateId?: string;
  taxName?: string;
  taxRate: number;
  taxMode?: 'exclusive' | 'inclusive';
  taxableAmount?: number;
  taxAmount: number;
  lineTotal: number;
  createdAt?: unknown;
}

export interface InvoiceTaxRecord {
  id: string;
  userId: string;
  voucherId: string;
  voucherNumber: string;
  taxRateId?: string;
  taxName: string;
  rate: number;
  taxMode: 'exclusive' | 'inclusive';
  taxableAmount: number;
  taxAmount: number;
  createdAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  voucherId: string;
  linkedVoucherId?: string;
  voucherNumber: string;
  partyAccountId?: string;
  partyName?: string;
  date: string;
  amount: number;
  paymentMethod: PaymentMethod;
  paymentAccountId?: string;
  paymentAccountName?: string;
  recordType?: 'payment' | 'refund' | 'advance' | 'advance_applied';
  isReversed?: boolean;
  reference?: string;
  notes?: string;
  createdAt?: unknown;
}

export interface JournalEntry {
  id: string;
  userId: string;
  voucherId: string;
  voucherNumber: string;
  voucherType: VoucherType;
  date: string;
  accountId: string;
  accountName: string;
  accountCategory: AccountCategory;
  debit: number;
  credit: number;
  reconciled?: boolean;
  reconciledDate?: string;
  chequeNumber?: string;
  chequeDate?: string;
  chequeStatus?: 'pending' | 'cleared' | 'bounced';
  narration?: string;
  createdAt?: unknown;
}

export interface StockMovement {
  id: string;
  userId: string;
  productId: string;
  productName: string;
  movementType:
    | 'in'
    | 'out'
    | 'adjustment'
    | 'transfer'
    | 'sale'
    | 'purchase'
    | 'sales_return'
    | 'purchase_return'
    | 'damaged'
    | 'count';
  quantity: number;
  rate: number;
  voucherId?: string;
  voucherNumber?: string;
  fromLocation?: string;
  toLocation?: string;
  batchNumber?: string;
  expiryDate?: string;
  serialNumber?: string;
  date: string;
  notes?: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt?: unknown;
}

export type MainTab = 'dashboard' | 'accounts' | 'transactions' | 'inventory' | 'reports' | 'more';

export function sanitizeStr(val: string | undefined | null, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

export function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toMinor(amount: number): number {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100);
}

export function fromMinor(minor: number): number {
  const m = Number(minor);
  if (!Number.isFinite(m)) return 0;
  return Math.round(m) / 100;
}

export function round2(n: number): number {
  return fromMinor(toMinor(n));
}

export function addMoney(a: number, b: number): number {
  return fromMinor(toMinor(a) + toMinor(b));
}

export function subMoney(a: number, b: number): number {
  return fromMinor(toMinor(a) - toMinor(b));
}

export function mulMoney(amount: number, factor: number): number {
  const n = Number(amount);
  const f = Number(factor);
  if (!Number.isFinite(n) || !Number.isFinite(f)) return 0;
  return fromMinor(Math.round((n * f + Number.EPSILON) * 100));
}
