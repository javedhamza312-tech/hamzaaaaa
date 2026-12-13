import { normalizeLanguage } from '../lib/languages';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocsFromCache,
  getDocs,
  query,
  runTransaction,
  type Transaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  QueryDocumentSnapshot,
  Timestamp,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, handleFirestoreError, OperationType } from '../lib/firebase';
import { EDIT_REASON, isEditedOut } from '../lib/correctVoucher';
import { CARRIED_PAYMENTS, cashRefundLines, givenBack, liveSuccessor, paidOnEntry, paidAfterRemoving, recordedForLess, scaleLines } from '../lib/settlement';
import { lineTaxableValues } from '../lib/invoiceTotals';
import { MAX_TEMPLATE_LENGTH, TEMPLATE_KEYS, type MessageSettings } from '../lib/messageTemplates';
import { cleanLimits } from '../lib/budgets';
import { validatePlan, type InstallmentLine, type InstallmentPlan } from '../lib/installments';
import { newPortalToken } from '../lib/portalToken';
import type { PortalSnapshot } from '../lib/portal';
import { validatePiecePayment, validatePieces } from '../lib/pieceWork';
import { netSalary, slipId, validatePayment, validateSlip, type Employee, type PaymentKind, type SalarySlip } from '../lib/payroll';
import {
  averageCost,
  computeManufacturing,
  isManufacturing,
  type ConsumedLine,
  type ProducedLine,
} from '../lib/manufacturing';
import { changesItemCost, noteIssueCost, noteUnitCost, purchaseUnitCost, reviseCost, withCostNote, withIssueNote } from '../lib/costing';
import { ROLE_PERMISSION_PRESETS, normalizeRolePermissions } from '../lib/rbac';
import {
  Account,
  AccountCategory,
  BusinessInvitation,
  BusinessMember,
  BusinessProfile,
  BusinessRole,
  CommercialDocStatus,
  CommercialDocType,
  CommercialDocument,
  CustomerRecord,
  DocumentWorkflowStatus,
  ExpenseRecord,
  InvoiceTemplateConfig,
  JournalEntry,
  JournalLineInput,
  OtherChargeItem,
  PaymentMethod,
  PaymentRecord,
  Product,
  RecurringFrequency,
  RecurringInvoiceRule,
  RolePermissions,
  StockMovement,
  SupplierRecord,
  TaxBreakdownItem,
  TaxProfileRecord,
  TaxRate,
  Voucher,
  VoucherLineItem,
  VoucherType,
  WarehouseRecord,
  generateSafeId,
  round2,
  sanitizeStr,
  todayISO,
} from '../types/accounting';
import type { AppLanguage } from '../types/accounting';
import {
  assertBalancedLines,
  buildCogsJournalLines,
  buildStockAdjustmentJournalLines,
  buildVoucherJournalLines,
  computeAvailablePartyCredit,
  computeWarehouseStock,
  defaultWarehouseName,
  dueRecurringDates,
  buildCashClosingLines,
  computeCashClosing,
  isService,
} from '../lib/accountingEngine';
import {
  findSystemAccount,
  isActiveAccount,
  isCashOrBankAccount,
  planChartOfAccountsRepair,
  SYSTEM_ACCOUNT_DEFINITIONS,
} from '../lib/chartOfAccounts';

function getActorUid(fallback?: string): string {
  return auth.currentUser?.uid || fallback || '';
}

/**
 * Whether the signed-in person may change item costs. The rules allow it only with inventory
 * permission, so a bill saved by anyone else leaves the cost alone instead of failing.
 */
async function mayChangeItemCost(
  tx: Transaction,
  businessId: string,
  business: Record<string, unknown> | undefined
): Promise<boolean> {
  const actor = getActorUid(businessId);
  if (actor === businessId || actor === String(business?.ownerId || business?.userId || '')) return true;
  const member = (await tx.get(doc(db, 'businesses', businessId, 'members', actor))).data();
  return (
    member?.status === 'active' &&
    (member.role === 'Owner' || member.role === 'Admin' || member.permissions?.manageInventory === true)
  );
}

/** The rules let only people who record payments mark a payment record as reversed. */
async function mayMarkPaymentReversed(
  tx: Transaction,
  businessId: string,
  business: Record<string, unknown> | undefined
): Promise<boolean> {
  const actor = getActorUid(businessId);
  if (actor === businessId || actor === String(business?.ownerId || business?.userId || '')) return true;
  const member = (await tx.get(doc(db, 'businesses', businessId, 'members', actor))).data();
  return (
    member?.status === 'active' &&
    (member.role === 'Owner' || member.role === 'Admin' || member.permissions?.recordPayments === true)
  );
}

/**
 * Whether a sales return saved by the signed-in person must name itself on the invoice it reduces. Someone
 * without a payment permission may change that invoice only that way (see the rules); others need not.
 */
async function mustNameReturn(
  tx: Transaction,
  businessId: string,
  business: Record<string, unknown> | undefined
): Promise<boolean> {
  const actor = getActorUid(businessId);
  if (actor === businessId || actor === String(business?.ownerId || business?.userId || '')) return false;
  const member = (await tx.get(doc(db, 'businesses', businessId, 'members', actor))).data();
  return !(
    member?.role === 'Owner' ||
    member?.role === 'Admin' ||
    ['recordPayments', 'approveInvoices', 'deleteInvoices'].some((p) => member?.permissions?.[p] === true)
  );
}

async function queryBusinessSubDocs(
  businessId: string,
  subCol: string
): Promise<QueryDocumentSnapshot[]> {
  const colRef = collection(db, 'businesses', businessId, subCol);
  const byBiz = await getDocs(query(colRef, where('businessId', '==', businessId)));
  // Personal workspaces (id == owner uid) can contain legacy docs stamped only with the owner's userId.
  if (businessId.startsWith('biz_')) {
    return byBiz.docs;
  }
  let byUser;
  try {
    byUser = await getDocs(query(colRef, where('userId', '==', businessId)));
  } catch {
    return byBiz.docs;
  }
  const merged = new Map<string, QueryDocumentSnapshot>();
  byBiz.docs.forEach((d) => merged.set(d.id, d));
  byUser.docs.forEach((d) => {
    if (!merged.has(d.id)) merged.set(d.id, d);
  });
  return Array.from(merged.values());
}

/**
 * The records already on this device. The app listens to these collections, so they are complete
 * and current; downloading them all again before every save made saving slower as the books grew.
 */
async function localBusinessSubDocs(businessId: string, subCol: string): Promise<QueryDocumentSnapshot[]> {
  try {
    const snap = await getDocsFromCache(
      query(collection(db, 'businesses', businessId, subCol), where('businessId', '==', businessId))
    );
    if (snap.docs.length > 0) return snap.docs;
  } catch {
    // no local copy: ask the server below
  }
  return queryBusinessSubDocs(businessId, subCol);
}

/**
 * Vouchers that could carry this number: the server's exact matches (another device may just have
 * used it) and the caller's list. Reading thousands from the device's database takes seconds, so
 * screens pass the list they already hold.
 */
async function vouchersForNumberCheck(businessId: string, voucherNumber: string, known?: Voucher[]): Promise<Voucher[]> {
  const col = collection(db, 'businesses', businessId, 'vouchers');
  const [server, local] = await Promise.all([
    getDocs(query(col, where('businessId', '==', businessId), where('voucherNumber', '==', voucherNumber))),
    known ?? localBusinessSubDocs(businessId, 'vouchers').then((docs) => docs.map((d) => d.data() as Voucher)),
  ]);
  return [...server.docs.map((d) => d.data() as Voucher), ...local];
}

/** Only the records of one voucher, so deleting stays quick however many entries the business has. */
async function queryVoucherDocs(
  businessId: string,
  subCol: string,
  voucherId: string,
  idField = 'voucherId'
): Promise<QueryDocumentSnapshot[]> {
  const colRef = collection(db, 'businesses', businessId, subCol);
  const ofVoucher = (field: string) =>
    getDocs(query(colRef, where(field, '==', businessId), where(idField, '==', voucherId)));
  const byBiz = ofVoucher('businessId');
  // Personal workspaces can contain legacy docs stamped only with the owner's userId.
  const byUser = businessId.startsWith('biz_') ? null : ofVoucher('userId').catch(() => null);
  const merged = new Map<string, QueryDocumentSnapshot>();
  (await byUser)?.docs.forEach((d) => merged.set(d.id, d));
  (await byBiz).docs.forEach((d) => merged.set(d.id, d));
  return Array.from(merged.values());
}

/**
 * The entries recorded against an invoice or bill, with its earlier copies if it was edited. `known` is the
 * voucher list the screen already holds, which saves reading them all from the device again.
 */
async function entriesAgainst(businessId: string, invoice: Voucher, known?: Voucher[]): Promise<Voucher[]> {
  const linkedTo = (id: string) => queryVoucherDocs(businessId, 'vouchers', id, 'linkedVoucherId');
  // What is linked to this invoice itself is asked for while its earlier copies are still being looked up.
  const [numbered, direct] = await Promise.all([
    vouchersForNumberCheck(businessId, invoice.voucherNumber, known),
    linkedTo(invoice.id),
  ]);
  const copies = numbered.filter(
    (v) => v.id !== invoice.id && v.voucherType === invoice.voucherType && isEditedOut(v)
  );
  const linked = [direct, ...(await Promise.all([...new Set(copies.map((v) => v.id))].map(linkedTo)))];
  const all = new Map(copies.map((v) => [v.id, v]));
  linked.flat().forEach((d) => all.set(d.id, { ...(d.data() as Voucher), id: d.id }));
  return [...all.values()];
}

/** The entries and the payment records of an invoice or bill and of its earlier copies. */
async function returnHistory(
  businessId: string,
  invoice: Voucher,
  known?: Voucher[]
): Promise<{ entries: Voucher[]; payments: PaymentRecord[] }> {
  const paymentsOf = (id: string) =>
    invoice.partyAccountId ? queryVoucherDocs(businessId, 'payments', id) : Promise.resolve([]);
  const [entries, direct] = await Promise.all([entriesAgainst(businessId, invoice, known), paymentsOf(invoice.id)]);
  const copies = entries.filter((v) => v.voucherType === invoice.voucherType && isEditedOut(v));
  const found = [direct, ...(await Promise.all(copies.map((v) => paymentsOf(v.id))))];
  return { entries, payments: found.flat().map((d) => d.data() as PaymentRecord) };
}

/**
 * Stops a refund on a cash invoice being cancelled or deleted while a return was recorded for less because of it:
 * the sale or purchase would come back into the books although the goods went back.
 */
async function assertNoReturnNeedsRefund(tx: Transaction, businessId: string, refund: Voucher): Promise<void> {
  const sales = refund.voucherType === 'payment';
  if ((!sales && refund.voucherType !== 'receipt') || refund.partyAccountId || !refund.linkedVoucherId) return;
  // Old refunds only moved money from cash to cash and changed no sale.
  if (!(refund.journalLines || []).some((l) => l.accountCategory !== 'Cash-in-hand' && l.accountCategory !== 'Bank Accounts')) return;
  const snap = await tx.get(doc(db, 'businesses', businessId, 'vouchers', refund.linkedVoucherId));
  if (!snap.exists()) return;
  let invoice = { ...(snap.data() as Voucher), id: refund.linkedVoucherId };
  if (invoice.partyAccountId || invoice.voucherType !== (sales ? 'sales' : 'purchase')) return;
  if (isEditedOut(invoice)) {
    invoice = liveSuccessor(invoice, await vouchersForNumberCheck(businessId, invoice.voucherNumber)) || invoice;
  }
  const types = sales ? ['sales_return', 'credit_note'] : ['purchase_return', 'debit_note'];
  const held = (await entriesAgainst(businessId, invoice)).find(
    (v) => types.includes(v.voucherType) && v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft && recordedForLess(v)
  );
  if (held) {
    throw new Error(
      `Cancel return #${held.voucherNumber} first. It was recorded for less because of this refund, so without the refund the ${sales ? 'sale' : 'purchase'} would stay in the books although the goods went back. After that, cancel the refund and enter the return again.`
    );
  }
}

export const DEFAULT_PREFIXES: Record<string, string> = {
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
  sales_order: 'SO-',
  purchase_order: 'PO-',
  recurring: 'RR-',
};

export const DEFAULT_SEQUENCES: Record<string, number> = {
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
  sales_order: 1,
  purchase_order: 1,
  recurring: 1,
};

export function formatDocSequenceNumber(
  business: BusinessProfile | null | undefined,
  key: string,
  seqOverride?: number
): string {
  const prefix = business?.prefixes?.[key] ?? DEFAULT_PREFIXES[key] ?? `${key.slice(0, 3).toUpperCase()}-`;
  const seq = seqOverride ?? business?.sequences?.[key] ?? 1;
  const padded = String(seq).padStart(4, '0');
  if (business?.enableYearPrefix) {
    const yr = new Date().getFullYear();
    return `${prefix}${yr}-${padded}`;
  }
  return `${prefix}${padded}`;
}

export function commercialCollectionName(docType: CommercialDocType): string {
  if (docType === 'proforma') return 'proformaInvoices';
  if (docType === 'quotation') return 'quotations';
  if (docType === 'estimate') return 'estimates';
  if (docType === 'sales_order') return 'salesOrders';
  if (docType === 'purchase_order') return 'purchaseOrders';
  return 'deliveryChallans';
}

function currentPakistanFY(): { start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const startYear = m >= 7 ? y : y - 1;
  return {
    start: `${startYear}-07-01`,
    end: `${startYear + 1}-06-30`,
  };
}

const ALLOWED_BUSINESS_KEYS = new Set([
  'businessId', 'ownerId', 'userId', 'businessName', 'ownerName', 'businessLogo',
  'email', 'phone', 'website', 'address', 'city', 'country',
  'ntn', 'strn', 'currency', 'timeZone', 'language',
  'dateFormat', 'numberFormatLocale', 'amountDecimals', 'currencySymbol', 'inventoryValuationMethod', 'exchangeRates',
  'financialYearStart', 'financialYearEnd', 'closedThroughDate',
  'taxProfile', 'registrationDetails',
  'invoiceFooter', 'defaultTerms', 'bankDetails', 'defaultTemplateId', 'enableYearPrefix',
  'prefixes', 'sequences', 'initialized', 'migrationVersion', 'createdAt', 'updatedAt',
]);

function normalizeDocMap<T>(
  raw: unknown,
  defaults: Record<string, T>
): Record<string, T> {
  const merged: Record<string, T> = { ...defaults };
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (k in defaults && v !== undefined && v !== null) {
        merged[k] = v as T;
      }
    }
  }
  return merged;
}

function buildBusinessProfilePayload(
  businessId: string,
  userHint?: { uid?: string; displayName?: string | null; email?: string | null },
  existing?: Record<string, unknown>
): Record<string, unknown> {
  const fy = currentPakistanFY();
  const ownerId = sanitizeStr(
    (typeof existing?.ownerId === 'string' && existing.ownerId) ||
      (typeof existing?.userId === 'string' && existing.userId) ||
      userHint?.uid ||
      businessId,
    128
  );
  const rawName = typeof existing?.businessName === 'string' ? existing.businessName : '';
  const fallbackName = userHint?.displayName ? `${userHint.displayName}'s Business` : 'My Business';
  const rawCurrency = typeof existing?.currency === 'string' ? existing.currency.trim() : '';
  const currency = rawCurrency.length >= 2 && rawCurrency.length <= 10 ? rawCurrency : 'PKR';
  const language = normalizeLanguage(existing?.language);

  const base: Record<string, unknown> = {
    businessId,
    ownerId,
    userId: ownerId,
    businessName: sanitizeStr(rawName, 120) || sanitizeStr(fallbackName, 120) || 'My Business',
    ownerName: sanitizeStr(typeof existing?.ownerName === 'string' ? existing.ownerName : userHint?.displayName || '', 100),
    businessLogo: sanitizeStr(typeof existing?.businessLogo === 'string' ? existing.businessLogo : '', 1200),
    email: sanitizeStr(typeof existing?.email === 'string' ? existing.email : userHint?.email || '', 150),
    phone: sanitizeStr(typeof existing?.phone === 'string' ? existing.phone : '', 30),
    website: sanitizeStr(typeof existing?.website === 'string' ? existing.website : '', 150),
    address: sanitizeStr(typeof existing?.address === 'string' ? existing.address : '', 250),
    city: sanitizeStr(typeof existing?.city === 'string' ? existing.city : '', 60),
    country: sanitizeStr(typeof existing?.country === 'string' ? existing.country : 'Pakistan', 80),
    ntn: sanitizeStr(typeof existing?.ntn === 'string' ? existing.ntn : '', 40),
    strn: sanitizeStr(typeof existing?.strn === 'string' ? existing.strn : '', 40),
    currency,
    timeZone: sanitizeStr(typeof existing?.timeZone === 'string' ? existing.timeZone : 'Asia/Karachi', 60) || 'Asia/Karachi',
    language,
    financialYearStart: sanitizeStr(typeof existing?.financialYearStart === 'string' ? existing.financialYearStart : fy.start, 10) || fy.start,
    financialYearEnd: sanitizeStr(typeof existing?.financialYearEnd === 'string' ? existing.financialYearEnd : fy.end, 10) || fy.end,
    invoiceFooter: sanitizeStr(typeof existing?.invoiceFooter === 'string' ? existing.invoiceFooter : 'Thank you for your business.', 300),
    defaultTerms: sanitizeStr(
      typeof existing?.defaultTerms === 'string'
        ? existing.defaultTerms
        : 'Payment due within agreed terms. Goods once sold are subject to return policy.',
      1000
    ),
    bankDetails: sanitizeStr(typeof existing?.bankDetails === 'string' ? existing.bankDetails : '', 400),
    defaultTemplateId: sanitizeStr(typeof existing?.defaultTemplateId === 'string' ? existing.defaultTemplateId : '', 128),
    enableYearPrefix: Boolean(existing?.enableYearPrefix),
    prefixes: normalizeDocMap<string>(existing?.prefixes, DEFAULT_PREFIXES),
    sequences: normalizeDocMap<number>(existing?.sequences, DEFAULT_SEQUENCES),
    initialized: true,
    migrationVersion: Number(existing?.migrationVersion || 2) || 2,
    createdAt: existing?.createdAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (
    existing?.dateFormat === 'YYYY-MM-DD' ||
    existing?.dateFormat === 'DD-MM-YYYY' ||
    existing?.dateFormat === 'MM/DD/YYYY'
  ) {
    base.dateFormat = existing.dateFormat;
  }
  if (typeof existing?.numberFormatLocale === 'string' && existing.numberFormatLocale.trim()) {
    base.numberFormatLocale = sanitizeStr(existing.numberFormatLocale, 20);
  }
  if (existing?.amountDecimals === 0 || existing?.amountDecimals === 1 || existing?.amountDecimals === 2) {
    base.amountDecimals = existing.amountDecimals;
  }
  if (typeof existing?.currencySymbol === 'string' && existing.currencySymbol.trim()) {
    base.currencySymbol = sanitizeStr(existing.currencySymbol, 6);
  }
  if (existing?.inventoryValuationMethod === 'fifo' || existing?.inventoryValuationMethod === 'weighted_avg') {
    base.inventoryValuationMethod = existing.inventoryValuationMethod;
  }
  if (Array.isArray(existing?.exchangeRates)) {
    base.exchangeRates = existing.exchangeRates.slice(0, 30);
  }
  if (typeof existing?.closedThroughDate === 'string' && existing.closedThroughDate.trim()) {
    base.closedThroughDate = sanitizeStr(existing.closedThroughDate, 10);
  }
  if (existing?.taxProfile && typeof existing.taxProfile === 'object') {
    base.taxProfile = existing.taxProfile;
  }
  if (existing?.registrationDetails && typeof existing.registrationDetails === 'object') {
    base.registrationDetails = existing.registrationDetails;
  }

  return base;
}

export interface ChartOfAccountsReport {
  businessId: string;
  created: string[];
  linked: string[];
  /** Legacy accounts that were stamped with their missing businessId. */
  backfilled: string[];
  /** System accounts that existed at their canonical id but were not returned by tenant queries. */
  hiddenFound: string[];
  /** Planned for creation but the document already existed at commit time (left untouched). */
  existedUnexpectedly: string[];
  conflicts: string[];
  missingAfterRepair: string[];
}

/**
 * Idempotent Chart of Accounts initialisation / repair for ONE business.
 *
 * Previously system accounts were only provisioned when a business had zero accounts, so any
 * business where a customer/supplier/cash account was created first never received SALES_MAIN,
 * PURCHASE_MAIN, etc. This runs safely on every load:
 *  1. reads the business's existing accounts,
 *  2. creates ONLY missing system accounts at deterministic ids (re-runs and concurrent tabs can
 *     never create duplicates — the transaction re-checks each id),
 *  3. links (never duplicates) an existing user account that clearly is the system account,
 *  4. never modifies names, ids, opening balances or postings of existing accounts,
 *  5. returns configuration conflicts for a human to resolve.
 */
export async function ensureChartOfAccounts(businessId: string): Promise<ChartOfAccountsReport> {
  const report: ChartOfAccountsReport = {
    businessId,
    created: [],
    linked: [],
    backfilled: [],
    hiddenFound: [],
    existedUnexpectedly: [],
    conflicts: [],
    missingAfterRepair: [],
  };
  const actorUid = getActorUid(businessId);
  if (!businessId || !actorUid) return report;

  let existing: Account[];
  try {
    existing = (await queryBusinessSubDocs(businessId, 'accounts')).map((d) => d.data() as Account);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `businesses/${businessId}/accounts`);
  }

  // System accounts can exist at their canonical ids yet be invisible to every tenant query
  // (no/foreign businessId AND a userId other than the business/actor). Read them directly by id
  // (single-document reads only need membership) so they are re-linked instead of skipped.
  const knownIds = new Set(existing.map((a) => a.id));
  // All asked at once: one after another, a new account waited for some thirty trips to the server.
  const hidden = await Promise.all(
    SYSTEM_ACCOUNT_DEFINITIONS.filter((def) => !knownIds.has(def.id)).map(async (def) => {
      try {
        const snap = await getDoc(doc(db, 'businesses', businessId, 'accounts', def.id));
        return snap.exists() ? { def, account: { ...(snap.data() as Account), id: snap.id } } : null;
      } catch (err) {
        console.warn('[ChartOfAccounts] direct read failed for', def.id, err);
        return null;
      }
    })
  );
  for (const found of hidden) {
    if (!found) continue;
    existing.push(found.account);
    report.hiddenFound.push(found.def.code);
  }

  // Data repair: account docs without this business's `businessId` are invisible to the
  // businessId-scoped listeners. Stamp them (only that field + updatedAt; ids, names and
  // balances are untouched).
  const unstamped = existing.filter((a) => a.id && a.businessId !== businessId);
  const failedStamps: string[] = [];
  for (let i = 0; i < unstamped.length; i += 20) {
    const chunk = unstamped.slice(i, i + 20);
    const results = await Promise.allSettled(
      chunk.map((a) =>
        updateDoc(doc(db, 'businesses', businessId, 'accounts', a.id), {
          businessId,
          updatedAt: serverTimestamp(),
        })
      )
    );
    results.forEach((r, idx) => {
      const a = chunk[idx];
      if (r.status === 'fulfilled') {
        report.backfilled.push(a.name || a.id);
        a.businessId = businessId;
      } else {
        console.warn('[ChartOfAccounts] could not link account', a.id, r.reason);
        failedStamps.push(`"${a.name || a.id}" (${a.id}${a.systemCode ? `, ${a.systemCode}` : ''})`);
      }
    });
  }
  if (failedStamps.length > 0) {
    report.conflicts.push(
      `These account documents exist but could not be linked to this business (they may have an outdated format or were created by another user): ${failedStamps.join(', ')}. Sign in as the business owner and press Repair again; if it persists, these documents need a manual fix in the Firebase console.`
    );
  }

  const plan = planChartOfAccountsRepair(existing);
  report.conflicts.push(...plan.conflicts);
  if (plan.toCreate.length === 0 && plan.toAdopt.length === 0) {
    return report;
  }

  try {
    await runTransaction(db, async (tx) => {
      // Transactions may retry — start each attempt with a clean report.
      report.created = [];
      report.linked = [];
      report.existedUnexpectedly = [];
      const createRefs = plan.toCreate.map((def) => ({
        def,
        ref: doc(db, 'businesses', businessId, 'accounts', def.id),
      }));
      const adoptRefs = plan.toAdopt.map((a) => ({
        ...a,
        ref: doc(db, 'businesses', businessId, 'accounts', a.accountId),
      }));
      // Reads first (Firestore transaction rule)
      const createSnaps = await Promise.all(createRefs.map((c) => tx.get(c.ref)));
      const adoptSnaps = await Promise.all(adoptRefs.map((a) => tx.get(a.ref)));

      createRefs.forEach(({ def, ref }, i) => {
        if (createSnaps[i].exists()) {
          // Already there (concurrent tab, or a doc we could not read earlier) — never overwrite.
          report.existedUnexpectedly.push(def.code);
          return;
        }
        tx.set(ref, {
          id: def.id,
          userId: actorUid,
          businessId,
          name: def.name,
          category: def.category,
          groupName: def.groupName,
          accountCode: def.accountCode,
          openingBalance: 0,
          openingType: def.openingType,
          phone: '',
          address: '',
          ntn: '',
          notes: '',
          isSystem: true,
          systemCode: def.code,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        report.created.push(def.code);
      });

      adoptRefs.forEach(({ definition, ref }, i) => {
        const snap = adoptSnaps[i];
        if (!snap.exists()) return;
        const data = snap.data() as Account;
        if (data.systemCode || data.isSystem) return;
        tx.update(ref, {
          isSystem: true,
          systemCode: definition.code,
          accountCode: data.accountCode || definition.accountCode,
          updatedAt: serverTimestamp(),
        });
        report.linked.push(`${definition.code} → "${data.name}"`);
      });

      if (report.created.length > 0 || report.linked.length > 0) {
        const logId = generateSafeId('log');
        tx.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
          id: logId,
          userId: actorUid,
          businessId,
          action: 'REPAIR_CHART_OF_ACCOUNTS',
          entityType: 'Account',
          entityId: businessId,
          summary: sanitizeStr(
            `Chart of accounts repaired. Created: ${report.created.join(', ') || 'none'}. Linked: ${
              report.linked.join(', ') || 'none'
            }.`,
            300
          ),
          createdAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${businessId}/accounts`);
  }

  // Verify against the server — never report success before the database confirms it.
  const unverified = await Promise.all(
    plan.toCreate.map(async (def) => {
      try {
        const snap = await getDocFromServer(doc(db, 'businesses', businessId, 'accounts', def.id));
        return !snap.exists() || (snap.data() as Account).systemCode !== def.code ? def.code : null;
      } catch {
        return `${def.code} (could not be verified — offline?)`;
      }
    })
  );
  for (const code of unverified) if (code) report.missingAfterRepair.push(code);
  if (report.created.length || report.linked.length || report.conflicts.length) {
    console.info('[ChartOfAccounts]', report);
  }
  return report;
}

async function ensureDefaultWarehouse(businessId: string, ownerUid: string): Promise<void> {
  const existing = await queryBusinessSubDocs(businessId, 'warehouses');
  if (existing.length > 0) return;
  await runTransaction(db, async (tx) => {
    const whRef = doc(db, 'businesses', businessId, 'warehouses', 'wh_main');
    const snap = await tx.get(whRef);
    if (snap.exists()) return;
    tx.set(whRef, {
      id: 'wh_main',
      userId: ownerUid,
      businessId,
      name: 'Main Warehouse',
      code: 'WH-01',
      city: '',
      address: '',
      managerName: '',
      isDefault: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
}

async function provisionBusinessAccountsAndWarehouse(
  businessId: string,
  ownerUid: string
): Promise<void> {
  // The two do not depend on each other. Warehouse is non-financial; never block account provisioning on it.
  await Promise.all([ensureChartOfAccounts(businessId), ensureDefaultWarehouse(businessId, ownerUid).catch(() => undefined)]);
}

/**
 * Ensures the user profile doc exists and preserves or bootstraps the default personal workspace at businesses/{uid}.
 */
export async function initializeBusinessIfNeeded(user: User): Promise<void> {
  const uid = user.uid;
  let createdNow = false;
  try {
    // 1. Ensure user profile doc exists (non-destructive)
    const userRef = doc(db, 'users', uid);
    const businessRef = doc(db, 'businesses', uid);
    const membershipRef = doc(db, 'users', uid, 'businessMemberships', uid);
    // The three checks do not depend on each other, so they travel together (one wait, not three).
    const memberRef = doc(db, 'businesses', uid, 'members', uid);
    const [userSnap, snap, membershipSnap, memberSnap] = await Promise.all([getDoc(userRef), getDoc(businessRef), getDoc(membershipRef), getDoc(memberRef)]);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: sanitizeStr(user.displayName || user.email?.split('@')[0] || 'User', 120),
        email: sanitizeStr((user.email || '').toLowerCase(), 150) || 'user@hisabpro.local',
        phone: sanitizeStr(user.phoneNumber || '', 30),
        profileImage: sanitizeStr(user.photoURL || '', 1200),
        accountStatus: 'active',
        activeBusinessId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // 2. Check existing personal business doc or memberships
    let bizSnapshotData: Record<string, unknown>;

    if (!snap.exists()) {
      const membershipsSnap = await getDocs(
        query(collection(db, 'users', uid, 'businessMemberships'), where('userId', '==', uid))
      );
      if (!membershipsSnap.empty) {
        // Invited team member who already belongs to an external business — do not force-create an unwanted personal shell if already set
        return;
      }
      const profilePayload = buildBusinessProfilePayload(uid, user);
      await setDoc(businessRef, profilePayload);
      createdNow = true;
      bizSnapshotData = profilePayload;
    } else {
      const data = snap.data() as Record<string, unknown>;
      bizSnapshotData = data;
      const keys = Object.keys(data);
      const hasGhostKeys = keys.some((k) => !ALLOWED_BUSINESS_KEYS.has(k));
      const missingCore =
        !data.initialized ||
        data.userId !== uid ||
        !data.businessId ||
        !data.ownerId ||
        typeof data.businessName !== 'string' ||
        !data.businessName.trim() ||
        typeof data.currency !== 'string' ||
        data.currency.trim().length < 2 ||
        normalizeLanguage(data.language) !== data.language ||
        !data.createdAt ||
        !data.prefixes ||
        !data.sequences;

      if (hasGhostKeys || missingCore) {
        const repaired = buildBusinessProfilePayload(uid, user, data);
        if (hasGhostKeys) {
          await setDoc(businessRef, repaired);
        } else {
          await updateDoc(businessRef, repaired);
        }
        bizSnapshotData = repaired;
      }
    }

    // 3. Ensure owner RBAC member doc & membership index exist for seamless switching
    if (!memberSnap.exists()) {
      await setDoc(memberRef, {
        uid,
        businessId: uid,
        userId: uid,
        email: sanitizeStr((user.email || '').toLowerCase(), 150) || 'owner@hisabpro.local',
        displayName: sanitizeStr(user.displayName || (bizSnapshotData.ownerName as string) || 'Owner', 120),
        role: 'Owner',
        customRoleName: '',
        permissions: ROLE_PERMISSION_PRESETS.Owner,
        status: 'active',
        invitedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (!membershipSnap.exists()) {
      await setDoc(membershipRef, {
        businessId: uid,
        userId: uid,
        businessName: sanitizeStr((bizSnapshotData.businessName as string) || 'My Business', 120),
        ownerId: uid,
        role: 'Owner',
        customRoleName: '',
        status: 'active',
        currency: sanitizeStr((bizSnapshotData.currency as string) || 'PKR', 10) || 'PKR',
        country: sanitizeStr((bizSnapshotData.country as string) || 'Pakistan', 80),
        businessLogo: sanitizeStr((bizSnapshotData.businessLogo as string) || '', 1200),
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}`);
  }
  // Chart of Accounts repair is idempotent and re-run for the active business by BookContext,
  // so a failure here must not block sign-in.
  // A brand-new business needs its accounts before the first screen. An existing one only gets this
  // check as a safety net, so sign-in does not wait for it (BookContext repairs missing accounts too).
  const provision = provisionBusinessAccountsAndWarehouse(uid, uid).catch((err) => {
    console.error('[ChartOfAccounts] provisioning failed for', uid, err);
  });
  if (createdNow) await provision;
}

/** Saves the monthly spending limits. Only valid limits for existing expense accounts are stored. */
export async function saveBudgetLimits(businessId: string, limits: Record<string, number>, accounts: Account[]): Promise<void> {
  try {
    await setDoc(doc(db, 'businesses', businessId, 'preferences', 'budgets'), {
      businessId,
      limits: cleanLimits(limits, accounts),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${businessId}/preferences/budgets`);
  }
}

export async function saveMessageSettings(businessId: string, settings: MessageSettings): Promise<void> {
  const templates: Record<string, string> = {};
  for (const key of TEMPLATE_KEYS) {
    const text = settings.templates[key];
    if (text?.trim()) templates[key] = text.slice(0, MAX_TEMPLATE_LENGTH);
  }
  try {
    await setDoc(doc(db, 'businesses', businessId, 'preferences', 'messaging'), {
      businessId,
      sendAfterSave: Boolean(settings.sendAfterSave),
      mode: settings.mode,
      templates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${businessId}/preferences/messaging`);
  }
}

export async function updateBusinessProfile(
  businessId: string,
  updates: Partial<BusinessProfile>
): Promise<void> {
  const ref = doc(db, 'businesses', businessId);
  try {
    const clean: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.businessName !== undefined) clean.businessName = sanitizeStr(updates.businessName, 120) || 'My Business';
    if (updates.ownerName !== undefined) clean.ownerName = sanitizeStr(updates.ownerName, 100);
    if (updates.businessLogo !== undefined) clean.businessLogo = sanitizeStr(updates.businessLogo, 1200);
    if (updates.email !== undefined) clean.email = sanitizeStr(updates.email, 150);
    if (updates.phone !== undefined) clean.phone = sanitizeStr(updates.phone, 30);
    if (updates.website !== undefined) clean.website = sanitizeStr(updates.website, 150);
    if (updates.address !== undefined) clean.address = sanitizeStr(updates.address, 250);
    if (updates.city !== undefined) clean.city = sanitizeStr(updates.city, 60);
    if (updates.country !== undefined) clean.country = sanitizeStr(updates.country, 80);
    if (updates.ntn !== undefined) clean.ntn = sanitizeStr(updates.ntn, 40);
    if (updates.strn !== undefined) clean.strn = sanitizeStr(updates.strn, 40);
    if (updates.currency !== undefined) clean.currency = sanitizeStr(updates.currency, 10) || 'PKR';
    if (updates.timeZone !== undefined) clean.timeZone = sanitizeStr(updates.timeZone, 60);
    if (updates.language !== undefined) clean.language = normalizeLanguage(updates.language);
    if (
      updates.dateFormat === 'YYYY-MM-DD' ||
      updates.dateFormat === 'DD-MM-YYYY' ||
      updates.dateFormat === 'MM/DD/YYYY'
    ) {
      clean.dateFormat = updates.dateFormat;
    }
    if (updates.numberFormatLocale !== undefined) clean.numberFormatLocale = sanitizeStr(updates.numberFormatLocale, 20);
    if (updates.amountDecimals === 0 || updates.amountDecimals === 1 || updates.amountDecimals === 2) {
      clean.amountDecimals = updates.amountDecimals;
    }
    if (updates.currencySymbol !== undefined) clean.currencySymbol = sanitizeStr(updates.currencySymbol, 6);
    if (updates.inventoryValuationMethod === 'fifo' || updates.inventoryValuationMethod === 'weighted_avg') {
      clean.inventoryValuationMethod = updates.inventoryValuationMethod;
    }
    if (updates.exchangeRates !== undefined) {
      clean.exchangeRates = (updates.exchangeRates || [])
        .filter((r) => r && r.currency && Number(r.rateToBase) > 0)
        .slice(0, 30)
        .map((r) => ({
          currency: sanitizeStr(r.currency.toUpperCase(), 10),
          rateToBase: round2(Math.max(0.0001, Number(r.rateToBase) || 1)),
          updatedDate: sanitizeStr(r.updatedDate || todayISO(), 10),
        }));
    }
    if (updates.financialYearStart !== undefined) clean.financialYearStart = sanitizeStr(updates.financialYearStart, 10);
    if (updates.financialYearEnd !== undefined) clean.financialYearEnd = sanitizeStr(updates.financialYearEnd, 10);
    if (updates.closedThroughDate !== undefined) clean.closedThroughDate = sanitizeStr(updates.closedThroughDate, 10);
    if (updates.taxProfile !== undefined) clean.taxProfile = updates.taxProfile;
    if (updates.registrationDetails !== undefined) clean.registrationDetails = updates.registrationDetails;
    if (updates.invoiceFooter !== undefined) clean.invoiceFooter = sanitizeStr(updates.invoiceFooter, 300);
    if (updates.defaultTerms !== undefined) clean.defaultTerms = sanitizeStr(updates.defaultTerms, 1000);
    if (updates.bankDetails !== undefined) clean.bankDetails = sanitizeStr(updates.bankDetails, 400);
    if (updates.defaultTemplateId !== undefined) clean.defaultTemplateId = sanitizeStr(updates.defaultTemplateId, 128);
    if (updates.enableYearPrefix !== undefined) clean.enableYearPrefix = Boolean(updates.enableYearPrefix);
    if (updates.prefixes !== undefined) clean.prefixes = updates.prefixes;
    if (updates.sequences !== undefined) clean.sequences = updates.sequences;

    await updateDoc(ref, clean);

    // Sync denormalized membership card for actor if present
    const actorUid = getActorUid();
    if (actorUid && (updates.businessName || updates.currency || updates.country || updates.businessLogo !== undefined)) {
      const mRef = doc(db, 'users', actorUid, 'businessMemberships', businessId);
      const mSnap = await getDoc(mRef);
      if (mSnap.exists()) {
        const sync: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (updates.businessName) sync.businessName = sanitizeStr(updates.businessName, 120);
        if (updates.currency) sync.currency = sanitizeStr(updates.currency, 10);
        if (updates.country !== undefined) sync.country = sanitizeStr(updates.country, 80);
        if (updates.businessLogo !== undefined) sync.businessLogo = sanitizeStr(updates.businessLogo, 1200);
        await updateDoc(mRef, sync);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${businessId}`);
  }
}

export async function syncUserProfile(
  uid: string,
  updates: { displayName?: string; phone?: string; profileImage?: string; activeBusinessId?: string }
): Promise<void> {
  const ref = doc(db, 'users', uid);
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) clean.displayName = sanitizeStr(updates.displayName, 120) || 'User';
    if (updates.phone !== undefined) clean.phone = sanitizeStr(updates.phone, 30);
    if (updates.profileImage !== undefined) clean.profileImage = sanitizeStr(updates.profileImage, 1200);
    if (updates.activeBusinessId !== undefined) clean.activeBusinessId = sanitizeStr(updates.activeBusinessId, 128);
    await updateDoc(ref, clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function createNewBusiness(
  user: User,
  input: {
    businessName: string;
    currency: string;
    country?: string;
    timeZone?: string;
    language?: AppLanguage;
    address?: string;
    city?: string;
    phone?: string;
    email?: string;
    ntn?: string;
    strn?: string;
    businessLogo?: string;
    taxSystem?: string;
    registrationNumber?: string;
  }
): Promise<BusinessProfile> {
  const businessId = generateSafeId('biz');
  try {
    const payload = buildBusinessProfilePayload(businessId, user, {
      ownerId: user.uid,
      businessName: input.businessName,
      currency: input.currency,
      country: input.country || 'Pakistan',
      timeZone: input.timeZone || 'Asia/Karachi',
      language: input.language || 'en',
      address: input.address || '',
      city: input.city || '',
      phone: input.phone || '',
      email: input.email || user.email || '',
      ntn: input.ntn || '',
      strn: input.strn || '',
      businessLogo: input.businessLogo || '',
      taxProfile: {
        isTaxRegistered: Boolean(input.ntn || input.taxSystem),
        taxSystem: sanitizeStr(input.taxSystem || 'GST / VAT', 60),
        taxOffice: '',
      },
      registrationDetails: {
        registrationType: 'Business Registration',
        registrationNumber: sanitizeStr(input.registrationNumber || '', 60),
        jurisdiction: sanitizeStr(input.country || 'Pakistan', 80),
      },
      migrationVersion: 2,
    });

    await setDoc(doc(db, 'businesses', businessId), payload);

    const batch = writeBatch(db);
    batch.set(doc(db, 'businesses', businessId, 'members', user.uid), {
      uid: user.uid,
      businessId,
      userId: user.uid,
      email: sanitizeStr((user.email || '').toLowerCase(), 150) || 'owner@hisabpro.local',
      displayName: sanitizeStr(user.displayName || 'Owner', 120),
      role: 'Owner',
      customRoleName: '',
      permissions: ROLE_PERMISSION_PRESETS.Owner,
      status: 'active',
      invitedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', user.uid, 'businessMemberships', businessId), {
      businessId,
      userId: user.uid,
      businessName: sanitizeStr(input.businessName, 120) || 'New Business',
      ownerId: user.uid,
      role: 'Owner',
      customRoleName: '',
      status: 'active',
      currency: sanitizeStr(input.currency, 10) || 'PKR',
      country: sanitizeStr(input.country || 'Pakistan', 80),
      businessLogo: sanitizeStr(input.businessLogo || '', 1200),
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', user.uid), {
      activeBusinessId: businessId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await provisionBusinessAccountsAndWarehouse(businessId, user.uid);
    return payload as unknown as BusinessProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${businessId}`);
  }
}

export async function inviteTeamMember(
  business: BusinessProfile,
  actor: User,
  params: {
    inviteeEmail: string;
    inviteeName?: string;
    role: BusinessRole;
    customRoleName?: string;
    permissions?: Partial<RolePermissions>;
  }
): Promise<BusinessInvitation> {
  const businessId = business.businessId || business.userId;
  const cleanEmail = sanitizeStr(params.inviteeEmail.toLowerCase(), 150);
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  if (params.role === 'Owner') {
    throw new Error('Owner role cannot be assigned via invitations.');
  }

  const normalizedPerms = normalizeRolePermissions(params.role, params.permissions);
  const inviteId = generateSafeId('inv');

  try {
    const fn = httpsCallable<Record<string, unknown>, { inviteId: string }>(
      functions,
      'inviteBusinessMember'
    );
    const res = await fn({
      businessId,
      inviteeEmail: cleanEmail,
      inviteeName: sanitizeStr(params.inviteeName || '', 120),
      role: params.role,
      customRoleName: sanitizeStr(params.customRoleName || '', 60),
      permissions: normalizedPerms,
    });
    if (res.data?.inviteId) {
      return {
        id: res.data.inviteId,
        businessId,
        businessName: business.businessName,
        ownerId: business.ownerId || business.userId,
        inviteeEmail: cleanEmail,
        inviteeName: sanitizeStr(params.inviteeName || '', 120),
        role: params.role,
        customRoleName: sanitizeStr(params.customRoleName || '', 60),
        permissions: normalizedPerms,
        status: 'pending',
        invitedBy: actor.uid,
        invitedByName: sanitizeStr(actor.displayName || actor.email || '', 120),
      };
    }
  } catch {
    // Fallback to rules-protected client creation when Cloud Functions are not deployed locally
  }

  const payload = {
    id: inviteId,
    businessId,
    businessName: sanitizeStr(business.businessName, 120),
    ownerId: business.ownerId || business.userId,
    inviteeEmail: cleanEmail,
    inviteeName: sanitizeStr(params.inviteeName || '', 120),
    role: params.role,
    customRoleName: sanitizeStr(params.customRoleName || '', 60),
    permissions: normalizedPerms,
    status: 'pending' as const,
    invitedBy: actor.uid,
    invitedByName: sanitizeStr(actor.displayName || actor.email || '', 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'businessInvites', inviteId), payload);
    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
      id: logId,
      userId: actor.uid,
      businessId,
      action: 'INVITE_TEAM_MEMBER',
      entityType: 'Member',
      entityId: inviteId,
      summary: sanitizeStr(`Invited ${cleanEmail} as ${params.role}`, 300),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return payload as unknown as BusinessInvitation;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businessInvites/${inviteId}`);
  }
}

export async function acceptBusinessInvitation(
  invite: BusinessInvitation,
  user: User
): Promise<void> {
  try {
    const fn = httpsCallable<{ inviteId: string }, { businessId: string }>(
      functions,
      'acceptBusinessInvitation'
    );
    await fn({ inviteId: invite.id });
    return;
  } catch {
    // Fallback to verified Firestore client transaction protected by invite rules
  }

  try {
    // Someone who is not yet a member may not read the business; the defaults below are used then.
    let bizData: Partial<BusinessProfile> = {};
    try {
      const bizSnap = await getDoc(doc(db, 'businesses', invite.businessId));
      if (bizSnap.exists()) bizData = bizSnap.data() as Partial<BusinessProfile>;
    } catch {
      // Permission denied before joining.
    }
    const batch = writeBatch(db);

    batch.set(doc(db, 'businesses', invite.businessId, 'members', user.uid), {
      uid: user.uid,
      businessId: invite.businessId,
      userId: user.uid,
      email: sanitizeStr((user.email || '').toLowerCase(), 150),
      displayName: sanitizeStr(user.displayName || user.email?.split('@')[0] || 'Member', 120),
      role: invite.role,
      customRoleName: sanitizeStr(invite.customRoleName || '', 60),
      permissions: normalizeRolePermissions(invite.role, invite.permissions),
      status: 'active',
      invitedBy: invite.invitedBy,
      inviteId: invite.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'users', user.uid, 'businessMemberships', invite.businessId), {
      businessId: invite.businessId,
      userId: user.uid,
      businessName: sanitizeStr(invite.businessName, 120),
      ownerId: invite.ownerId,
      role: invite.role,
      customRoleName: sanitizeStr(invite.customRoleName || '', 60),
      status: 'active',
      currency: sanitizeStr(bizData.currency || 'PKR', 10) || 'PKR',
      country: sanitizeStr(bizData.country || '', 80),
      businessLogo: sanitizeStr(bizData.businessLogo || '', 1200),
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'businessInvites', invite.id), {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'users', user.uid), {
      activeBusinessId: invite.businessId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businessInvites/${invite.id}`);
  }
}

export async function revokeBusinessInvitation(inviteId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'businessInvites', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businessInvites/${inviteId}`);
  }
}

export async function updateTeamMemberRole(
  businessId: string,
  member: BusinessMember,
  params: {
    role: BusinessRole;
    customRoleName?: string;
    permissions: Partial<RolePermissions>;
    status?: 'active' | 'suspended';
  }
): Promise<void> {
  if (member.role === 'Owner' || params.role === 'Owner') {
    throw new Error('Owner role cannot be modified here.');
  }
  const normalizedPerms = normalizeRolePermissions(params.role, params.permissions);
  const nextStatus = params.status || member.status || 'active';

  try {
    const fn = httpsCallable<Record<string, unknown>, { success: boolean }>(
      functions,
      'updateMemberRole'
    );
    await fn({
      businessId,
      targetUid: member.uid,
      role: params.role,
      customRoleName: sanitizeStr(params.customRoleName || '', 60),
      permissions: normalizedPerms,
      status: nextStatus,
    });
    return;
  } catch {
    // Fallback to rules-protected client batch
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'businesses', businessId, 'members', member.uid), {
      role: params.role,
      customRoleName: sanitizeStr(params.customRoleName || '', 60),
      permissions: normalizedPerms,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', member.uid, 'businessMemberships', businessId), {
      role: params.role,
      customRoleName: sanitizeStr(params.customRoleName || '', 60),
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    const actorUid = getActorUid(businessId);
    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
      id: logId,
      userId: actorUid,
      businessId,
      action: 'UPDATE_MEMBER_ROLE',
      entityType: 'Member',
      entityId: member.uid,
      summary: sanitizeStr(`Updated ${member.email} to ${params.role} (${nextStatus})`, 300),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${businessId}/members/${member.uid}`);
  }
}

export async function removeTeamMember(businessId: string, member: BusinessMember): Promise<void> {
  if (member.role === 'Owner') {
    throw new Error('Cannot remove the business Owner.');
  }
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'businesses', businessId, 'members', member.uid));
    batch.delete(doc(db, 'users', member.uid, 'businessMemberships', businessId));
    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
      id: logId,
      userId: getActorUid(businessId),
      businessId,
      action: 'REMOVE_TEAM_MEMBER',
      entityType: 'Member',
      entityId: member.uid,
      summary: sanitizeStr(`Removed team member ${member.email}`, 300),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${businessId}/members/${member.uid}`);
  }
  // Invitations still waiting for this email would let the removed person join again. The rules only allow
  // listing invitations one owns or sent, so both are asked for.
  try {
    const actorUid = getActorUid(businessId);
    const email = (member.email || '').toLowerCase();
    const found = await Promise.all(
      (['ownerId', 'invitedBy'] as const).map((field) =>
        getDocs(query(collection(db, 'businessInvites'), where(field, '==', actorUid), where('inviteeEmail', '==', email)))
      )
    );
    const pending = new Set<string>();
    for (const snap of found) {
      for (const d of snap.docs) {
        const invite = d.data() as { businessId?: string; status?: string };
        if (invite.businessId === businessId && invite.status === 'pending') pending.add(d.id);
      }
    }
    await Promise.all([...pending].map((id) => revokeBusinessInvitation(id)));
  } catch (error) {
    console.warn('[Team] pending invitations of the removed member were not revoked', error);
  }
}

export async function createAccount(
  uid: string,
  data: {
    name: string;
    category: AccountCategory;
    subGroup?: string;
    groupName?: string;
    openingBalance: number;
    openingType: 'Dr' | 'Cr';
    phone?: string;
    address?: string;
    ntn?: string;
    notes?: string;
    accountCode?: string;
  }
): Promise<Account> {
  if (!uid) throw new Error('No active business selected. Please reload and try again.');
  const cleanName = sanitizeStr(data.name, 120);
  if (!cleanName) throw new Error('Account name is required.');
  if (!data.category) throw new Error('Account category is required.');

  // Duplicate guard: same name in the same category under the same business.
  try {
    const existing = await localBusinessSubDocs(uid, 'accounts');
    const dup = existing
      .map((d) => d.data() as Account)
      .find(
        (a) =>
          a.category === data.category &&
          (a.name || '').trim().toLowerCase() === cleanName.trim().toLowerCase()
      );
    if (dup) {
      throw new Error(
        `An account named "${dup.name}" already exists under ${data.category}${dup.isActive === false ? ' (deleted — restore it from "Show deleted" instead)' : ''}.`
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('An account named')) throw error;
    handleFirestoreError(error, OperationType.LIST, `businesses/${uid}/accounts`);
  }

  const id = generateSafeId('acc');
  const actorUid = getActorUid(uid);
  const ref = doc(db, 'businesses', uid, 'accounts', id);
  const payload = {
    id,
    userId: actorUid,
    businessId: uid,
    name: cleanName,
    category: data.category,
    subGroup: sanitizeStr(data.subGroup, 80),
    groupName: sanitizeStr(data.groupName, 80),
    accountCode: sanitizeStr(data.accountCode, 20),
    openingBalance: round2(Math.max(0, Number(data.openingBalance) || 0)),
    openingType: data.openingType,
    phone: sanitizeStr(data.phone, 30),
    address: sanitizeStr(data.address, 250),
    ntn: sanitizeStr(data.ntn, 40),
    notes: sanitizeStr(data.notes, 300),
    isSystem: false,
    systemCode: '',
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(ref, payload);
    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
      id: logId,
      userId: actorUid,
      businessId: uid,
      action: 'CREATE_ACCOUNT',
      entityType: 'Account',
      entityId: id,
      summary: sanitizeStr(`Created ${data.category} account: ${payload.name}`, 300),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${uid}/accounts/${id}`);
  }

  // commit() resolves only when the server has accepted the write (and rejects otherwise).
  return payload as unknown as Account;
}

/** Lists account ids referenced by any posting/master record — such accounts must never be hard-deleted. */
async function isAccountReferenced(businessId: string, accountId: string): Promise<boolean> {
  const checks: Array<[string, string]> = [
    ['journalEntries', 'accountId'],
    ['vouchers', 'partyAccountId'],
    ['vouchers', 'primaryAccountId'],
    ['vouchers', 'paymentAccountId'],
    ['customers', 'accountId'],
    ['suppliers', 'accountId'],
    ['payments', 'paymentAccountId'],
    ['expenses', 'expenseAccountId'],
    ['expenses', 'paymentAccountId'],
    ['proformaInvoices', 'partyAccountId'],
    ['quotations', 'partyAccountId'],
    ['estimates', 'partyAccountId'],
    ['deliveryChallans', 'partyAccountId'],
    ['salesOrders', 'partyAccountId'],
    ['purchaseOrders', 'partyAccountId'],
    ['recurringInvoices', 'partyAccountId'],
  ];
  const lookups = checks.map(async ([col, field]) => {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', businessId, col),
        where('businessId', '==', businessId),
        where(field, '==', accountId)
      )
    );
    // A customer / supplier profile created together with this account is part of it, not a use of it.
    const ownProfile = col === 'customers' || col === 'suppliers';
    return snap.docs.some((d) => !ownProfile || d.id !== accountId);
  });
  // Legacy personal workspace documents may lack businessId — fall back to a userId-scoped check.
  const actorUid = getActorUid(businessId);
  if (businessId === actorUid) {
    lookups.push(
      getDocs(
        query(
          collection(db, 'businesses', businessId, 'journalEntries'),
          where('userId', '==', actorUid),
          where('accountId', '==', accountId)
        )
      ).then((snap) => !snap.empty)
    );
  }
  return (await Promise.all(lookups)).some(Boolean);
}

/** Safe alternative to deleting: hides the account from selectors and blocks new postings. */
export async function setAccountActive(
  businessId: string,
  account: Account,
  active: boolean
): Promise<Account> {
  if (!active && account.isSystem) {
    throw new Error('System ledger accounts cannot be deactivated — the posting engine depends on them.');
  }
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'accounts', account.id), {
      isActive: active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${businessId}/accounts/${account.id}`);
  }
  return { ...account, isActive: active };
}

export async function updateAccount(
  uid: string,
  accountId: string,
  data: Partial<Account>
): Promise<void> {
  const ref = doc(db, 'businesses', uid, 'accounts', accountId);
  let current: Account;
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Account no longer exists. Refresh and try again.');
    current = snap.data() as Account;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Account no longer exists')) throw error;
    handleFirestoreError(error, OperationType.GET, `businesses/${uid}/accounts/${accountId}`);
  }
  const cleanName = sanitizeStr(data.name, 120);
  if (!cleanName) throw new Error('Account name is required.');
  if (current.isSystem && data.category && data.category !== current.category) {
    throw new Error(`"${current.name}" is a system ledger account; its category cannot be changed.`);
  }
  const openingBalance = round2(Math.max(0, Number(data.openingBalance) || 0));
  const changesBooks =
    openingBalance !== round2(Number(current.openingBalance) || 0) ||
    (openingBalance !== 0 && (data.openingType || 'Dr') !== current.openingType) ||
    Boolean(data.category && !current.isSystem && data.category !== current.category);
  if (changesBooks) {
    const closed = String((await getDoc(doc(db, 'businesses', uid))).data()?.closedThroughDate || '');
    if (closed) {
      throw new Error(
        `The books are closed through ${closed}. Opening balance and category of an account cannot be changed now.`
      );
    }
  }
  try {
    const clean: Record<string, unknown> = {
      name: cleanName,
      category: current.isSystem ? current.category : data.category || current.category,
      openingBalance,
      openingType: data.openingType || 'Dr',
      phone: sanitizeStr(data.phone, 30),
      address: sanitizeStr(data.address, 250),
      ntn: sanitizeStr(data.ntn, 40),
      notes: sanitizeStr(data.notes, 300),
      updatedAt: serverTimestamp(),
    };
    if (data.subGroup !== undefined) clean.subGroup = sanitizeStr(data.subGroup, 80);
    if (data.groupName !== undefined) clean.groupName = sanitizeStr(data.groupName, 80);
    if (data.whatsappNumber !== undefined) clean.whatsappNumber = sanitizeStr(data.whatsappNumber, 30);
    if (data.email !== undefined) clean.email = sanitizeStr(data.email, 150);
    if (data.businessName !== undefined) clean.businessName = sanitizeStr(data.businessName, 120);
    if (data.city !== undefined) clean.city = sanitizeStr(data.city, 60);
    if (data.country !== undefined) clean.country = sanitizeStr(data.country, 80);
    if (data.creditLimit !== undefined) clean.creditLimit = round2(Math.max(0, Number(data.creditLimit) || 0));
    if (data.paymentTerms !== undefined) clean.paymentTerms = sanitizeStr(data.paymentTerms, 80);
    if (data.accountCode !== undefined) clean.accountCode = sanitizeStr(data.accountCode, 20);
    await updateDoc(ref, clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${uid}/accounts/${accountId}`);
  }
}

export async function deleteAccount(uid: string, accountId: string): Promise<void> {
  const ref = doc(db, 'businesses', uid, 'accounts', accountId);
  const findProfiles = (col: string) =>
    getDocs(
      query(
        collection(db, 'businesses', uid, col),
        where('businessId', '==', uid),
        where('accountId', '==', accountId)
      )
    );
  let profiles: Awaited<ReturnType<typeof findProfiles>>[] = [];
  try {
    const [snap, referenced, ...found] = await Promise.all([
      getDoc(ref),
      isAccountReferenced(uid, accountId),
      findProfiles('customers'),
      findProfiles('suppliers'),
    ]);
    profiles = found;
    if (!snap.exists()) return;
    if ((snap.data() as Account).isSystem) {
      throw new Error('System ledger accounts cannot be deleted.');
    }
    if (referenced) {
      throw new Error(
        'This account is used by existing transactions or records and cannot be deleted. Deactivate it instead to hide it from new entries.'
      );
    }
  } catch (error) {
    if (error instanceof Error && /cannot be deleted/.test(error.message)) throw error;
    handleFirestoreError(error, OperationType.GET, `businesses/${uid}/accounts/${accountId}`);
  }
  try {
    const batch = writeBatch(db);
    profiles.forEach((found) => found.docs.forEach((d) => batch.delete(d.ref)));
    batch.delete(ref);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/accounts/${accountId}`);
  }
}

/**
 * Deleting an account: an unused one is erased. One with entries cannot be erased without breaking
 * the books, so it is only taken off the lists.
 */
export async function removeAccount(
  businessId: string,
  account: Account,
  hasEntries = false
): Promise<'erased' | 'hidden'> {
  if (!hasEntries) {
    try {
      await deleteAccount(businessId, account.id);
      return 'erased';
    } catch (error) {
      if (!(error instanceof Error && /cannot be deleted/.test(error.message))) throw error;
    }
  }
  await setAccountActive(businessId, account, false);
  return 'hidden';
}

export interface CreateCustomerInput {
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
  source: 'manual' | 'phone_contact';
}

function buildCustomerPayloads(uid: string, input: CreateCustomerInput, id: string) {
  const actorUid = getActorUid(uid);
  const cleanName = sanitizeStr(input.customerName, 120);
  const cleanBusinessName = sanitizeStr(input.businessName, 120);
  const cleanGroup = sanitizeStr(input.groupName, 80);
  const cleanPhone = sanitizeStr(input.phone, 30);
  const cleanWhatsapp = sanitizeStr(input.whatsappNumber, 30);
  const cleanEmail = sanitizeStr(input.email, 150);
  const cleanAddress = sanitizeStr(input.address, 250);
  const cleanCity = sanitizeStr(input.city, 60);
  const cleanCountry = sanitizeStr(input.country, 80);
  const cleanTax = sanitizeStr(input.taxNumber, 40);
  const cleanTerms = sanitizeStr(input.paymentTerms, 80);
  const cleanNotes = sanitizeStr(input.notes, 300);
  const openingBal = round2(Math.max(0, Number(input.openingBalance) || 0));
  const creditLim = round2(Math.max(0, Number(input.creditLimit) || 0));

  const accountPayload = {
    id,
    userId: actorUid,
    businessId: uid,
    name: cleanName,
    category: 'Customers' as AccountCategory,
    groupName: cleanGroup,
    openingBalance: openingBal,
    openingType: 'Dr' as const,
    phone: cleanPhone,
    whatsappNumber: cleanWhatsapp,
    email: cleanEmail,
    businessName: cleanBusinessName,
    address: cleanAddress,
    city: cleanCity,
    country: cleanCountry,
    ntn: cleanTax,
    creditLimit: creditLim,
    paymentTerms: cleanTerms,
    notes: cleanNotes,
    source: input.source,
    isSystem: false,
    systemCode: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const customerPayload = {
    customerId: id,
    userId: actorUid,
    businessId: uid,
    accountId: id,
    customerName: cleanName,
    businessName: cleanBusinessName,
    groupName: cleanGroup,
    phone: cleanPhone,
    whatsappNumber: cleanWhatsapp,
    email: cleanEmail,
    address: cleanAddress,
    city: cleanCity,
    country: cleanCountry,
    taxNumber: cleanTax,
    openingBalance: openingBal,
    creditLimit: creditLim,
    paymentTerms: cleanTerms,
    notes: cleanNotes,
    source: input.source,
    createdBy: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  return { accountPayload, customerPayload };
}

export async function createCustomerWithAccount(
  uid: string,
  input: CreateCustomerInput
): Promise<{ account: Account; customer: CustomerRecord }> {
  const id = generateSafeId('cust');
  const actorUid = getActorUid(uid);
  const { accountPayload, customerPayload } = buildCustomerPayloads(uid, input, id);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'businesses', uid, 'accounts', id), accountPayload);
    batch.set(doc(db, 'businesses', uid, 'customers', id), customerPayload);
    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
      id: logId,
      userId: actorUid,
      businessId: uid,
      action: input.source === 'phone_contact' ? 'IMPORT_CUSTOMER_CONTACT' : 'CREATE_CUSTOMER',
      entityType: 'Customer',
      entityId: id,
      summary: sanitizeStr(
        `Created customer (${input.source}): ${customerPayload.customerName} (${customerPayload.phone || 'no phone'})`,
        300
      ),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      account: accountPayload as unknown as Account,
      customer: customerPayload as unknown as CustomerRecord,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${uid}/customers/${id}`);
  }
}

export async function createMultipleCustomersWithAccounts(
  uid: string,
  inputs: CreateCustomerInput[]
): Promise<Array<{ account: Account; customer: CustomerRecord }>> {
  if (inputs.length === 0) return [];
  const actorUid = getActorUid(uid);
  const results: Array<{ account: Account; customer: CustomerRecord }> = [];
  for (let i = 0; i < inputs.length; i += 100) {
    const slice = inputs.slice(i, i + 100);
    const batch = writeBatch(db);
    for (const input of slice) {
      const id = generateSafeId('cust');
      const { accountPayload, customerPayload } = buildCustomerPayloads(uid, input, id);
      batch.set(doc(db, 'businesses', uid, 'accounts', id), accountPayload);
      batch.set(doc(db, 'businesses', uid, 'customers', id), customerPayload);
      const logId = generateSafeId('log');
      batch.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
        id: logId,
        userId: actorUid,
        businessId: uid,
        action: input.source === 'phone_contact' ? 'IMPORT_CUSTOMER_CONTACT' : 'CREATE_CUSTOMER',
        entityType: 'Customer',
        entityId: id,
        summary: sanitizeStr(
          `Imported customer (${input.source}): ${customerPayload.customerName}`,
          300
        ),
        createdAt: serverTimestamp(),
      });
      results.push({
        account: accountPayload as unknown as Account,
        customer: customerPayload as unknown as CustomerRecord,
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `businesses/${uid}/customers`);
    }
  }
  return results;
}

export async function saveTaxRate(
  uid: string,
  data: { id?: string; name: string; rate: number; taxType: TaxRate['taxType']; isActive: boolean }
): Promise<void> {
  const id = data.id || generateSafeId('tax');
  const actorUid = getActorUid(uid);
  const ref = doc(db, 'businesses', uid, 'taxRates', id);
  try {
    if (data.id) {
      await updateDoc(ref, {
        name: sanitizeStr(data.name, 80),
        rate: round2(Math.min(100, Math.max(0, Number(data.rate) || 0))),
        taxType: data.taxType,
        isActive: data.isActive,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id,
        userId: actorUid,
        businessId: uid,
        name: sanitizeStr(data.name, 80),
        rate: round2(Math.min(100, Math.max(0, Number(data.rate) || 0))),
        taxType: data.taxType,
        isActive: data.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/taxRates/${id}`);
  }
}

export async function deleteTaxRate(uid: string, taxId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', uid, 'taxRates', taxId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/taxRates/${taxId}`);
  }
}

export async function createProductCategory(uid: string, name: string): Promise<void> {
  const id = generateSafeId('cat');
  const actorUid = getActorUid(uid);
  try {
    await setDoc(doc(db, 'businesses', uid, 'categories', id), {
      id,
      userId: actorUid,
      businessId: uid,
      name: sanitizeStr(name, 80),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${uid}/categories/${id}`);
  }
}

export async function deleteProductCategory(uid: string, categoryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', uid, 'categories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/categories/${categoryId}`);
  }
}

/** Sets only the barcode of an existing product. */
export async function setProductBarcode(businessId: string, productId: string, barcode: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'products', productId), {
      barcode: sanitizeStr(barcode, 60),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${businessId}/products/${productId}`);
  }
}

export async function saveProduct(
  uid: string,
  data: {
    id?: string;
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
  }
): Promise<Product> {
  const isNew = !data.id;
  const id = data.id || generateSafeId('prd');
  const actorUid = getActorUid(uid);
  const ref = doc(db, 'businesses', uid, 'products', id);

  try {
    const batch = writeBatch(db);
    const productPayload: Record<string, unknown> = {
      id,
      userId: actorUid,
      businessId: uid,
      name: sanitizeStr(data.name, 120),
      sku: sanitizeStr(data.sku, 60),
      barcode: sanitizeStr(data.barcode, 60),
      category: sanitizeStr(data.category, 80),
      unit: sanitizeStr(data.unit || 'Pcs', 20),
      secondaryUnit: sanitizeStr(data.secondaryUnit, 20),
      variant: sanitizeStr(data.variant, 80),
      imageUrl: sanitizeStr(data.imageUrl, 20000),
      purchaseRate: round2(Math.max(0, Number(data.purchaseRate) || 0)),
      saleRate: round2(Math.max(0, Number(data.saleRate) || 0)),
      wholesaleRate: round2(Math.max(0, Number(data.wholesaleRate) || 0)),
      taxRateId: sanitizeStr(data.taxRateId, 128),
      openingStock: round2(Math.max(0, Number(data.openingStock) || 0)),
      currentStock: isNew
        ? round2(Math.max(0, Number(data.openingStock) || 0))
        : round2(Number(data.currentStock) || 0),
      minStock: round2(Math.max(0, Number(data.minStock) || 0)),
      maxStock: round2(Math.max(0, Number(data.maxStock) || 0)),
      batchNumber: sanitizeStr(data.batchNumber, 60),
      expiryDate: sanitizeStr(data.expiryDate, 10),
      serialNumbers: (data.serialNumbers || [])
        .map((s) => sanitizeStr(s, 60))
        .filter(Boolean)
        .slice(0, 100),
      valuationMethod: data.valuationMethod === 'fifo' ? 'fifo' : 'weighted_avg',
      location: sanitizeStr(data.location || 'Main Warehouse', 80),
    };

    if (Number(data.conversionFactor) > 0) {
      productPayload.conversionFactor = round2(Number(data.conversionFactor));
    }

    if (isNew) {
      const openingQty = productPayload.openingStock as number;
      batch.set(ref, {
        ...productPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (openingQty > 0) {
        const mvId = generateSafeId('stk');
        batch.set(doc(db, 'businesses', uid, 'stockMovements', mvId), {
          id: mvId,
          userId: actorUid,
          businessId: uid,
          productId: id,
          productName: productPayload.name,
          movementType: 'in',
          quantity: openingQty,
          rate: productPayload.purchaseRate,
          voucherId: '',
          voucherNumber: 'OPENING',
          fromLocation: '',
          toLocation: productPayload.location,
          batchNumber: sanitizeStr(data.batchNumber, 60),
          expiryDate: sanitizeStr(data.expiryDate, 10),
          date: todayISO(),
          notes: 'Opening Stock',
          createdAt: serverTimestamp(),
        });
      }
    } else {
      const updateFields: Record<string, unknown> = {
        name: productPayload.name,
        sku: productPayload.sku,
        barcode: productPayload.barcode,
        category: productPayload.category,
        unit: productPayload.unit,
        secondaryUnit: productPayload.secondaryUnit,
        variant: productPayload.variant,
        imageUrl: productPayload.imageUrl,
        purchaseRate: productPayload.purchaseRate,
        saleRate: productPayload.saleRate,
        wholesaleRate: productPayload.wholesaleRate,
        taxRateId: productPayload.taxRateId,
        openingStock: productPayload.openingStock,
        minStock: productPayload.minStock,
        maxStock: productPayload.maxStock,
        batchNumber: productPayload.batchNumber,
        expiryDate: productPayload.expiryDate,
        serialNumbers: productPayload.serialNumbers,
        valuationMethod: productPayload.valuationMethod,
        location: productPayload.location,
        updatedAt: serverTimestamp(),
      };
      if (productPayload.conversionFactor) {
        updateFields.conversionFactor = productPayload.conversionFactor;
      }
      batch.update(ref, updateFields);
    }
    await batch.commit();
    return productPayload as unknown as Product;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/products/${id}`);
  }
}

export async function deleteProduct(uid: string, productId: string): Promise<void> {
  const ofProduct = async (subCol: string) =>
    (await queryBusinessSubDocs(uid, subCol)).filter((d) => d.data().productId === productId);
  const [movements, invoiceLines] = await Promise.all([ofProduct('stockMovements'), ofProduct('invoiceItems')]);
  // Opening stock belongs to the product itself; anything else is history that must keep its product.
  if (invoiceLines.length > 0 || movements.some((d) => d.data().voucherNumber !== 'OPENING')) {
    throw new Error('This product has sales, purchase or stock history, so it cannot be deleted.');
  }
  try {
    const batch = writeBatch(db);
    movements.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'businesses', uid, 'products', productId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/products/${productId}`);
  }
}

export async function recordStockMovement(
  uid: string,
  params: {
    product: Product;
    movementType: 'in' | 'out' | 'adjustment' | 'transfer' | 'damaged' | 'count';
    quantity: number;
    physicalCount?: number;
    rate: number;
    date: string;
    fromLocation?: string;
    toLocation?: string;
    batchNumber?: string;
    expiryDate?: string;
    serialNumber?: string;
    notes?: string;
    /** Chart of accounts; with postToLedger the value change is journalised. */
    accounts?: Account[];
    /** Actor may post journal vouchers (createInvoices/postJournals). Otherwise quantity only. */
    postToLedger?: boolean;
    closedThroughDate?: string;
    /** Warehouse that holds unattributed stock; enables per-warehouse checks. */
    defaultWarehouse?: string;
    /** The entry being edited: cancelled and reversed in the same transaction that records this one. */
    replaces?: Voucher | null;
  }
): Promise<{ delta: number; ledgerPosted: boolean; voucherId: string }> {
  const {
    product,
    movementType,
    quantity,
    physicalCount,
    rate,
    date,
    fromLocation,
    toLocation,
    batchNumber,
    expiryDate,
    serialNumber,
    notes,
    accounts = [],
    postToLedger = false,
    closedThroughDate,
    defaultWarehouse,
    replaces,
  } = params;

  if (!date || date.length !== 10) throw new Error('A valid movement date is required.');
  if (closedThroughDate && date <= closedThroughDate) {
    throw new Error(`Accounting period is locked through ${closedThroughDate}. Choose a later date.`);
  }
  if (
    movementType !== 'count' &&
    movementType !== 'transfer' &&
    !(Math.abs(Number(quantity) || 0) > 0)
  ) {
    throw new Error('Quantity must be greater than zero.');
  }

  // Per-warehouse quantities come from this product's movement history.
  let atSource: number | null = null;
  if (defaultWarehouse && (movementType === 'transfer' || movementType === 'count')) {
    const history = (await queryBusinessSubDocs(uid, 'stockMovements')).map((d) => d.data() as StockMovement);
    // An entry being replaced counts as already taken back.
    const own = replaces ? history.filter((m) => m.voucherId === replaces.id && m.productId === product.id) : [];
    const ownChange = own.reduce(
      (s, m) =>
        s + (m.movementType === 'in' ? Math.abs(m.quantity) : m.movementType === 'adjustment' ? Number(m.quantity) || 0 : -Math.abs(m.quantity)),
      0
    );
    const split = computeWarehouseStock({
      product: { ...product, currentStock: round2((Number(product.currentStock) || 0) - ownChange) },
      movements: replaces ? history.filter((m) => m.voucherId !== replaces.id) : history,
      defaultWarehouse,
    });
    atSource = split.get(fromLocation || defaultWarehouse) || 0;
  }
  if (movementType === 'transfer') {
    const qty = Math.abs(Number(quantity) || 0);
    if (!(qty > 0)) throw new Error('Enter the quantity to transfer.');
    if (!fromLocation || !toLocation || fromLocation === toLocation) {
      throw new Error('Choose two different warehouses.');
    }
    if (atSource !== null && qty > atSource + 0.0001) {
      throw new Error(`Only ${atSource} ${product.unit || ''} of "${product.name}" is in ${fromLocation}.`);
    }
  }

  const actorUid = getActorUid(uid);
  const mvId = generateSafeId('stk');
  const productRef = doc(db, 'businesses', uid, 'products', product.id);
  const result = { delta: 0, ledgerPosted: false, voucherId: '' };

  try {
    await runTransaction(db, async (tx) => {
      // Live stock — never compute from a possibly stale screen copy.
      const snap = await tx.get(productRef);
      if (!snap.exists()) throw new Error(`Product "${product.name}" no longer exists.`);
      // Editing: worked out as if the old entry were already reversed, and both are written together.
      const reversal = replaces ? await readReversal(tx, uid, replaces.id, { reason: EDIT_REASON }) : null;
      if (replaces && !reversal) {
        throw new Error('This entry was already edited or cancelled. Close this screen and open it again.');
      }
      const reversed = reversal?.products.get(product.id);
      const live = {
        ...(snap.data() as Product),
        ...(reversed ? { currentStock: reversed.currentStock } : {}),
        ...(reversed?.purchaseRate !== undefined ? { purchaseRate: reversed.purchaseRate } : {}),
      } as Product;
      const liveStock = Number(live.currentStock) || 0;

      let delta = 0;
      let storedQty = round2(quantity);
      if (movementType === 'in') {
        delta = Math.abs(quantity);
      } else if (movementType === 'out' || movementType === 'damaged') {
        delta = -Math.abs(quantity);
        storedQty = round2(Math.abs(quantity));
      } else if (movementType === 'adjustment') {
        delta = Number(quantity) || 0;
      } else if (movementType === 'count') {
        const counted = round2(Math.max(0, Number(physicalCount ?? quantity) || 0));
        // A count is for one warehouse: compare with what that warehouse should hold.
        delta = round2(counted - (atSource ?? liveStock));
        storedQty = delta;
      }
      delta = round2(delta);
      result.delta = delta;

      // Value at cost: the entered rate, else the product's purchase rate.
      const unitCost = Number(rate) > 0 ? Number(rate) : Number(live.purchaseRate) || 0;
      const ledgerLines =
        postToLedger && movementType !== 'transfer' && delta !== 0
          ? buildStockAdjustmentJournalLines({
              deltaQty: delta,
              unitCost,
              accounts,
              // Stock that just arrives is not profit: it goes to the owner's capital.
              gainFrom: movementType === 'in' ? 'OWNER_CAPITAL' : undefined,
              narration: `${movementType.toUpperCase()} ${Math.abs(delta)} ${live.unit || ''} ${live.name}`.trim(),
            })
          : [];

      if (ledgerLines.length > 0) {
        // Every referenced ledger account must exist and be active right now.
        const accSnaps = await Promise.all(
          ledgerLines.map((l) => tx.get(doc(db, 'businesses', uid, 'accounts', l.accountId)))
        );
        accSnaps.forEach((s) => {
          if (!s.exists() || !isActiveAccount(s.data() as Account)) {
            throw new Error('Inventory ledger accounts are missing or inactive. Use "Repair Chart of Accounts" first.');
          }
        });
      }

      // Stock that comes in at its own cost moves the item's average cost, like a purchase does.
      const changesCost = delta > 0 && Number(rate) > 0;
      const averageRate = changesCost
        ? reviseCost(liveStock, Number(live.purchaseRate) || 0, [{ quantity: delta, unitCost }])
        : Number(live.purchaseRate) || 0;

      const voucherId = ledgerLines.length > 0 ? `vch_${mvId}` : '';
      const voucherNumber =
        ledgerLines.length > 0 ? `STK-${mvId.slice(-8).toUpperCase()}` : movementType.toUpperCase();
      result.voucherId = voucherId;

      tx.set(doc(db, 'businesses', uid, 'stockMovements', mvId), {
        id: mvId,
        userId: actorUid,
        businessId: uid,
        productId: product.id,
        productName: sanitizeStr(live.name, 120),
        movementType,
        quantity: storedQty,
        rate: round2(Math.max(0, unitCost)),
        voucherId,
        voucherNumber,
        fromLocation: sanitizeStr(fromLocation, 80),
        toLocation: sanitizeStr(toLocation, 80),
        batchNumber: sanitizeStr(batchNumber, 60),
        expiryDate: sanitizeStr(expiryDate, 10),
        serialNumber: sanitizeStr(serialNumber, 80),
        date,
        notes: sanitizeStr(
          movementType === 'count' && !notes
            ? `Physical count: ${physicalCount ?? quantity} (variance ${delta >= 0 ? `+${delta}` : delta})`
            : changesCost
              ? withCostNote(notes || 'Stock in', unitCost)
              : notes,
          300
        ),
        createdAt: serverTimestamp(),
      });

      tx.update(productRef, {
        currentStock: round2(liveStock + delta),
        ...(changesCost && averageRate !== Number(live.purchaseRate)
          ? { purchaseRate: averageRate }
          : reversed?.purchaseRate !== undefined
            ? { purchaseRate: reversed.purchaseRate }
            : {}),
        // A transfer moves quantity between warehouses; the product's home location stays.
        location: live.location || 'Main Warehouse',
        updatedAt: serverTimestamp(),
      });
      // The product is written once, above; this writes everything else of the old entry.
      reversal?.write(new Set([product.id]));

      if (ledgerLines.length > 0) {
        const total = ledgerLines[0].debit;
        tx.set(doc(db, 'businesses', uid, 'vouchers', voucherId), {
          id: voucherId,
          userId: actorUid,
          businessId: uid,
          voucherType: 'journal',
          voucherNumber,
          date,
          journalLines: ledgerLines,
          grandTotal: total,
          paidAmount: 0,
          remainingAmount: 0,
          status: 'posted',
          workflowStatus: 'issued',
          isDraft: false,
          narration: sanitizeStr(`Stock ${movementType}: ${live.name}`, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        for (const jl of ledgerLines) {
          const jId = generateSafeId('jr');
          tx.set(doc(db, 'businesses', uid, 'journalEntries', jId), {
            id: jId,
            userId: actorUid,
            businessId: uid,
            voucherId,
            voucherNumber,
            voucherType: 'journal',
            date,
            accountId: jl.accountId,
            accountName: sanitizeStr(jl.accountName, 120),
            accountCategory: jl.accountCategory,
            debit: round2(jl.debit),
            credit: round2(jl.credit),
            narration: sanitizeStr(jl.narration || '', 300),
            createdAt: serverTimestamp(),
          });
        }
        result.ledgerPosted = true;
      }

      const logId = generateSafeId('log');
      tx.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
        id: logId,
        userId: actorUid,
        businessId: uid,
        action: `STOCK_${movementType.toUpperCase()}`,
        entityType: 'Product',
        entityId: product.id,
        summary: sanitizeStr(
          `${movementType} ${storedQty} ${live.unit} for ${live.name}${
            ledgerLines.length ? ` (journal ${voucherNumber})` : ''
          }`,
          300
        ),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !(error as { code?: string }).code) throw error;
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/stockMovements/${mvId}`);
  }
  return result;
}

const VALID_PAYMENT_METHODS: PaymentMethod[] = [
  'Cash',
  'Bank',
  'Bank Transfer',
  'Card',
  'Cheque',
  'Online Payment',
  'Other',
];

function resolvePaymentMethod(
  method: PaymentMethod | undefined,
  paymentAccount?: Account | null
): PaymentMethod {
  if (method && VALID_PAYMENT_METHODS.includes(method)) return method;
  return paymentAccount?.category === 'Bank Accounts' ? 'Bank Transfer' : 'Cash';
}

/** One document holds at most 50 lines; more would be cut off while totals and stock count them all. */
function assertLineLimit(lines: unknown[] | undefined): void {
  if (lines && lines.length > 50) {
    throw new Error(`A document can have at most 50 lines (this one has ${lines.length}). Split it into two.`);
  }
}

export async function postVoucher(
  uid: string,
  params: {
    voucherType: VoucherType;
    voucherNumber: string;
    date: string;
    dueDate?: string;
    poNumber?: string;
    partyAccount?: Account | null;
    primaryAccount?: Account | null;
    paymentAccount?: Account | null;
    linkedVoucher?: Voucher | null;
    linkedInvoiceNumber?: string;
    convertedFromId?: string;
    convertedFromType?: string;
    items?: VoucherLineItem[];
    manualLines?: JournalLineInput[];
    /** Shown as the party when a voucher has several (an expense with many items). */
    partyLabel?: string;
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
    narration?: string;
    accounts: Account[];
    products: Product[];
    business: BusinessProfile;
    isDraft?: boolean;
    workflowStatus?: DocumentWorkflowStatus;
    existingDraftId?: string;
    returnStock?: boolean;
    templateId?: string;
    termsAndConditions?: string;
    idempotencyKey?: string;
    warehouseName?: string;
    allowClosedPeriod?: boolean;
    /** The vouchers the screen already has, for the duplicate number check. */
    knownVouchers?: Voucher[];
    /** The posted entry being edited: cancelled and reversed in the same transaction that posts this one. */
    replaces?: Voucher;
  }
): Promise<Voucher> {
  const {
    voucherType,
    voucherNumber,
    date,
    dueDate,
    poNumber,
    partyAccount,
    primaryAccount,
    paymentAccount,
    linkedVoucher,
    linkedInvoiceNumber,
    convertedFromId,
    convertedFromType,
    items,
    manualLines,
    subtotal,
    itemDiscountTotal,
    invoiceDiscountAmount,
    discountAmount,
    discountType,
    discountPercent,
    taxAmount,
    taxEnabled,
    taxScope,
    taxMode,
    taxRatePercent,
    taxableAmount,
    taxBreakdown,
    otherCharges,
    otherChargeLabel,
    otherChargesList,
    attachmentName,
    paymentMethod,
    paymentAccountName,
    paymentReference,
    chequeNumber,
    chequeDate,
    chequeStatus,
    currencyCode,
    exchangeRate,
    baseGrandTotal,
    fxGainLoss,
    customerPhone,
    customerAddress,
    customerNtn,
    signatureName,
    grandTotal,
    paidAmount,
    narration,
    accounts,
    business,
    isDraft = false,
    workflowStatus,
    existingDraftId,
    returnStock: returnStockAsked = true,
    templateId,
    termsAndConditions,
    idempotencyKey,
    warehouseName,
    allowClosedPeriod = false,
  } = params;
  let returnStock = returnStockAsked;
  const replaces = isDraft ? undefined : params.replaces;

  const cleanVoucherNumber = sanitizeStr(voucherNumber, 50);
  if (!cleanVoucherNumber) {
    throw new Error('Voucher / Invoice number is required.');
  }
  assertLineLimit(items);
  // The year-closing entry is built by the app and may cover more accounts.
  if (!allowClosedPeriod) assertLineLimit(manualLines);

  if (!isDraft && !allowClosedPeriod && business?.closedThroughDate && date <= business.closedThroughDate) {
    throw new Error(
      `Accounting period is locked through ${business.closedThroughDate}. Please choose a date after the closed financial year or save as Draft.`
    );
  }

  // Idempotency and duplicate voucher number guard. Asked for now and awaited inside the transaction, so it
  // travels together with the other reads instead of being waited for first.
  const numberCheck = vouchersForNumberCheck(uid, cleanVoucherNumber, params.knownVouchers).catch((error) =>
    handleFirestoreError(error, OperationType.LIST, `businesses/${uid}/vouchers`)
  );
  // A check that fails before the transaction starts must not leave this one unhandled.
  numberCheck.catch(() => undefined);

  // Older versions moved a return's stock even with "Return goods to stock" off. Editing such a record must
  // not take that stock out again, so the corrected copy says what really happened: the goods came back.
  if (!returnStock && replaces?.returnStock === false && (voucherType === 'sales_return' || voucherType === 'purchase_return')) {
    try {
      returnStock = (await queryVoucherDocs(uid, 'stockMovements', replaces.id)).length > 0;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `businesses/${uid}/stockMovements`);
    }
  }

  const isTradeDoc = ['sales', 'purchase', 'sales_return', 'purchase_return', 'credit_note', 'debit_note'].includes(
    voucherType
  );
  const isCashTrade = isTradeDoc && !partyAccount;

  // ---------------------------------------------------------------------------
  // Pre-posting validation — nothing is written unless every reference is valid.
  // ---------------------------------------------------------------------------
  if (!isDraft) {
    const knownIds = new Set(accounts.map((a) => a.id));
    const checkRef = (acc: Account | null | undefined, role: string) => {
      if (!acc) return;
      if (!acc.id || !knownIds.has(acc.id)) {
        throw new Error(`${role} "${acc.name || acc.id}" does not belong to this business. Refresh and select it again.`);
      }
      if (!isActiveAccount(acc)) {
        throw new Error(`${role} "${acc.name}" is inactive. Reactivate it or choose another account.`);
      }
    };
    checkRef(partyAccount, 'Party account');
    checkRef(primaryAccount, voucherType === 'purchase' ? 'Purchase account' : 'Account');
    checkRef(paymentAccount, 'Payment account');

    if (isTradeDoc && partyAccount && partyAccount.category !== 'Customers' && partyAccount.category !== 'Suppliers') {
      throw new Error(`"${partyAccount.name}" is not a customer or supplier account.`);
    }

    if (isTradeDoc) {
      if (round2(grandTotal) <= 0) throw new Error('Grand total must be greater than zero.');
      const lineItems = items || [];
      if (lineItems.length === 0) throw new Error('Add at least one item or service.');
      for (const it of lineItems) {
        if (!(Number(it.quantity) > 0)) throw new Error(`Quantity for "${it.name || 'item'}" must be greater than zero.`);
        if (Number(it.rate) < 0) throw new Error(`Rate for "${it.name || 'item'}" cannot be negative.`);
      }
      const isPurchaseSide = ['purchase', 'purchase_return', 'debit_note'].includes(voucherType);
      if (isPurchaseSide && primaryAccount?.systemCode === 'INVENTORY_MAIN') {
        const nonStock = lineItems.filter((it) => !it.productId || isService(params.products?.find((p) => p.id === it.productId)));
        if (nonStock.length > 0) {
          throw new Error(
            `Inventory can only be debited for stock products. "${nonStock[0].name}" is not a stock product — select a product or choose Purchase Account / an expense account.`
          );
        }
      }
    }

    // Overpayment is not silently trimmed: the user must record the excess as an advance.
    if (isTradeDoc && partyAccount && round2(paidAmount) > round2(grandTotal) + 0.005) {
      const excess = round2(paidAmount - grandTotal);
      throw new Error(
        `Paid amount (${round2(paidAmount)}) is more than the ${voucherType === 'purchase' ? 'bill' : 'invoice'} total (${round2(
          grandTotal
        )}). Enter at most ${round2(grandTotal)} here and record the extra ${excess} as an advance payment to/from "${
          partyAccount.name
        }" so it stays in their ledger.`
      );
    }
    if (round2(paidAmount) < 0) throw new Error('Paid amount cannot be negative.');

    // Settlement account must be a real Cash/Bank ledger whenever money moves.
    const moneyMoves = isCashTrade || (isTradeDoc && paidAmount > 0) || voucherType === 'receipt' || voucherType === 'payment';
    if (moneyMoves && isTradeDoc) {
      const settlement = paymentAccount || findSystemAccount(accounts, 'CASH_MAIN');
      if (!settlement || !isCashOrBankAccount(settlement)) {
        throw new Error('Select the Cash or Bank account used for this payment.');
      }
      const bankMethods: PaymentMethod[] = ['Bank', 'Bank Transfer', 'Cheque', 'Card', 'Online Payment'];
      if (paymentMethod === 'Cash' && settlement.category === 'Bank Accounts') {
        throw new Error(`Payment method is "Cash" but the selected account "${settlement.name}" is a bank account. Choose a cash account or change the method.`);
      }
      if (paymentMethod && bankMethods.includes(paymentMethod) && settlement.category === 'Cash-in-hand') {
        throw new Error(`Payment method is "${paymentMethod}" but the selected account "${settlement.name}" is a cash account. Choose a bank account or change the method.`);
      }
    }
  }

  const actualPaid = isCashTrade
    ? round2(grandTotal)
    : round2(Math.min(grandTotal, Math.max(0, paidAmount)));
  const remainingAmount = round2(Math.max(0, grandTotal - actualPaid));

  let status: Voucher['status'] = 'posted';
  let resolvedWorkflow: DocumentWorkflowStatus = workflowStatus || 'issued';

  if (isDraft) {
    status = 'draft';
    resolvedWorkflow = 'draft';
  } else if (voucherType === 'sales' || voucherType === 'purchase') {
    if (remainingAmount <= 0.001) {
      status = 'paid';
      resolvedWorkflow = 'paid';
    } else if (actualPaid > 0) {
      status = 'partial';
      resolvedWorkflow = 'partial';
    } else {
      status = 'unpaid';
      resolvedWorkflow = workflowStatus || 'issued';
    }
  } else {
    status = 'posted';
    resolvedWorkflow = workflowStatus || 'issued';
  }

  const isTaxInclusive = taxMode === 'inclusive';

  // Drafts do NOT generate double-entry journal postings until approved/issued
  const journalLines = isDraft
    ? []
    : buildVoucherJournalLines({
        voucherType,
        accounts,
        partyAccount,
        primaryAccount,
        paymentAccount,
        subtotal: round2(subtotal),
        discountAmount: round2(discountAmount),
        taxAmount: round2(taxAmount),
        taxInclusive: isTaxInclusive,
        otherCharges: round2(otherCharges),
        grandTotal: round2(grandTotal),
        paidAmount: actualPaid,
        manualLines,
        narration,
      });

  const safeIdemKey = (idempotencyKey || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 100);
  const voucherId = existingDraftId || (safeIdemKey ? `vch_${safeIdemKey}` : generateSafeId('vch'));
  const voucherRef = doc(db, 'businesses', uid, 'vouchers', voucherId);

  const sanitizedOtherChargesList = (otherChargesList || [])
    .filter((c) => Number(c.amount) > 0)
    .slice(0, 20)
    .map((c) => ({
      label: sanitizeStr(c.label || 'Other Charge', 80),
      category: (['additional', 'delivery', 'service', 'custom'].includes(c.category)
        ? c.category
        : 'custom') as OtherChargeItem['category'],
      amount: round2(Math.max(0, Number(c.amount) || 0)),
    }));

  const sanitizedTaxBreakdown = (taxBreakdown || [])
    .filter((tb) => Number(tb.taxAmount) >= 0 && Number(tb.rate) > 0)
    .slice(0, 20)
    .map((tb) => ({
      taxRateId: sanitizeStr(tb.taxRateId || '', 128),
      taxName: sanitizeStr(tb.taxName || 'Tax', 80),
      rate: round2(Math.min(100, Math.max(0, Number(tb.rate) || 0))),
      taxMode: (tb.taxMode === 'inclusive' ? 'inclusive' : 'exclusive') as 'exclusive' | 'inclusive',
      taxableAmount: round2(Math.max(0, Number(tb.taxableAmount) || 0)),
      taxAmount: round2(Math.max(0, Number(tb.taxAmount) || 0)),
    }));

  const resolvedPaymentMethod = resolvePaymentMethod(paymentMethod, paymentAccount);
  const resolvedPaymentAccName = sanitizeStr(
    paymentAccountName || paymentAccount?.name || (actualPaid > 0 ? 'Cash-in-Hand' : ''),
    120
  );

  const defaultPartyLabel =
    voucherType === 'sales'
      ? 'Cash Sale'
      : voucherType === 'purchase'
        ? 'Cash Purchase'
        : voucherType === 'credit_note' || voucherType === 'sales_return'
          ? 'Cash Return'
          : voucherType === 'debit_note' || voucherType === 'purchase_return'
            ? 'Cash Supplier Return'
            : '';

  const actorUid = getActorUid(uid);
  const baseVoucherFields = {
    id: voucherId,
    userId: actorUid,
    businessId: uid,
    voucherType,
    voucherNumber: cleanVoucherNumber,
    date,
    dueDate: sanitizeStr(dueDate, 10),
    poNumber: sanitizeStr(poNumber, 60),
    partyAccountId: partyAccount?.id || '',
    partyName: partyAccount?.name || sanitizeStr(params.partyLabel || defaultPartyLabel, 120),
    primaryAccountId: primaryAccount?.id || '',
    primaryAccountName: primaryAccount?.name || '',
    paymentAccountId: paymentAccount?.id || '',
    linkedVoucherId: linkedVoucher?.id || '',
    linkedInvoiceNumber: sanitizeStr(linkedInvoiceNumber || linkedVoucher?.voucherNumber || '', 50),
    convertedFromId: sanitizeStr(convertedFromId || '', 128),
    convertedFromType: sanitizeStr(convertedFromType || '', 40),
    items: (items || []).slice(0, 50),
    journalLines: journalLines.slice(0, 50),
    subtotal: round2(subtotal),
    itemDiscountTotal: round2(Math.max(0, Number(itemDiscountTotal) || 0)),
    invoiceDiscountAmount: round2(Math.max(0, Number(invoiceDiscountAmount) || 0)),
    discountAmount: round2(discountAmount),
    discountType: discountType === 'fixed' ? 'fixed' : 'percent',
    discountPercent: round2(Math.min(100, Math.max(0, Number(discountPercent) || 0))),
    taxAmount: round2(taxAmount),
    taxEnabled: Boolean(taxEnabled),
    taxScope: taxScope === 'item' ? 'item' : 'invoice',
    taxMode: isTaxInclusive ? 'inclusive' : 'exclusive',
    taxRatePercent: round2(Math.min(100, Math.max(0, Number(taxRatePercent) || 0))),
    taxableAmount: round2(Math.max(0, Number(taxableAmount ?? Math.max(0, subtotal - discountAmount)))),
    taxBreakdown: sanitizedTaxBreakdown,
    otherCharges: round2(otherCharges),
    otherChargeLabel: sanitizeStr(otherChargeLabel, 80),
    otherChargesList: sanitizedOtherChargesList,
    attachmentName: sanitizeStr(attachmentName, 160),
    paymentMethod: resolvedPaymentMethod,
    paymentAccountName: resolvedPaymentAccName,
    paymentReference: sanitizeStr(paymentReference, 100),
    chequeNumber: sanitizeStr(chequeNumber, 60),
    chequeDate: sanitizeStr(chequeDate, 10),
    ...(chequeNumber || resolvedPaymentMethod === 'Cheque'
      ? { chequeStatus: chequeStatus || 'pending' }
      : {}),
    ...(currencyCode ? { currencyCode: sanitizeStr(currencyCode, 10) } : {}),
    ...(Number(exchangeRate) > 0 ? { exchangeRate: Number(exchangeRate) } : {}),
    ...(baseGrandTotal !== undefined ? { baseGrandTotal: round2(Math.max(0, Number(baseGrandTotal) || 0)) } : {}),
    ...(fxGainLoss !== undefined ? { fxGainLoss: round2(Number(fxGainLoss) || 0) } : {}),
    customerPhone: sanitizeStr(customerPhone ?? partyAccount?.phone, 30),
    customerAddress: sanitizeStr(customerAddress ?? partyAccount?.address, 250),
    customerNtn: sanitizeStr(customerNtn ?? partyAccount?.ntn, 40),
    signatureName: sanitizeStr(signatureName ?? business.ownerName, 100),
    grandTotal: round2(grandTotal),
    paidAmount: actualPaid,
    remainingAmount,
    status,
    workflowStatus: resolvedWorkflow,
    isDraft: Boolean(isDraft),
    returnStock: Boolean(returnStock),
    cancelledReason: '',
    templateId: sanitizeStr(templateId || business.defaultTemplateId || '', 128),
    termsAndConditions: sanitizeStr(termsAndConditions ?? business.defaultTerms ?? '', 1000),
    idempotencyKey: sanitizeStr(idempotencyKey || '', 128),
    warehouseName: sanitizeStr(warehouseName || 'Main Warehouse', 80),
    narration: sanitizeStr(narration, 400),
  };

  // Returns and notes move goods only when "Return goods to stock" is on.
  const shouldMoveStock =
    voucherType === 'sales' ||
    voucherType === 'purchase' ||
    (['sales_return', 'purchase_return', 'credit_note', 'debit_note'].includes(voucherType) && Boolean(returnStock));

  // Accounts the transaction will verify live (exist, active, same business) before posting.
  const isSalesSideDoc = voucherType === 'sales' || voucherType === 'sales_return' || voucherType === 'credit_note';
  const mayPostCogs = !isDraft && isSalesSideDoc && shouldMoveStock && (items || []).some((it) => Boolean(it.productId));
  const accountIdsToVerify = new Set<string>(journalLines.map((l) => l.accountId));
  if (mayPostCogs) {
    const cogsAcc = findSystemAccount(accounts, 'COST_OF_GOODS_SOLD');
    const invAcc = findSystemAccount(accounts, 'INVENTORY_MAIN');
    if (cogsAcc) accountIdsToVerify.add(cogsAcc.id);
    if (invAcc) accountIdsToVerify.add(invAcc.id);
  }

  let finalJournalLines: JournalLineInput[] = journalLines;
  let alreadyPosted: Voucher | null = null;
  // Money received on the old invoice through separate entries, which the edited one keeps as paid.
  let carried = 0;
  // A cash return after a refund: it takes back only the money that was not refunded, and all of the goods.
  let lowered: Partial<Voucher> | null = null;
  const settledWith = (extra: number) => {
    const paid = round2(actualPaid + extra);
    const rest = round2(Math.max(0, grandTotal - paid));
    const next: 'paid' | 'partial' = rest <= 0.001 ? 'paid' : 'partial';
    return { paidAmount: paid, remainingAmount: rest, status: next, workflowStatus: next };
  };

  try {
    await runTransaction(db, async (tx) => {
      finalJournalLines = journalLines;
      alreadyPosted = null;
      carried = 0;
      lowered = null;
      // PHASE 1: ALL READS BEFORE WRITES — sent together, one round trip instead of one each.
      const businessRef = doc(db, 'businesses', uid);
      const productIdsToRead =
        !isDraft && shouldMoveStock
          ? Array.from(new Set((items || []).map((it) => it.productId).filter((id): id is string => Boolean(id))))
          : [];
      const accountIds = isDraft ? [] : Array.from(accountIdsToVerify);
      const readLinked =
        !isDraft &&
        linkedVoucher &&
        ['receipt', 'payment', 'credit_note', 'sales_return', 'debit_note', 'purchase_return'].includes(voucherType);

      // Editing a posted entry: the old one's reversal is read at the same time.
      const [sameNumber, reversal, businessSnap, voucherSnap, accSnaps, productSnaps, linkedSnap] = await Promise.all([
        numberCheck,
        replaces ? readReversal(tx, uid, replaces.id, { reason: EDIT_REASON }) : null,
        tx.get(businessRef),
        tx.get(voucherRef),
        Promise.all(accountIds.map((id) => tx.get(doc(db, 'businesses', uid, 'accounts', id)))),
        Promise.all(productIdsToRead.map((id) => tx.get(doc(db, 'businesses', uid, 'products', id)))),
        readLinked ? tx.get(doc(db, 'businesses', uid, 'vouchers', linkedVoucher.id)) : null,
      ]);

      if (idempotencyKey) {
        const existingByKey = sameNumber.find((v) => v.idempotencyKey === idempotencyKey);
        if (existingByKey) {
          alreadyPosted = existingByKey;
          return;
        }
      }

      // Idempotency / duplicate-submit guard: the voucher id is deterministic for an idempotency
      // key, so a retried or double-clicked save finds the first posting and writes nothing.
      if (!existingDraftId && voucherSnap.exists()) {
        alreadyPosted = voucherSnap.data() as Voucher;
        return;
      }

      const hasDuplicate = sameNumber.some(
        (v) =>
          v.id !== existingDraftId &&
          v.id !== replaces?.id &&
          v.voucherType === voucherType &&
          v.status !== 'cancelled' &&
          (v.voucherNumber || '').trim().toLowerCase() === cleanVoucherNumber.toLowerCase()
      );
      if (hasDuplicate) {
        throw new Error(`Duplicate ${voucherType} number "${cleanVoucherNumber}" already exists.`);
      }

      // Every ledger account referenced must exist in THIS business and be active right now.
      accSnaps.forEach((s, i) => {
        if (!s.exists()) {
          throw new Error(`Ledger account "${accountIds[i]}" no longer exists in this business. Refresh and try again.`);
        }
        const acc = s.data() as Account;
        if (acc.businessId && acc.businessId !== uid) {
          throw new Error(`Ledger account "${acc.name}" belongs to a different business.`);
        }
        if (!isActiveAccount(acc)) {
          throw new Error(`Ledger account "${acc.name}" is inactive and cannot receive postings.`);
        }
      });

      let existingDraftSnapExists = false;
      if (existingDraftId && voucherSnap.exists()) {
        if ((voucherSnap.data() as Voucher).status !== 'draft') {
          throw new Error(
            'Only draft invoices can be edited directly. Create a new invoice or cancel the existing one.'
          );
        }
        existingDraftSnapExists = true;
      }

      const liveProductsMap = new Map<string, Product>();
      productSnaps.forEach((snap, i) => {
        if (snap.exists()) liveProductsMap.set(productIdsToRead[i], snap.data() as Product);
      });

      // Editing a posted entry: the new one is worked out as if the old one's reversal had already happened,
      // and both are written together, so a failure leaves the old entry exactly as it was.
      if (replaces && !reversal) {
        throw new Error('This entry was already edited or cancelled. Close this screen and open it again.');
      }
      reversal?.products.forEach(({ currentStock, purchaseRate }, id) => {
        const live = liveProductsMap.get(id);
        if (live) liveProductsMap.set(id, { ...live, currentStock, ...(purchaseRate !== undefined ? { purchaseRate } : {}) });
      });

      let liveLinkedVoucher: Voucher | null = linkedSnap?.exists() ? (linkedSnap.data() as Voucher) : null;
      // Purchases move the item's average cost (not for bills in another currency).
      const [reviseItemCost, nameReturn] = await Promise.all([
        !isDraft &&
          shouldMoveStock &&
          changesItemCost(voucherType) &&
          liveProductsMap.size > 0 &&
          (!exchangeRate || Number(exchangeRate) === 1) &&
          mayChangeItemCost(tx, uid, businessSnap.data()),
        liveLinkedVoucher !== null &&
          (voucherType === 'sales_return' || voucherType === 'credit_note') &&
          mustNameReturn(tx, uid, businessSnap.data()),
      ]);
      if (liveLinkedVoucher && reversal?.linked && reversal.linked.id === liveLinkedVoucher.id) {
        liveLinkedVoucher = { ...liveLinkedVoucher, ...reversal.linked.update };
      }
      const writtenProducts = new Set<string>();
      let writtenLinked: string | undefined;

      // Money refunded on the invoice is not paid out again by a return or note.
      const returnSide =
        voucherType === 'sales_return' || voucherType === 'credit_note'
          ? 'sales'
          : voucherType === 'purchase_return' || voucherType === 'debit_note'
            ? 'purchase'
            : null;
      if (!isDraft && liveLinkedVoucher && returnSide === liveLinkedVoucher.voucherType) {
        const original = { ...liveLinkedVoucher, id: linkedSnap!.id };
        const { entries, payments } = await returnHistory(uid, original, params.knownVouchers);
        const before = givenBack(original, entries, replaces?.id, payments);
        const cash = !original.partyAccountId;
        const wanted = cash ? round2(grandTotal) : actualPaid;
        if (before.refunded > 0 && wanted > before.left + 0.005) {
          if (!cash) {
            throw new Error(
              partyAccount
                ? `Money was already refunded on this invoice. At most ${before.left} can be paid back now; enter that or less as paid. The goods still come back.`
                : 'Money was already refunded on this invoice. Select its customer or supplier on this return, so that it is not paid out twice.'
            );
          }
          if (partyAccount) {
            throw new Error('Money was already refunded on this invoice. Make this return as cash, without a customer or supplier.');
          }
          const movesGoods =
            shouldMoveStock &&
            (items || []).some((it) => {
              const product = it.productId ? liveProductsMap.get(it.productId) : undefined;
              return Boolean(product) && !isService(product);
            });
          if (before.left <= 0 && !movesGoods) {
            throw new Error('The money of this invoice was already refunded. If goods came back, tick the return to stock box.');
          }
          const factor = before.left / round2(grandTotal);
          const part = (n: number | undefined) => round2((Number(n) || 0) * factor);
          const taxable = lineTaxableValues({ items: items || [], discountAmount, invoiceDiscountAmount, taxMode });
          lowered = {
            subtotal: part(subtotal),
            itemDiscountTotal: part(itemDiscountTotal),
            invoiceDiscountAmount: part(invoiceDiscountAmount),
            discountAmount: part(discountAmount),
            taxAmount: part(taxAmount),
            taxableAmount: part(baseVoucherFields.taxableAmount),
            taxBreakdown: sanitizedTaxBreakdown.map((t) => ({ ...t, taxableAmount: part(t.taxableAmount), taxAmount: part(t.taxAmount) })),
            otherCharges: part(otherCharges),
            otherChargesList: sanitizedOtherChargesList.map((c) => ({ ...c, amount: part(c.amount) })),
            ...(baseGrandTotal !== undefined ? { baseGrandTotal: part(baseGrandTotal) } : {}),
            // Quantities and rates stay as entered, so stock and cost move as for any return.
            items: (items || []).slice(0, 50).map((it, n) => ({
              ...it,
              discountAmount: part(it.discountAmount),
              taxAmount: part(it.taxAmount),
              taxableAmount: part(taxable[n]),
              lineTotal: part(it.lineTotal),
            })),
            grandTotal: before.left,
            paidAmount: before.left,
            remainingAmount: 0,
          };
          finalJournalLines = before.left > 0 ? assertBalancedLines(scaleLines(journalLines, factor)) : [];
        }
      }
      const postedLines = finalJournalLines;
      const posted = { ...baseVoucherFields, ...(lowered || {}) };

      if (!isDraft && shouldMoveStock) {
        const missingProduct = (items || []).find((it) => it.productId && !liveProductsMap.has(it.productId));
        if (missingProduct) {
          throw new Error(`Product "${missingProduct.name}" no longer exists. Remove it from the invoice and try again.`);
        }
      }

      // Perpetual inventory: Cost of Goods Sold at live product cost, in the same atomic posting.
      if (mayPostCogs) {
        const cogsLines = buildCogsJournalLines({
          voucherType,
          items: items || [],
          productsById: liveProductsMap,
          accounts,
          returnStock,
        });
        if (cogsLines.length > 0) {
          finalJournalLines = assertBalancedLines([...postedLines, ...cogsLines]);
        }
      }

      // PHASE 2: ATOMIC WRITES
      const old = reversal?.voucher;
      if (old && (voucherType === 'sales' || voucherType === 'purchase') && partyAccount && partyAccount.id === old.partyAccountId) {
        const elsewhere = round2((old.paidAmount || 0) - paidOnEntry(old));
        carried = round2(Math.max(0, Math.min(elsewhere, remainingAmount)));
      }

      if (existingDraftSnapExists) {
        const { userId: _omitCreatorUid, ...draftUpdates } = posted;
        tx.update(voucherRef, {
          ...draftUpdates,
          journalLines: finalJournalLines.slice(0, 50),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(voucherRef, {
          ...posted,
          ...(carried > 0 ? settledWith(carried) : {}),
          journalLines: finalJournalLines.slice(0, 50),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (!isDraft) {
        if (items && items.length > 0 && isTradeDoc) {
          for (const item of posted.items.slice(0, 50)) {
            if (!item.name.trim()) continue;
            const itemId = generateSafeId('itm');
            tx.set(doc(db, 'businesses', uid, 'invoiceItems', itemId), {
              id: itemId,
              userId: actorUid,
              businessId: uid,
              voucherId,
              voucherNumber: cleanVoucherNumber,
              productId: sanitizeStr(item.productId || '', 128),
              name: sanitizeStr(item.name, 120),
              itemType: item.itemType === 'service' || !item.productId ? 'service' : 'product',
              unit: sanitizeStr(item.unit || 'Pcs', 20),
              quantity: round2(Math.max(0.01, Number(item.quantity) || 1)),
              rate: round2(Math.max(0, Number(item.rate) || 0)),
              discountType: item.discountType === 'fixed' ? 'fixed' : 'percent',
              discountPercent: round2(Math.min(100, Math.max(0, Number(item.discountPercent) || 0))),
              discountAmount: round2(Math.max(0, Number(item.discountAmount) || 0)),
              taxRateId: sanitizeStr(item.taxRateId || '', 128),
              taxName: sanitizeStr(item.taxName || 'No Tax', 80),
              taxRate: round2(Math.min(100, Math.max(0, Number(item.taxRate) || 0))),
              taxMode: isTaxInclusive ? 'inclusive' : 'exclusive',
              taxableAmount: round2(Math.max(0, Number(item.taxableAmount) || 0)),
              taxAmount: round2(Math.max(0, Number(item.taxAmount) || 0)),
              lineTotal: round2(Math.max(0, Number(item.lineTotal) || 0)),
              createdAt: serverTimestamp(),
            });
          }
        }

        const taxesToStore =
          posted.taxBreakdown.length > 0
            ? posted.taxBreakdown
            : posted.taxAmount > 0 && (taxRatePercent || 0) > 0
              ? [
                  {
                    taxRateId: '',
                    taxName: `Tax ${taxRatePercent}%`,
                    rate: round2(taxRatePercent || 0),
                    taxMode: (isTaxInclusive ? 'inclusive' : 'exclusive') as 'exclusive' | 'inclusive',
                    taxableAmount: round2(Math.max(0, Number(lowered ? posted.taxableAmount : taxableAmount) || 0)),
                    taxAmount: round2(Math.max(0, posted.taxAmount)),
                  },
                ]
              : [];

        for (const taxRow of taxesToStore) {
          const taxLineId = generateSafeId('txl');
          tx.set(doc(db, 'businesses', uid, 'invoiceTaxes', taxLineId), {
            id: taxLineId,
            userId: actorUid,
            businessId: uid,
            voucherId,
            voucherNumber: cleanVoucherNumber,
            taxRateId: sanitizeStr(taxRow.taxRateId || '', 128),
            taxName: sanitizeStr(taxRow.taxName, 80),
            rate: round2(taxRow.rate),
            taxMode: taxRow.taxMode,
            taxableAmount: round2(taxRow.taxableAmount),
            taxAmount: round2(taxRow.taxAmount),
            createdAt: serverTimestamp(),
          });
        }

        if (actualPaid > 0 && ['sales', 'purchase', 'receipt', 'payment'].includes(voucherType)) {
          const paymentId = generateSafeId('pmt');
          tx.set(doc(db, 'businesses', uid, 'payments', paymentId), {
            id: paymentId,
            userId: actorUid,
            businessId: uid,
            voucherId,
            linkedVoucherId: linkedVoucher?.id || voucherId,
            voucherNumber: cleanVoucherNumber,
            partyAccountId: partyAccount?.id || '',
            partyName: baseVoucherFields.partyName || 'General',
            date,
            amount: actualPaid,
            paymentMethod: resolvedPaymentMethod,
            paymentAccountId: paymentAccount?.id || '',
            paymentAccountName: resolvedPaymentAccName || 'Cash-in-Hand',
            recordType: 'payment',
            isReversed: false,
            reference: sanitizeStr(paymentReference, 100),
            notes: sanitizeStr(
              narration || `${voucherType.toUpperCase()} #${cleanVoucherNumber}`,
              300
            ),
            createdAt: serverTimestamp(),
          });
        }

        if (carried > 0) {
          const carriedId = generateSafeId('pmt');
          tx.set(doc(db, 'businesses', uid, 'payments', carriedId), {
            id: carriedId,
            userId: actorUid,
            businessId: uid,
            voucherId,
            linkedVoucherId: voucherId,
            voucherNumber: cleanVoucherNumber,
            partyAccountId: partyAccount?.id || '',
            partyName: sanitizeStr(baseVoucherFields.partyName, 120),
            date,
            amount: carried,
            paymentMethod: 'Other',
            paymentAccountId: '',
            paymentAccountName: CARRIED_PAYMENTS,
            recordType: 'advance_applied',
            isReversed: false,
            reference: '',
            notes: sanitizeStr(`Payments recorded before #${cleanVoucherNumber} was edited`, 300),
            createdAt: serverTimestamp(),
          });
        }

        for (const jl of finalJournalLines) {
          const jId = generateSafeId('jr');
          const isChequeLine =
            Boolean(chequeNumber || resolvedPaymentMethod === 'Cheque') &&
            (jl.accountCategory === 'Bank Accounts' || jl.accountCategory === 'Cash-in-hand');
          tx.set(doc(db, 'businesses', uid, 'journalEntries', jId), {
            id: jId,
            userId: actorUid,
            businessId: uid,
            voucherId,
            voucherNumber: cleanVoucherNumber,
            voucherType,
            date,
            accountId: jl.accountId,
            accountName: sanitizeStr(jl.accountName, 120),
            accountCategory: jl.accountCategory,
            debit: round2(jl.debit),
            credit: round2(jl.credit),
            ...(isChequeLine
              ? {
                  chequeNumber: sanitizeStr(chequeNumber || paymentReference, 60),
                  chequeDate: sanitizeStr(chequeDate || date, 10),
                  chequeStatus: chequeStatus || 'pending',
                }
              : {}),
            narration: sanitizeStr(jl.narration || narration, 300),
            createdAt: serverTimestamp(),
          });
        }

        if (items && items.length > 0 && shouldMoveStock) {
          const productDeltas = new Map<string, number>();
          const costChanges = new Map<string, { quantity: number; unitCost: number }[]>();
          for (const item of items) {
            if (!item.productId) continue;
            const prod = liveProductsMap.get(item.productId);
            if (!prod || isService(prod)) continue;

            let stockDelta = 0;
            let movementType: StockMovement['movementType'] = 'sale';
            if (voucherType === 'sales') {
              stockDelta = -Math.abs(item.quantity);
              movementType = 'sale';
            } else if (voucherType === 'purchase') {
              stockDelta = Math.abs(item.quantity);
              movementType = 'purchase';
            } else if (voucherType === 'sales_return' || voucherType === 'credit_note') {
              stockDelta = Math.abs(item.quantity);
              movementType = 'sales_return';
            } else if (voucherType === 'purchase_return' || voucherType === 'debit_note') {
              stockDelta = -Math.abs(item.quantity);
              movementType = 'purchase_return';
            }

            productDeltas.set(prod.id, round2((productDeltas.get(prod.id) || 0) + stockDelta));

            const note = sanitizeStr(`${voucherType.toUpperCase()} ${cleanVoucherNumber}`, 250);
            const unitCost = reviseItemCost
              ? purchaseUnitCost(item.rate, { subtotal, taxAmount, taxMode })
              : null;
            if (unitCost !== null) {
              costChanges.set(prod.id, [...(costChanges.get(prod.id) || []), { quantity: stockDelta, unitCost }]);
            }

            const mvId = generateSafeId('stk');
            tx.set(doc(db, 'businesses', uid, 'stockMovements', mvId), {
              id: mvId,
              userId: actorUid,
              businessId: uid,
              productId: prod.id,
              productName: sanitizeStr(prod.name, 120),
              movementType,
              quantity: round2(item.quantity),
              rate: round2(item.rate),
              voucherId,
              voucherNumber: cleanVoucherNumber,
              fromLocation: '',
              toLocation: sanitizeStr(warehouseName || prod.location || 'Main Warehouse', 80),
              date,
              // A sale or sales return remembers the cost it moved at, so cancelling it can put exactly that back.
              notes:
                unitCost !== null
                  ? withCostNote(note, unitCost)
                  : isSalesSideDoc
                    ? withIssueNote(note, Number(prod.purchaseRate) || 0)
                    : note,
              createdAt: serverTimestamp(),
            });
          }

          for (const [prodId, delta] of productDeltas.entries()) {
            const prod = liveProductsMap.get(prodId);
            if (!prod) continue;
            const changes = costChanges.get(prodId);
            const reversedCost = reversal?.products.get(prodId)?.purchaseRate;
            writtenProducts.add(prodId);
            tx.update(doc(db, 'businesses', uid, 'products', prodId), {
              currentStock: round2((Number(prod.currentStock) || 0) + delta),
              ...(changes
                ? { purchaseRate: reviseCost(Number(prod.currentStock), Number(prod.purchaseRate), changes) }
                : reversedCost !== undefined
                  ? { purchaseRate: reversedCost }
                  : {}),
              updatedAt: serverTimestamp(),
            });
          }
        }

        if (liveLinkedVoucher) {
          if (voucherType === 'receipt' || voucherType === 'payment') {
            const newPaid = round2(Math.min(liveLinkedVoucher.grandTotal, liveLinkedVoucher.paidAmount + grandTotal));
            const newRem = round2(Math.max(0, liveLinkedVoucher.grandTotal - newPaid));
            const newStatus: Voucher['status'] =
              newRem <= 0.001 ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';

            writtenLinked = liveLinkedVoucher.id;
            tx.update(doc(db, 'businesses', uid, 'vouchers', liveLinkedVoucher.id), {
              paidAmount: newPaid,
              remainingAmount: newRem,
              status: newStatus,
              workflowStatus: newStatus === 'paid' ? 'paid' : newStatus === 'partial' ? 'partial' : 'issued',
              updatedAt: serverTimestamp(),
            });
          } else if (
            (voucherType === 'credit_note' ||
              voucherType === 'sales_return' ||
              voucherType === 'debit_note' ||
              voucherType === 'purchase_return') &&
            liveLinkedVoucher.remainingAmount > 0.001
          ) {
            const creditOffset = Math.min(liveLinkedVoucher.remainingAmount, lowered ? posted.grandTotal : grandTotal);
            const newPaid = round2(liveLinkedVoucher.paidAmount + creditOffset);
            const newRem = round2(Math.max(0, liveLinkedVoucher.remainingAmount - creditOffset));
            const newStatus: Voucher['status'] =
              newRem <= 0.001 ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';
            writtenLinked = liveLinkedVoucher.id;
            tx.update(doc(db, 'businesses', uid, 'vouchers', liveLinkedVoucher.id), {
              paidAmount: newPaid,
              remainingAmount: newRem,
              status: newStatus,
              workflowStatus: newStatus === 'paid' ? 'paid' : newStatus === 'partial' ? 'partial' : 'issued',
              ...(nameReturn ? { settledByVoucherId: voucherId } : {}),
              updatedAt: serverTimestamp(),
            });
          }
        }
      }

      if (!existingDraftSnapExists) {
        const liveBusiness = businessSnap.exists() ? (businessSnap.data() as BusinessProfile) : business;
        const baseSeqs = normalizeDocMap<number>(liveBusiness?.sequences, DEFAULT_SEQUENCES);
        const nextSeqs = {
          ...baseSeqs,
          [voucherType]: (Number(baseSeqs[voucherType]) || 1) + 1,
        };
        if (businessSnap.exists()) {
          tx.update(businessRef, {
            sequences: nextSeqs,
            updatedAt: serverTimestamp(),
          });
        } else {
          const createdProfile = buildBusinessProfilePayload(uid, { uid: actorUid }, {
            ...((business as unknown as Record<string, unknown>) || {}),
            sequences: nextSeqs,
          });
          tx.set(businessRef, createdProfile);
        }
      }

      // Each document is written once: what was written above already includes the reversal.
      reversal?.write(writtenProducts, writtenLinked);

      const logId = generateSafeId('log');
      tx.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
        id: logId,
        userId: actorUid,
        businessId: uid,
        action: isDraft ? `DRAFT_${voucherType.toUpperCase()}` : `POST_${voucherType.toUpperCase()}`,
        entityType: 'Voucher',
        entityId: voucherId,
        summary: sanitizeStr(
          `${isDraft ? 'Saved Draft' : 'Posted'} ${voucherType} #${cleanVoucherNumber} (${baseVoucherFields.partyName || 'General'}) = ${lowered ? posted.grandTotal : grandTotal}`,
          300
        ),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    // Business-rule errors thrown inside the transaction carry a readable message; keep it.
    if (error instanceof Error && !/permission|PERMISSION_DENIED|unavailable|offline/i.test(error.message)) {
      const code = (error as { code?: string }).code;
      if (!code) throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/vouchers/${voucherId}`);
  }

  const priorPosting = alreadyPosted as Voucher | null;
  if (priorPosting) {
    return priorPosting;
  }
  return {
    ...baseVoucherFields,
    ...((lowered as Partial<Voucher> | null) || {}),
    ...(carried > 0 ? settledWith(carried) : {}),
    journalLines: finalJournalLines.slice(0, 50),
  } as unknown as Voucher;
}

export async function updateVoucherWorkflowStatus(
  uid: string,
  voucherId: string,
  workflowStatus: DocumentWorkflowStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'businesses', uid, 'vouchers', voucherId), {
      workflowStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${uid}/vouchers/${voucherId}`);
  }
}

/**
 * Changes only the due date of an invoice or bill. An invoice whose due date has passed counts as overdue everywhere
 * (Dashboard, Transactions, ageing, statements), so setting a past date marks it overdue and a later date clears that.
 * No ledger entry is involved: the books are not touched.
 */
export async function setVoucherDueDate(uid: string, voucherId: string, dueDate: string): Promise<void> {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dueDate)) throw new Error('Select a valid due date.');
  try {
    await updateDoc(doc(db, 'businesses', uid, 'vouchers', voucherId), {
      dueDate,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${uid}/vouchers/${voucherId}`);
  }
}

/**
 * Marks an invoice or bill as paid (or takes that mark away) by changing ONLY its status. The amounts stay as they are and
 * no ledger entry or payment is made, so no account balance changes. To record money really received, use Record Payment.
 */
export async function setVoucherPaidMark(uid: string, voucher: Voucher, paid: boolean): Promise<void> {
  const partial = (Number(voucher.paidAmount) || 0) > 0.001;
  const status: Voucher['status'] = paid ? 'paid' : partial ? 'partial' : 'unpaid';
  try {
    await updateDoc(doc(db, 'businesses', uid, 'vouchers', voucher.id), {
      status,
      workflowStatus: paid ? 'paid' : partial ? 'partial' : 'issued',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${uid}/vouchers/${voucher.id}`);
  }
}

/**
 * Cancels a posted invoice/voucher by writing exact reversing double-entry journal lines and reversing stock movements.
 * Maintains audit immutability — does not silently destroy posted history.
 */
/** Entries dated inside a closed financial year stay as they are. */
async function assertOpenPeriod(businessId: string, date: string): Promise<void> {
  const snap = await getDoc(doc(db, 'businesses', businessId));
  const closed = String(snap.data()?.closedThroughDate || '');
  if (closed && date <= closed) throw closedPeriodError(closed, date);
}

function closedPeriodError(closed: string, date: string): Error {
  return new Error(`The books are closed through ${closed}. An entry dated ${date} cannot be added, cancelled or deleted.`);
}

/** Expense records that were posted to the ledger by this voucher. */
async function expensesOfVoucher(businessId: string, voucher: Voucher): Promise<QueryDocumentSnapshot[]> {
  if (voucher.voucherType !== 'payment') return [];
  return queryVoucherDocs(businessId, 'expenses', voucher.id);
}

export async function cancelVoucherWithReversal(
  uid: string,
  voucher: Voucher,
  reason: string,
  /** For something that really happened later, such as a bounced cheque: the reversal is dated today. */
  options: { datedToday?: boolean } = {}
): Promise<void> {
  if (voucher.status === 'cancelled') return;
  await reverseVoucher(uid, voucher.id, { reason: sanitizeStr(reason || 'Cancelled by user', 300), datedToday: options.datedToday });
}

export async function deleteVoucherAndReverse(uid: string, voucher: Voucher): Promise<void> {
  await reverseVoucher(uid, voucher.id, null);
}

/** Everything cancelling or deleting one voucher reads, inside a transaction, and the writes it then makes. */
async function readReversal(
  tx: Transaction,
  uid: string,
  voucherId: string,
  cancel: { reason: string; datedToday?: boolean } | null
) {
  const actorUid = getActorUid(uid);
  const voucherRef = doc(db, 'businesses', uid, 'vouchers', voucherId);
  // PHASE 1: ALL READS BEFORE WRITES
  const [snap, bizSnap] = await Promise.all([tx.get(voucherRef), tx.get(doc(db, 'businesses', uid))]);
  if (!snap.exists()) {
    if (cancel) throw new Error('This voucher was already deleted. Refresh and check.');
    return null;
  }
  const voucher = { ...(snap.data() as Voucher), id: voucherId };
  const cancelled = voucher.status === 'cancelled';
  if (cancel && cancelled) return null;
  const draft = voucher.status === 'draft' || Boolean(voucher.isDraft);

  const closed = String(bizSnap.data()?.closedThroughDate || '');
  if (!draft && closed && voucher.date <= closed) throw closedPeriodError(closed, voucher.date);
  // A cancelled or corrected entry is reversed on its own date, so that day's and month's reports do not keep it.
  const reversalDate = cancel?.datedToday && !(closed && todayISO() <= closed) ? todayISO() : voucher.date;

  const childNames = cancel
    ? draft
      ? []
      : ['stockMovements', 'journalEntries', 'payments']
    : ['stockMovements', 'journalEntries', 'invoiceItems', 'invoiceTaxes', 'payments'];
  // Cancelling already put stock and invoice balances back; deleting must not do it again.
  const reverse = !cancelled && !draft;
  const linkedRef =
    reverse && voucher.linkedVoucherId ? doc(db, 'businesses', uid, 'vouchers', voucher.linkedVoucherId) : null;
  const [expenses, linkedVoucherSnap, ...children] = await Promise.all([
    expensesOfVoucher(uid, voucher),
    linkedRef ? tx.get(linkedRef) : null,
    ...childNames.map((name) => queryVoucherDocs(uid, name, voucherId)),
  ]);
  const childDocs = (name: string) => children[childNames.indexOf(name)] || [];

  if (reverse) await assertNoReturnNeedsRefund(tx, uid, voucher);

  // Money that was refunded has already gone back; reversing the original too would give it back twice.
  if (reverse && childDocs('payments').some((d) => d.data().isReversed)) {
    const refundType = voucher.voucherType === 'sales' || voucher.voucherType === 'receipt' ? 'payment' : 'receipt';
    const linked = await queryVoucherDocs(uid, 'vouchers', voucher.linkedVoucherId || voucherId, 'linkedVoucherId');
    const refund = linked.map((d) => d.data() as Voucher).find((v) => v.voucherType === refundType && v.status !== 'cancelled');
    if (refund) {
      throw new Error(`This payment was refunded (#${refund.voucherNumber}). Cancel or delete the refund first, then this entry.`);
    }
  }
  const stockMoves = reverse
    ? childDocs('stockMovements')
        .map((d) => d.data() as StockMovement)
        .map((mv) => {
          let delta = 0;
          // Manufacturing records plain in/out: materials come back, finished goods leave.
          const mfg = isManufacturing(voucher);
          if (mv.movementType === 'sale' || mv.movementType === 'purchase_return' || (mfg && mv.movementType === 'out')) {
            delta = Math.abs(mv.quantity);
          } else if (mv.movementType === 'purchase' || mv.movementType === 'sales_return' || (mfg && mv.movementType === 'in')) {
            delta = -Math.abs(mv.quantity);
          } else if (!mfg && voucher.voucherType === 'journal') {
            // A manual Stock In / Out / Damaged / Adjustment / Count: put its change back.
            if (mv.movementType === 'in') delta = -Math.abs(mv.quantity);
            else if (mv.movementType === 'out' || mv.movementType === 'damaged') delta = Math.abs(mv.quantity);
            else if (mv.movementType === 'adjustment' || mv.movementType === 'count') delta = -(Number(mv.quantity) || 0);
          }
          return { mv, delta };
        })
        .filter((m) => m.delta !== 0)
    : [];

  const deltas = new Map<string, number>();
  stockMoves.forEach(({ mv, delta }) =>
    deltas.set(mv.productId, round2((deltas.get(mv.productId) || 0) + delta))
  );
  const productSnaps = await Promise.all(
    Array.from(deltas.keys()).map((id) => tx.get(doc(db, 'businesses', uid, 'products', id)))
  );

  // The unit cost each movement brought in or took out, when it changed the average.
  const movedCost = (mv: StockMovement) =>
    isManufacturing(voucher) ? Number(mv.rate) || 0 : noteUnitCost(mv.notes) ?? noteIssueCost(mv.notes);
  const restoreCost =
    stockMoves.some(({ mv }) => movedCost(mv) !== null) && (await mayChangeItemCost(tx, uid, bizSnap.data()));

  let linkedUpdate: { ref: ReturnType<typeof doc>; paid: number; total: number } | null = null;
  if (linkedRef && voucher.linkedVoucherId) {
    let linked = linkedVoucherSnap?.exists()
      ? { ...(linkedVoucherSnap.data() as Voucher), id: voucher.linkedVoucherId }
      : null;
    let targetRef = linkedRef;
    // The invoice was edited after this was recorded: the balance now sits on its corrected copy.
    if (linked && isEditedOut(linked)) {
      const copies = await vouchersForNumberCheck(uid, linked.voucherNumber);
      const next = liveSuccessor(linked, copies);
      if (next) {
        targetRef = doc(db, 'businesses', uid, 'vouchers', next.id);
        const nextSnap = await tx.get(targetRef);
        linked = nextSnap.exists() ? { ...(nextSnap.data() as Voucher), id: next.id } : null;
      }
    }
    if (linked && linked.status !== 'cancelled') {
      const [others, direct] = await Promise.all([
        queryVoucherDocs(uid, 'vouchers', linked.id, 'linkedVoucherId'),
        queryVoucherDocs(uid, 'payments', linked.id),
      ]);
      linkedUpdate = {
        ref: targetRef,
        total: linked.grandTotal,
        paid: paidAfterRemoving(
          linked,
          voucher,
          others.map((d) => ({ ...(d.data() as Voucher), id: d.id })),
          direct.map((d) => d.data() as PaymentRecord)
        ),
      };
    }
  }

  // Money records of a cancelled voucher must not be refundable a second time.
  const paymentsToMark =
    cancel && !draft ? childDocs('payments').filter((d) => !d.data().isReversed) : [];
  const markPayments = paymentsToMark.length > 0 && (await mayMarkPaymentReversed(tx, uid, bizSnap.data()));

  // Where each product ends up once this entry is taken back.
  const products = new Map<string, { ref: ReturnType<typeof doc>; currentStock: number; purchaseRate?: number }>();
  productSnaps.forEach((product) => {
    if (!product.exists()) return;
    const live = product.data() as Product;
    // Take goods back out (or put returns back) at the cost they moved with.
    const changes = restoreCost
      ? stockMoves.flatMap(({ mv, delta }) => {
          const unitCost = movedCost(mv);
          return mv.productId === product.id && unitCost !== null ? [{ quantity: delta, unitCost }] : [];
        })
      : [];
    products.set(product.id, {
      ref: product.ref,
      currentStock: round2((Number(live.currentStock) || 0) + (deltas.get(product.id) || 0)),
      ...(changes.length
        ? { purchaseRate: reviseCost(Number(live.currentStock), Number(live.purchaseRate), changes) }
        : {}),
    });
  });

  let linked: {
    id: string;
    ref: ReturnType<typeof doc>;
    update: Pick<Voucher, 'paidAmount' | 'remainingAmount' | 'status' | 'workflowStatus'>;
  } | null = null;
  if (linkedUpdate) {
    const remaining = round2(Math.max(0, linkedUpdate.total - linkedUpdate.paid));
    const status: Voucher['status'] = remaining <= 0.001 ? 'paid' : linkedUpdate.paid > 0 ? 'partial' : 'unpaid';
    linked = {
      id: linkedUpdate.ref.id,
      ref: linkedUpdate.ref,
      update: {
        paidAmount: linkedUpdate.paid,
        remainingAmount: remaining,
        status,
        workflowStatus: status === 'paid' ? 'paid' : status === 'partial' ? 'partial' : 'issued',
      },
    };
  }

  // PHASE 2: ATOMIC WRITES
  const write = (skipProducts?: Set<string>, skipVoucherId?: string) => {
    if (cancel) {
      if (markPayments) paymentsToMark.forEach((d) => tx.update(d.ref, { isReversed: true }));
      childDocs('journalEntries').forEach((d) => {
        const je = d.data() as JournalEntry;
        const revId = generateSafeId('jr');
        tx.set(doc(db, 'businesses', uid, 'journalEntries', revId), {
          id: revId,
          userId: actorUid,
          businessId: uid,
          voucherId,
          voucherNumber: voucher.voucherNumber,
          voucherType: voucher.voucherType,
          date: reversalDate,
          accountId: je.accountId,
          accountName: sanitizeStr(je.accountName, 120),
          accountCategory: je.accountCategory,
          debit: round2(je.credit || 0),
          credit: round2(je.debit || 0),
          narration: sanitizeStr(`REVERSAL #${voucher.voucherNumber}: ${cancel.reason}`, 300),
          createdAt: serverTimestamp(),
        });
      });
      stockMoves.forEach(({ mv, delta }) => {
        const revMvId = generateSafeId('stk');
        tx.set(doc(db, 'businesses', uid, 'stockMovements', revMvId), {
          id: revMvId,
          userId: actorUid,
          businessId: uid,
          productId: mv.productId,
          productName: sanitizeStr(mv.productName, 120),
          movementType: delta > 0 ? 'in' : 'out',
          quantity: round2(Math.abs(mv.quantity)),
          rate: round2(mv.rate),
          voucherId,
          voucherNumber: voucher.voucherNumber,
          fromLocation: '',
          toLocation: sanitizeStr(mv.toLocation || 'Main Warehouse', 80),
          date: reversalDate,
          notes: sanitizeStr(`Cancelled #${voucher.voucherNumber}: ${cancel.reason}`, 300),
          createdAt: serverTimestamp(),
        });
      });
      tx.update(voucherRef, {
        status: 'cancelled',
        workflowStatus: 'cancelled',
        remainingAmount: 0,
        cancelledReason: cancel.reason,
        updatedAt: serverTimestamp(),
      });
      // A cancelled expense stops counting, and keeps its voucher id so the screens can leave it out.
      expenses.forEach((expense) => tx.update(expense.ref, { status: 'rejected', updatedAt: serverTimestamp() }));
    } else {
      children.forEach((docs) => docs.forEach((d) => tx.delete(d.ref)));
      expenses.forEach((expense) => tx.delete(expense.ref));
      tx.delete(voucherRef);
    }

    products.forEach(({ ref, ...after }, id) => {
      if (!skipProducts?.has(id)) tx.update(ref, { ...after, updatedAt: serverTimestamp() });
    });

    if (linked && linked.id !== skipVoucherId) {
      tx.update(linked.ref, { ...linked.update, updatedAt: serverTimestamp() });
    }

    const logId = generateSafeId('log');
    tx.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
      id: logId,
      userId: actorUid,
      businessId: uid,
      action: `${cancel ? 'CANCEL' : 'DELETE'}_${voucher.voucherType.toUpperCase()}`,
      entityType: 'Voucher',
      entityId: voucherId,
      summary: sanitizeStr(
        cancel
          ? `Cancelled & reversed #${voucher.voucherNumber}: ${cancel.reason}`
          : `Deleted & reversed ${voucher.voucherType} #${voucher.voucherNumber}`,
        300
      ),
      createdAt: serverTimestamp(),
    });
  };
  return { voucher, products, linked, write };
}

/**
 * Cancels (`cancel` given) or deletes a voucher. Everything it changes is read inside the
 * transaction, so two people acting on the same records cannot reverse twice or undo each other's stock.
 */
async function reverseVoucher(uid: string, voucherId: string, cancel: { reason: string; datedToday?: boolean } | null): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      (await readReversal(tx, uid, voucherId, cancel))?.write();
    });
  } catch (error) {
    // Business-rule errors thrown inside the transaction carry a readable message; keep it.
    if (error instanceof Error && !(error as { code?: string }).code) throw error;
    handleFirestoreError(
      error,
      cancel ? OperationType.UPDATE : OperationType.DELETE,
      `businesses/${uid}/vouchers/${voucherId}`
    );
  }
}

/**
 * Applies a customer's / supplier's existing advance or credit to an open invoice or bill.
 * No cash moves and no ledger entry is posted (the party ledger already nets the advance);
 * only the document's paid/remaining/status and an `advance_applied` allocation record change.
 */
export async function applyPartyCreditToInvoice(
  uid: string,
  params: {
    invoice: Voucher;
    amount: number;
    date: string;
    accounts: Account[];
    vouchers: Voucher[];
    journalEntries: JournalEntry[];
  }
): Promise<PaymentRecord> {
  const { invoice, date, accounts, vouchers, journalEntries } = params;
  const amount = round2(Number(params.amount) || 0);
  if (amount <= 0) throw new Error('Amount to apply must be greater than zero.');
  if (invoice.voucherType !== 'sales' && invoice.voucherType !== 'purchase') {
    throw new Error('Advances can only be applied to sales invoices or purchase bills.');
  }
  const party = accounts.find((a) => a.id === invoice.partyAccountId);
  if (!party) throw new Error('This document has no customer/supplier, so there is no advance to apply.');

  const available = computeAvailablePartyCredit({
    party,
    side: invoice.voucherType === 'sales' ? 'customer' : 'supplier',
    vouchers,
    journalEntries,
  });
  if (amount > available + 0.005) {
    throw new Error(`Only ${available} of advance/credit is available for "${party.name}".`);
  }

  const actorUid = getActorUid(uid);
  const paymentId = generateSafeId('pmt');
  const voucherRef = doc(db, 'businesses', uid, 'vouchers', invoice.id);
  let record: PaymentRecord | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(voucherRef);
      if (!snap.exists()) throw new Error('Document no longer exists.');
      const live = snap.data() as Voucher;
      if (live.status === 'draft' || live.status === 'cancelled') {
        throw new Error('Cannot apply an advance to a Draft or Cancelled document.');
      }
      if (amount > round2(live.remainingAmount) + 0.005) {
        throw new Error(`Only ${round2(live.remainingAmount)} is still outstanding on this document.`);
      }
      const newPaid = round2(live.paidAmount + amount);
      const newRem = round2(Math.max(0, live.grandTotal - newPaid));
      const newStatus: Voucher['status'] = newRem <= 0.001 ? 'paid' : 'partial';
      tx.update(voucherRef, {
        paidAmount: newPaid,
        remainingAmount: newRem,
        status: newStatus,
        workflowStatus: newStatus === 'paid' ? 'paid' : 'partial',
        updatedAt: serverTimestamp(),
      });
      record = {
        id: paymentId,
        userId: actorUid,
        voucherId: live.id,
        linkedVoucherId: live.id,
        voucherNumber: live.voucherNumber,
        partyAccountId: party.id,
        partyName: sanitizeStr(party.name, 120),
        date,
        amount,
        paymentMethod: 'Other',
        paymentAccountId: '',
        paymentAccountName: 'Advance / credit applied',
        recordType: 'advance_applied',
        isReversed: false,
        reference: '',
        notes: sanitizeStr(`Advance applied to #${live.voucherNumber}`, 300),
      };
      tx.set(doc(db, 'businesses', uid, 'payments', paymentId), {
        ...record,
        businessId: uid,
        createdAt: serverTimestamp(),
      });
      const logId = generateSafeId('log');
      tx.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
        id: logId,
        userId: actorUid,
        businessId: uid,
        action: 'APPLY_ADVANCE',
        entityType: 'Voucher',
        entityId: live.id,
        summary: sanitizeStr(`Applied ${amount} advance of ${party.name} to #${live.voucherNumber}`, 300),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !(error as { code?: string }).code) throw error;
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/vouchers/${invoice.id}`);
  }
  return record as unknown as PaymentRecord;
}

/**
 * Records a partial/full/advance payment directly against an invoice (sales or purchase) with balanced double-entry accounting.
 */
export async function recordInvoicePayment(
  uid: string,
  params: {
    invoice: Voucher;
    amount: number;
    date: string;
    paymentMethod: PaymentMethod;
    paymentAccount: Account;
    reference?: string;
    notes?: string;
    allowAdvance?: boolean;
    accounts: Account[];
    business: BusinessProfile;
  }
): Promise<PaymentRecord> {
  const {
    invoice,
    amount,
    date,
    paymentMethod,
    paymentAccount,
    reference,
    notes,
    allowAdvance = false,
    accounts,
    business,
  } = params;

  const cleanAmt = round2(Number(amount) || 0);
  if (cleanAmt <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }
  if (invoice.status === 'draft' || invoice.status === 'cancelled') {
    throw new Error('Cannot record payment against a Draft or Cancelled invoice.');
  }
  const isSalesSide = invoice.voucherType === 'sales';
  const partyAcc =
    accounts.find((a) => a.id === invoice.partyAccountId) ||
    accounts.find((a) => a.systemCode === 'CASH_MAIN') ||
    paymentAccount;

  const voucherType: VoucherType = isSalesSide ? 'receipt' : 'payment';
  const settlementPrefix = formatDocSequenceNumber(business, voucherType);
  const receiptVoucherId = generateSafeId('vch');
  const paymentId = generateSafeId('pmt');

  const journalLines = buildVoucherJournalLines({
    voucherType,
    accounts,
    partyAccount: partyAcc,
    paymentAccount,
    subtotal: 0,
    discountAmount: 0,
    taxAmount: 0,
    otherCharges: 0,
    grandTotal: cleanAmt,
    paidAmount: cleanAmt,
    narration: notes || `Payment for #${invoice.voucherNumber}`,
  });

  const resolvedMethod = resolvePaymentMethod(paymentMethod, paymentAccount);

  const actorUid = getActorUid(uid);
  const paymentPayload: PaymentRecord & { businessId?: string } = {
    id: paymentId,
    userId: actorUid,
    businessId: uid,
    voucherId: receiptVoucherId,
    linkedVoucherId: invoice.id,
    voucherNumber: invoice.voucherNumber,
    partyAccountId: invoice.partyAccountId || '',
    partyName: invoice.partyName || 'Cash',
    date,
    amount: cleanAmt,
    paymentMethod: resolvedMethod,
    paymentAccountId: paymentAccount.id,
    paymentAccountName: sanitizeStr(paymentAccount.name, 120),
    recordType: 'payment',
    isReversed: false,
    reference: sanitizeStr(reference, 100),
    notes: sanitizeStr(notes || `Payment for #${invoice.voucherNumber}`, 300),
    createdAt: serverTimestamp(),
  };

  try {
    await runTransaction(db, async (tx) => {
      const bizRef = doc(db, 'businesses', uid);
      const invRef = doc(db, 'businesses', uid, 'vouchers', invoice.id);
      const [bizSnap, invSnap] = await Promise.all([tx.get(bizRef), tx.get(invRef)]);
      const closed = String(bizSnap.data()?.closedThroughDate || '');
      if (closed && date <= closed) throw closedPeriodError(closed, date);
      if (!invSnap.exists()) throw new Error('Target invoice not found.');
      const liveInv = invSnap.data() as Voucher;
      // The screen's copy may be old: another payment can have been recorded meanwhile.
      if (liveInv.status === 'draft' || liveInv.status === 'cancelled') {
        throw new Error('Cannot record payment against a Draft or Cancelled invoice.');
      }
      const due = round2(Number(liveInv.remainingAmount) || 0);
      if (!allowAdvance && cleanAmt > due + 0.01) {
        throw new Error(`Payment amount exceeds remaining invoice balance (${due}). Enable Advance Credit to record overpayment.`);
      }
      const allocatedAmt = round2(Math.min(due, cleanAmt));
      paymentPayload.recordType = cleanAmt > due + 0.01 ? 'advance' : 'payment';

      const liveBiz = bizSnap.exists() ? (bizSnap.data() as BusinessProfile) : business;
      const receiptNo = formatDocSequenceNumber(liveBiz, voucherType);

      tx.set(doc(db, 'businesses', uid, 'vouchers', receiptVoucherId), {
        id: receiptVoucherId,
        userId: actorUid,
        businessId: uid,
        voucherType,
        voucherNumber: receiptNo || settlementPrefix,
        date,
        dueDate: '',
        poNumber: '',
        partyAccountId: partyAcc.id,
        partyName: sanitizeStr(partyAcc.name, 120),
        primaryAccountId: '',
        primaryAccountName: '',
        paymentAccountId: paymentAccount.id,
        linkedVoucherId: invoice.id,
        linkedInvoiceNumber: invoice.voucherNumber,
        items: [],
        journalLines,
        subtotal: 0,
        discountAmount: 0,
        taxAmount: 0,
        otherCharges: 0,
        paymentMethod: resolvedMethod,
        paymentAccountName: sanitizeStr(paymentAccount.name, 120),
        paymentReference: sanitizeStr(reference, 100),
        ...(resolvedMethod === 'Cheque'
          ? { chequeNumber: sanitizeStr(reference, 60), chequeDate: date, chequeStatus: 'pending' }
          : {}),
        grandTotal: cleanAmt,
        paidAmount: cleanAmt,
        remainingAmount: 0,
        status: 'posted',
        workflowStatus: 'issued',
        isDraft: false,
        narration: sanitizeStr(notes || `Payment against #${invoice.voucherNumber}`, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'businesses', uid, 'payments', paymentId), paymentPayload);

      for (const jl of journalLines) {
        const jId = generateSafeId('jr');
        tx.set(doc(db, 'businesses', uid, 'journalEntries', jId), {
          id: jId,
          userId: actorUid,
          businessId: uid,
          voucherId: receiptVoucherId,
          voucherNumber: receiptNo || settlementPrefix,
          voucherType,
          date,
          accountId: jl.accountId,
          accountName: sanitizeStr(jl.accountName, 120),
          accountCategory: jl.accountCategory,
          debit: round2(jl.debit),
          credit: round2(jl.credit),
          ...(resolvedMethod === 'Cheque' && jl.accountCategory === 'Bank Accounts'
            ? { chequeNumber: sanitizeStr(reference, 60), chequeDate: date, chequeStatus: 'pending' }
            : {}),
          narration: sanitizeStr(jl.narration, 300),
          createdAt: serverTimestamp(),
        });
      }

      const newPaid = round2(Math.min(liveInv.grandTotal, liveInv.paidAmount + allocatedAmt));
      const newRem = round2(Math.max(0, liveInv.grandTotal - newPaid));
      const newStatus: Voucher['status'] =
        newRem <= 0.001 ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';

      tx.update(invRef, {
        paidAmount: newPaid,
        remainingAmount: newRem,
        status: newStatus,
        workflowStatus: newStatus === 'paid' ? 'paid' : newStatus === 'partial' ? 'partial' : 'issued',
        updatedAt: serverTimestamp(),
      });

      const nextSeqs = {
        ...(liveBiz.sequences || DEFAULT_SEQUENCES),
        [voucherType]: (liveBiz.sequences?.[voucherType] || 1) + 1,
      };
      tx.update(bizRef, { sequences: nextSeqs, updatedAt: serverTimestamp() });

      const logId = generateSafeId('log');
      tx.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
        id: logId,
        userId: actorUid,
        businessId: uid,
        action: 'RECORD_PAYMENT',
        entityType: 'Payment',
        entityId: paymentId,
        summary: sanitizeStr(`Recorded ${resolvedMethod} payment ${cleanAmt} for #${invoice.voucherNumber}`, 300),
        createdAt: serverTimestamp(),
      });
    });

    return paymentPayload;
  } catch (error) {
    if (error instanceof Error && !(error as { code?: string }).code) throw error;
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/payments/${paymentId}`);
  }
}

export async function refundPaymentRecord(
  uid: string,
  params: {
    payment: PaymentRecord;
    invoice: Voucher;
    accounts: Account[];
    business: BusinessProfile;
    reason?: string;
    /** The vouchers the screen already has. */
    knownVouchers?: Voucher[];
  }
): Promise<number> {
  const { payment, invoice, accounts, business, reason } = params;
  if (payment.recordType === 'advance_applied') {
    throw new Error('An applied advance moved no cash and cannot be refunded.');
  }
  if (payment.isReversed || payment.recordType === 'refund') {
    throw new Error('This payment has already been reversed/refunded.');
  }

  const cashAcc =
    accounts.find((a) => a.id === payment.paymentAccountId) ||
    accounts.find((a) => a.systemCode === 'CASH_MAIN') ||
    accounts[0];
  const partyId = payment.partyAccountId || invoice.partyAccountId || '';
  const partyAcc = partyId ? accounts.find((a) => a.id === partyId) : null;
  if (partyId && !partyAcc) throw new Error('The customer or supplier account of this payment was not found. Refresh and try again.');
  const partyName = partyAcc?.name || invoice.partyName || (invoice.voucherType === 'sales' ? 'Cash Sale' : 'Cash Purchase');

  const isSalesSide = invoice.voucherType === 'sales';
  const refundVoucherType: VoucherType = isSalesSide ? 'payment' : 'receipt';
  const refundVoucherId = generateSafeId('vch');
  const refundPmtId = generateSafeId('pmt');
  // Less than the payment when a return already gave some of the money back.
  let refundAmt = round2(payment.amount);

  // For customer refund: Debit Customer, Credit Cash/Bank (Payment voucher).
  // For supplier refund back: Debit Cash/Bank, Credit Supplier (Receipt voucher).
  // A cash sale or purchase has no customer or supplier: the sale or purchase itself is turned back.
  const refundLines = (source: Voucher) => {
    const narration = reason || `Refund of payment for #${invoice.voucherNumber}`;
    return partyAcc
      ? buildVoucherJournalLines({
          voucherType: refundVoucherType,
          accounts,
          partyAccount: partyAcc,
          paymentAccount: cashAcc,
          subtotal: 0,
          discountAmount: 0,
          taxAmount: 0,
          otherCharges: 0,
          grandTotal: refundAmt,
          paidAmount: refundAmt,
          narration,
        })
      : cashRefundLines(source, refundAmt, accounts, cashAcc, narration);
  };

  try {
    await runTransaction(db, async (tx) => {
      const bizRef = doc(db, 'businesses', uid);
      const invRef = doc(db, 'businesses', uid, 'vouchers', invoice.id);
      const [bizSnap, invSnap, paymentSnap, source] = await Promise.all([
        tx.get(bizRef),
        tx.get(invRef),
        tx.get(doc(db, 'businesses', uid, 'payments', payment.id)),
        payment.voucherId ? tx.get(doc(db, 'businesses', uid, 'vouchers', payment.voucherId)) : null,
      ]);
      if (!invSnap.exists()) throw new Error('Linked invoice not found.');
      const liveInv = invSnap.data() as Voucher;
      const original = { ...liveInv, id: invoice.id };
      const { entries, payments } = await returnHistory(uid, original, params.knownVouchers);
      const before = givenBack(original, entries, undefined, payments);
      refundAmt = round2(payment.amount);
      if (before.returned > 0) {
        if (before.left <= 0) {
          throw new Error('This money was already paid back with a return. Nothing is left to refund.');
        }
        refundAmt = Math.min(refundAmt, before.left);
      }
      // Another device may have refunded this payment since the screen loaded.
      if (!paymentSnap.exists()) throw new Error('This payment no longer exists. Refresh and check.');
      if (paymentSnap.data().isReversed) throw new Error('This payment has already been reversed/refunded.');
      // Cancelling a voucher already took its money back; refunding it too would do that twice.
      if (source?.data()?.status === 'cancelled') {
        throw new Error('This payment was already reversed when its voucher was cancelled.');
      }

      const liveBiz = bizSnap.exists() ? (bizSnap.data() as BusinessProfile) : business;
      const vNo = formatDocSequenceNumber(liveBiz, refundVoucherType);
      const journalLines = refundLines(liveInv);

      const actorUid = getActorUid(uid);
      tx.set(doc(db, 'businesses', uid, 'vouchers', refundVoucherId), {
        id: refundVoucherId,
        userId: actorUid,
        businessId: uid,
        voucherType: refundVoucherType,
        voucherNumber: vNo,
        date: todayISO(),
        dueDate: '',
        poNumber: '',
        partyAccountId: partyAcc?.id || '',
        partyName: sanitizeStr(partyName, 120),
        primaryAccountId: '',
        primaryAccountName: '',
        paymentAccountId: cashAcc.id,
        linkedVoucherId: invoice.id,
        linkedInvoiceNumber: invoice.voucherNumber,
        items: [],
        journalLines,
        subtotal: 0,
        discountAmount: 0,
        taxAmount: 0,
        otherCharges: 0,
        paymentMethod: payment.paymentMethod,
        paymentAccountName: sanitizeStr(cashAcc.name, 120),
        paymentReference: sanitizeStr(payment.reference, 100),
        grandTotal: refundAmt,
        paidAmount: refundAmt,
        remainingAmount: 0,
        status: 'posted',
        workflowStatus: 'issued',
        isDraft: false,
        narration: sanitizeStr(reason || `Payment Refund #${invoice.voucherNumber}`, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(doc(db, 'businesses', uid, 'payments', payment.id), {
        isReversed: true,
      });

      tx.set(doc(db, 'businesses', uid, 'payments', refundPmtId), {
        id: refundPmtId,
        userId: actorUid,
        businessId: uid,
        voucherId: refundVoucherId,
        linkedVoucherId: invoice.id,
        voucherNumber: invoice.voucherNumber,
        partyAccountId: partyAcc?.id || '',
        partyName: sanitizeStr(partyName, 120),
        date: todayISO(),
        amount: refundAmt,
        paymentMethod: payment.paymentMethod,
        paymentAccountId: cashAcc.id,
        paymentAccountName: sanitizeStr(cashAcc.name, 120),
        recordType: 'refund',
        isReversed: false,
        reference: sanitizeStr(payment.reference, 100),
        notes: sanitizeStr(reason || `Refund of payment ${payment.id}`, 300),
        createdAt: serverTimestamp(),
      });

      for (const jl of journalLines) {
        const jId = generateSafeId('jr');
        tx.set(doc(db, 'businesses', uid, 'journalEntries', jId), {
          id: jId,
          userId: actorUid,
          businessId: uid,
          voucherId: refundVoucherId,
          voucherNumber: vNo,
          voucherType: refundVoucherType,
          date: todayISO(),
          accountId: jl.accountId,
          accountName: sanitizeStr(jl.accountName, 120),
          accountCategory: jl.accountCategory,
          debit: round2(jl.debit),
          credit: round2(jl.credit),
          narration: sanitizeStr(jl.narration, 300),
          createdAt: serverTimestamp(),
        });
      }

      // A cash sale given back is turned back in the books; nobody is left owing for it.
      if (partyAcc && liveInv.status !== 'cancelled') {
        const newPaid = round2(Math.max(0, liveInv.paidAmount - refundAmt));
        const newRem = round2(Math.max(0, liveInv.grandTotal - newPaid));
        const newStatus: Voucher['status'] =
          newRem <= 0.001 ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';
        tx.update(invRef, {
          paidAmount: newPaid,
          remainingAmount: newRem,
          status: newStatus,
          workflowStatus: newStatus === 'paid' ? 'paid' : newStatus === 'partial' ? 'partial' : 'issued',
          updatedAt: serverTimestamp(),
        });
      }

      const nextSeqs = {
        ...(liveBiz.sequences || DEFAULT_SEQUENCES),
        [refundVoucherType]: (liveBiz.sequences?.[refundVoucherType] || 1) + 1,
      };
      tx.update(bizRef, { sequences: nextSeqs, updatedAt: serverTimestamp() });

      const logId = generateSafeId('log');
      tx.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
        id: logId,
        userId: actorUid,
        businessId: uid,
        action: 'REFUND_PAYMENT',
        entityType: 'Payment',
        entityId: refundPmtId,
        summary: sanitizeStr(`Refunded ${refundAmt} for #${invoice.voucherNumber}`, 300),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !(error as { code?: string }).code) throw error;
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/payments/${refundPmtId}`);
  }
  return refundAmt;
}

// =========================================================
// COMMERCIAL DOCUMENTS (Proforma, Quotation, Estimate, Delivery Challan)
// =========================================================

export async function saveCommercialDocument(
  uid: string,
  params: {
    id?: string;
    docType: CommercialDocType;
    docNumber: string;
    date: string;
    validUntil?: string;
    poNumber?: string;
    partyAccount?: Account | null;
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
    business: BusinessProfile;
  }
): Promise<CommercialDocument> {
  assertLineLimit(params.items);
  const { id: existingId, docType, business } = params;
  const colName = commercialCollectionName(docType);
  const docId = existingId || generateSafeId(docType.slice(0, 3));
  const docRef = doc(db, 'businesses', uid, colName, docId);
  const cleanNumber = sanitizeStr(params.docNumber, 50);
  if (!cleanNumber) throw new Error('Document number is required.');

  const actorUid = getActorUid(uid);
  const payload = {
    id: docId,
    userId: actorUid,
    businessId: uid,
    docType,
    docNumber: cleanNumber,
    date: params.date,
    validUntil: sanitizeStr(params.validUntil, 10),
    poNumber: sanitizeStr(params.poNumber, 60),
    partyAccountId: params.partyAccount?.id || '',
    partyName: sanitizeStr(params.partyAccount?.name || 'Walk-in / General', 120),
    customerPhone: sanitizeStr(params.partyAccount?.phone || '', 30),
    customerAddress: sanitizeStr(params.partyAccount?.address || '', 250),
    customerNtn: sanitizeStr(params.partyAccount?.ntn || '', 40),
    items: (params.items || []).slice(0, 50),
    subtotal: round2(params.subtotal),
    itemDiscountTotal: round2(Math.max(0, Number(params.itemDiscountTotal) || 0)),
    invoiceDiscountAmount: round2(Math.max(0, Number(params.invoiceDiscountAmount) || 0)),
    discountAmount: round2(params.discountAmount),
    discountType: params.discountType === 'fixed' ? 'fixed' : 'percent',
    discountPercent: round2(Math.min(100, Math.max(0, Number(params.discountPercent) || 0))),
    taxAmount: round2(params.taxAmount),
    taxEnabled: Boolean(params.taxEnabled),
    taxScope: params.taxScope === 'item' ? 'item' : 'invoice',
    taxMode: params.taxMode === 'inclusive' ? 'inclusive' : 'exclusive',
    taxRatePercent: round2(Math.min(100, Math.max(0, Number(params.taxRatePercent) || 0))),
    taxableAmount: round2(Math.max(0, Number(params.taxableAmount) || 0)),
    taxBreakdown: (params.taxBreakdown || []).slice(0, 20),
    otherCharges: round2(params.otherCharges),
    otherChargeLabel: sanitizeStr(params.otherChargeLabel, 80),
    otherChargesList: (params.otherChargesList || []).slice(0, 20),
    grandTotal: round2(params.grandTotal),
    status: params.status,
    vehicleNumber: sanitizeStr(params.vehicleNumber, 60),
    driverName: sanitizeStr(params.driverName, 100),
    warehouseName: sanitizeStr(params.warehouseName, 80),
    receiverName: sanitizeStr(params.receiverName, 100),
    templateId: sanitizeStr(params.templateId || business.defaultTemplateId || '', 128),
    termsAndConditions: sanitizeStr(params.termsAndConditions ?? business.defaultTerms ?? '', 1000),
    narration: sanitizeStr(params.narration, 400),
    convertedVoucherId: '',
    convertedVoucherNumber: '',
  };

  try {
    await runTransaction(db, async (tx) => {
      const bizRef = doc(db, 'businesses', uid);
      const bizSnap = await tx.get(bizRef);
      const existingSnap = existingId ? await tx.get(docRef) : null;

      if (existingSnap && existingSnap.exists()) {
        const prev = existingSnap.data() as CommercialDocument;
        const { userId: _keepOrigCreator, ...updateFields } = payload;
        tx.update(docRef, {
          ...updateFields,
          convertedVoucherId: prev.convertedVoucherId || '',
          convertedVoucherNumber: prev.convertedVoucherNumber || '',
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(docRef, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const liveBiz = bizSnap.exists() ? (bizSnap.data() as BusinessProfile) : business;
        const nextSeqs = {
          ...(liveBiz.sequences || DEFAULT_SEQUENCES),
          [docType]: (liveBiz.sequences?.[docType] || 1) + 1,
        };
        tx.update(bizRef, { sequences: nextSeqs, updatedAt: serverTimestamp() });
      }

      const logId = generateSafeId('log');
      tx.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
        id: logId,
        userId: actorUid,
        businessId: uid,
        action: `${existingId ? 'UPDATE' : 'CREATE'}_${docType.toUpperCase()}`,
        entityType: 'CommercialDoc',
        entityId: docId,
        summary: sanitizeStr(`${docType} #${cleanNumber} (${payload.partyName}) = ${payload.grandTotal}`, 300),
        createdAt: serverTimestamp(),
      });
    });

    return payload as unknown as CommercialDocument;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/${colName}/${docId}`);
  }
}

export async function updateCommercialDocStatus(
  uid: string,
  docType: CommercialDocType,
  docId: string,
  status: CommercialDocStatus,
  extra?: Partial<Pick<CommercialDocument, 'items' | 'convertedVoucherId' | 'convertedVoucherNumber'>>
): Promise<void> {
  const colName = commercialCollectionName(docType);
  try {
    await updateDoc(doc(db, 'businesses', uid, colName, docId), {
      status,
      ...(extra || {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${uid}/${colName}/${docId}`);
  }
}

export async function deleteCommercialDocument(
  uid: string,
  docType: CommercialDocType,
  docId: string
): Promise<void> {
  const colName = commercialCollectionName(docType);
  try {
    await deleteDoc(doc(db, 'businesses', uid, colName, docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/${colName}/${docId}`);
  }
}

export async function convertCommercialDocToSalesInvoice(
  uid: string,
  sourceDoc: CommercialDocument,
  params: {
    accounts: Account[];
    products: Product[];
    business: BusinessProfile;
    asDraft?: boolean;
  }
): Promise<Voucher> {
  if (sourceDoc.status === 'converted' && sourceDoc.convertedVoucherNumber) {
    throw new Error(`Already converted to Sales Invoice #${sourceDoc.convertedVoucherNumber}.`);
  }
  const { accounts, products, business, asDraft = false } = params;
  const partyAcc = accounts.find((a) => a.id === sourceDoc.partyAccountId) || null;
  const salesAcc = accounts.find((a) => a.systemCode === 'SALES_MAIN') || accounts.find((a) => a.category === 'Income Accounts') || null;
  const cashAcc = accounts.find((a) => a.systemCode === 'CASH_MAIN') || accounts.find((a) => a.category === 'Cash-in-hand') || null;
  const invNumber = formatDocSequenceNumber(business, 'sales');

  const created = await postVoucher(uid, {
    voucherType: 'sales',
    voucherNumber: invNumber,
    date: todayISO(),
    dueDate: todayISO(),
    poNumber: sourceDoc.poNumber || '',
    partyAccount: partyAcc,
    primaryAccount: salesAcc,
    paymentAccount: cashAcc,
    convertedFromId: sourceDoc.id,
    convertedFromType: sourceDoc.docType,
    items: sourceDoc.items,
    subtotal: sourceDoc.subtotal,
    itemDiscountTotal: sourceDoc.itemDiscountTotal,
    invoiceDiscountAmount: sourceDoc.invoiceDiscountAmount,
    discountAmount: sourceDoc.discountAmount,
    discountType: sourceDoc.discountType,
    discountPercent: sourceDoc.discountPercent,
    taxAmount: sourceDoc.taxAmount,
    taxEnabled: sourceDoc.taxEnabled,
    taxScope: sourceDoc.taxScope,
    taxMode: sourceDoc.taxMode,
    taxRatePercent: sourceDoc.taxRatePercent,
    taxableAmount: sourceDoc.taxableAmount,
    taxBreakdown: sourceDoc.taxBreakdown,
    otherCharges: sourceDoc.otherCharges,
    otherChargeLabel: sourceDoc.otherChargeLabel,
    otherChargesList: sourceDoc.otherChargesList,
    customerPhone: sourceDoc.customerPhone,
    customerAddress: sourceDoc.customerAddress,
    customerNtn: sourceDoc.customerNtn,
    grandTotal: sourceDoc.grandTotal,
    paidAmount: partyAcc ? 0 : sourceDoc.grandTotal,
    narration: sanitizeStr(`Converted from ${sourceDoc.docType.toUpperCase()} #${sourceDoc.docNumber}${sourceDoc.narration ? ` · ${sourceDoc.narration}` : ''}`, 400),
    accounts,
    products,
    business,
    isDraft: asDraft,
    templateId: sourceDoc.templateId,
    termsAndConditions: sourceDoc.termsAndConditions,
    warehouseName: sourceDoc.warehouseName,
  });

  await updateCommercialDocStatus(uid, sourceDoc.docType, sourceDoc.id, 'converted', {
    convertedVoucherId: created.id,
    convertedVoucherNumber: created.voucherNumber,
  });

  return created;
}

export async function convertEstimateToQuotation(
  uid: string,
  estimate: CommercialDocument,
  accounts: Account[],
  business: BusinessProfile
): Promise<CommercialDocument> {
  const partyAcc = accounts.find((a) => a.id === estimate.partyAccountId) || null;
  const qNo = formatDocSequenceNumber(business, 'quotation');
  const created = await saveCommercialDocument(uid, {
    docType: 'quotation',
    docNumber: qNo,
    date: todayISO(),
    validUntil: estimate.validUntil,
    poNumber: estimate.poNumber,
    partyAccount: partyAcc,
    items: estimate.items,
    subtotal: estimate.subtotal,
    itemDiscountTotal: estimate.itemDiscountTotal,
    invoiceDiscountAmount: estimate.invoiceDiscountAmount,
    discountAmount: estimate.discountAmount,
    discountType: estimate.discountType,
    discountPercent: estimate.discountPercent,
    taxAmount: estimate.taxAmount,
    taxEnabled: estimate.taxEnabled,
    taxScope: estimate.taxScope,
    taxMode: estimate.taxMode,
    taxRatePercent: estimate.taxRatePercent,
    taxableAmount: estimate.taxableAmount,
    taxBreakdown: estimate.taxBreakdown,
    otherCharges: estimate.otherCharges,
    otherChargeLabel: estimate.otherChargeLabel,
    otherChargesList: estimate.otherChargesList,
    grandTotal: estimate.grandTotal,
    status: 'draft',
    templateId: estimate.templateId,
    termsAndConditions: estimate.termsAndConditions,
    narration: sanitizeStr(`From Estimate #${estimate.docNumber}`, 400),
    business,
  });

  await updateCommercialDocStatus(uid, 'estimate', estimate.id, 'converted', {
    convertedVoucherId: created.id,
    convertedVoucherNumber: created.docNumber,
  });

  return created;
}

export async function convertPurchaseOrderToPurchaseBill(
  uid: string,
  sourceDoc: CommercialDocument,
  params: {
    accounts: Account[];
    products: Product[];
    business: BusinessProfile;
    asDraft?: boolean;
  }
): Promise<Voucher> {
  if (sourceDoc.status === 'converted' && sourceDoc.convertedVoucherNumber) {
    throw new Error(`Already converted to Purchase Bill #${sourceDoc.convertedVoucherNumber}.`);
  }
  const { accounts, products, business, asDraft = false } = params;
  const partyAcc = accounts.find((a) => a.id === sourceDoc.partyAccountId) || null;
  const purchAcc =
    accounts.find((a) => a.systemCode === 'PURCHASE_MAIN') ||
    accounts.find((a) => a.category === 'Expense Accounts') ||
    null;
  const cashAcc =
    accounts.find((a) => a.systemCode === 'CASH_MAIN') ||
    accounts.find((a) => a.category === 'Cash-in-hand') ||
    null;
  const purNumber = formatDocSequenceNumber(business, 'purchase');

  const created = await postVoucher(uid, {
    voucherType: 'purchase',
    voucherNumber: purNumber,
    date: todayISO(),
    dueDate: todayISO(),
    poNumber: sourceDoc.docNumber,
    partyAccount: partyAcc,
    primaryAccount: purchAcc,
    paymentAccount: cashAcc,
    convertedFromId: sourceDoc.id,
    convertedFromType: 'purchase_order',
    items: sourceDoc.items,
    subtotal: sourceDoc.subtotal,
    itemDiscountTotal: sourceDoc.itemDiscountTotal,
    invoiceDiscountAmount: sourceDoc.invoiceDiscountAmount,
    discountAmount: sourceDoc.discountAmount,
    discountType: sourceDoc.discountType,
    discountPercent: sourceDoc.discountPercent,
    taxAmount: sourceDoc.taxAmount,
    taxEnabled: sourceDoc.taxEnabled,
    taxScope: sourceDoc.taxScope,
    taxMode: sourceDoc.taxMode,
    taxRatePercent: sourceDoc.taxRatePercent,
    taxableAmount: sourceDoc.taxableAmount,
    taxBreakdown: sourceDoc.taxBreakdown,
    otherCharges: sourceDoc.otherCharges,
    otherChargeLabel: sourceDoc.otherChargeLabel,
    otherChargesList: sourceDoc.otherChargesList,
    customerPhone: sourceDoc.customerPhone,
    customerAddress: sourceDoc.customerAddress,
    customerNtn: sourceDoc.customerNtn,
    grandTotal: sourceDoc.grandTotal,
    paidAmount: partyAcc ? 0 : sourceDoc.grandTotal,
    narration: sanitizeStr(
      `Converted from Purchase Order #${sourceDoc.docNumber}${sourceDoc.narration ? ` · ${sourceDoc.narration}` : ''}`,
      400
    ),
    accounts,
    products,
    business,
    isDraft: asDraft,
    templateId: sourceDoc.templateId,
    termsAndConditions: sourceDoc.termsAndConditions,
    warehouseName: sourceDoc.warehouseName,
  });

  await updateCommercialDocStatus(uid, sourceDoc.docType, sourceDoc.id, 'converted', {
    convertedVoucherId: created.id,
    convertedVoucherNumber: created.voucherNumber,
  });

  return created;
}

// =========================================================
// RECURRING INVOICES
// =========================================================

export function computeNextRunDate(
  currentIso: string,
  frequency: RecurringFrequency,
  customIntervalDays?: number,
  /** The day of the month the schedule started on, to return to it after a shorter month. */
  anchorDay = 0
): string {
  const parts = currentIso.split('-').map(Number);
  const d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
  const months = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : frequency === 'half_yearly' ? 6 : frequency === 'yearly' ? 12 : 0;

  if (frequency === 'daily') d.setDate(d.getDate() + 1);
  else if (frequency === 'weekly') d.setDate(d.getDate() + 7);
  else if (months) {
    const day = d.getDate();
    const endOfMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() === day;
    const wanted = endOfMonth && anchorDay > day ? anchorDay : day;
    d.setDate(1);
    d.setMonth(d.getMonth() + months);
    d.setDate(Math.min(wanted, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  } else d.setDate(d.getDate() + Math.max(1, Number(customIntervalDays) || 30));

  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export async function saveRecurringRule(
  uid: string,
  params: {
    id?: string;
    ruleNumber: string;
    title: string;
    partyAccount: Account;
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
    nextRunDate?: string;
    autoMode: 'draft' | 'issued';
    templateId?: string;
    termsAndConditions?: string;
    narration?: string;
    business: BusinessProfile;
  }
): Promise<RecurringInvoiceRule> {
  assertLineLimit(params.items);
  const ruleId = params.id || generateSafeId('rec');
  const ruleRef = doc(db, 'businesses', uid, 'recurringInvoices', ruleId);
  const cleanNo = sanitizeStr(params.ruleNumber, 50);

  const actorUid = getActorUid(uid);
  const payload = {
    id: ruleId,
    userId: actorUid,
    businessId: uid,
    ruleNumber: cleanNo,
    title: sanitizeStr(params.title, 120),
    partyAccountId: params.partyAccount.id,
    partyName: sanitizeStr(params.partyAccount.name, 120),
    customerPhone: sanitizeStr(params.partyAccount.phone, 30),
    customerAddress: sanitizeStr(params.partyAccount.address, 250),
    customerNtn: sanitizeStr(params.partyAccount.ntn, 40),
    items: params.items.slice(0, 50),
    subtotal: round2(params.subtotal),
    discountAmount: round2(params.discountAmount),
    discountType: params.discountType === 'fixed' ? 'fixed' : 'percent',
    discountPercent: round2(Math.min(100, Math.max(0, Number(params.discountPercent) || 0))),
    taxAmount: round2(params.taxAmount),
    taxEnabled: Boolean(params.taxEnabled),
    taxMode: params.taxMode === 'inclusive' ? 'inclusive' : 'exclusive',
    taxRatePercent: round2(Math.min(100, Math.max(0, Number(params.taxRatePercent) || 0))),
    taxBreakdown: (params.taxBreakdown || []).slice(0, 20),
    otherCharges: round2(params.otherCharges),
    grandTotal: round2(params.grandTotal),
    frequency: params.frequency,
    customIntervalDays: Math.max(1, Number(params.customIntervalDays) || 30),
    startDate: params.startDate,
    endDate: sanitizeStr(params.endDate, 10),
    nextRunDate: params.nextRunDate || params.startDate,
    lastRunDate: '',
    generatedCount: 0,
    status: 'active' as const,
    autoMode: params.autoMode,
    templateId: sanitizeStr(params.templateId || params.business.defaultTemplateId || '', 128),
    termsAndConditions: sanitizeStr(params.termsAndConditions ?? params.business.defaultTerms ?? '', 1000),
    narration: sanitizeStr(params.narration, 400),
  };

  try {
    await runTransaction(db, async (tx) => {
      const bizRef = doc(db, 'businesses', uid);
      const bizSnap = await tx.get(bizRef);
      const existingSnap = params.id ? await tx.get(ruleRef) : null;
      if (existingSnap && existingSnap.exists()) {
        const prev = existingSnap.data() as RecurringInvoiceRule;
        const { userId: _keepOrigCreator, ...updateFields } = payload;
        tx.update(ruleRef, {
          ...updateFields,
          lastRunDate: prev.lastRunDate || '',
          generatedCount: prev.generatedCount || 0,
          status: prev.status || 'active',
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(ruleRef, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const liveBiz = bizSnap.exists() ? (bizSnap.data() as BusinessProfile) : params.business;
        const nextSeqs = {
          ...(liveBiz.sequences || DEFAULT_SEQUENCES),
          recurring: (liveBiz.sequences?.recurring || 1) + 1,
        };
        tx.update(bizRef, { sequences: nextSeqs, updatedAt: serverTimestamp() });
      }
    });
    return payload as unknown as RecurringInvoiceRule;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/recurringInvoices/${ruleId}`);
  }
}

export async function updateRecurringRuleStatus(
  uid: string,
  ruleId: string,
  status: RecurringInvoiceRule['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'businesses', uid, 'recurringInvoices', ruleId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${uid}/recurringInvoices/${ruleId}`);
  }
}

/** Creates an instalment plan, or updates one (the schedule, title, notes or open/closed). The ledger is not touched. */
export async function saveInstallmentPlan(
  uid: string,
  params: {
    id?: string;
    partyAccount: Account;
    title: string;
    totalAmount: number;
    startDate: string;
    installments: InstallmentLine[];
    notes?: string;
    status?: InstallmentPlan['status'];
  }
): Promise<string> {
  const installments = params.installments.map((l) => ({ dueDate: l.dueDate, amount: round2(l.amount) }));
  const totalAmount = round2(params.totalAmount);
  const problems = validatePlan({ partyAccountId: params.partyAccount.id, totalAmount, installments });
  if (problems.length) throw new Error(problems[0]);
  const planId = params.id || generateSafeId('qist');
  const ref = doc(db, 'businesses', uid, 'installmentPlans', planId);
  const fields = {
    id: planId,
    businessId: uid,
    partyAccountId: params.partyAccount.id,
    partyName: sanitizeStr(params.partyAccount.name, 120),
    title: sanitizeStr(params.title, 120),
    totalAmount,
    startDate: params.startDate,
    installments,
    status: params.status || 'active',
    notes: sanitizeStr(params.notes, 400),
  };
  try {
    if (params.id) {
      await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, { ...fields, userId: getActorUid(uid), createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
    return planId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/installmentPlans/${planId}`);
  }
}

export interface PortalLinkInfo {
  token: string;
  expiresAt: Date;
}

/** The business's own record of a customer's statement link, or null when none was made. */
export async function getPortalLink(uid: string, accountId: string): Promise<PortalLinkInfo | null> {
  try {
    const snap = await getDoc(doc(db, 'businesses', uid, 'portalLinks', accountId));
    if (!snap.exists()) return null;
    const data = snap.data() as { token?: string; expiresAt?: { toDate: () => Date } };
    if (!data.token || !data.expiresAt) return null;
    return { token: data.token, expiresAt: data.expiresAt.toDate() };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `businesses/${uid}/portalLinks/${accountId}`);
  }
}

/**
 * Makes or refreshes a customer's public statement link. The link record and the public page are written in one
 * batch (the rules require the record for the same token). An unexpired link keeps its address and gets fresh
 * data; a new, expired or missing one gets a new secret token (the old address then stops working).
 */
export async function publishPortalLink(
  uid: string,
  params: { accountId: string; snapshot: PortalSnapshot; validDays: number; existing?: PortalLinkInfo | null }
): Promise<PortalLinkInfo> {
  const expiresAt = new Date(Date.now() + Math.min(365, Math.max(1, Math.floor(params.validDays))) * 86400000);
  const actor = getActorUid(uid);
  const publicFields = { ...params.snapshot, expiresAt: Timestamp.fromDate(expiresAt) };
  const linkRef = (token: string, createdAt: boolean) => ({
    id: params.accountId,
    userId: actor,
    businessId: uid,
    accountId: params.accountId,
    token,
    expiresAt: Timestamp.fromDate(expiresAt),
    updatedAt: serverTimestamp(),
    ...(createdAt ? { createdAt: serverTimestamp() } : {}),
  });
  const recordRef = doc(db, 'businesses', uid, 'portalLinks', params.accountId);
  const reusable = params.existing && params.existing.expiresAt.getTime() > Date.now() ? params.existing.token : '';

  const createNew = async (): Promise<PortalLinkInfo> => {
    const token = newPortalToken();
    const batch = writeBatch(db);
    batch.set(recordRef, linkRef(token, true));
    batch.set(doc(db, 'customerPortals', token), { ...publicFields, token, businessId: uid, accountId: params.accountId, createdBy: actor, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    await batch.commit();
    return { token, expiresAt };
  };

  try {
    if (reusable) {
      try {
        const batch = writeBatch(db);
        batch.set(recordRef, linkRef(reusable, true));
        batch.update(doc(db, 'customerPortals', reusable), { ...publicFields, updatedAt: serverTimestamp() });
        await batch.commit();
        return { token: reusable, expiresAt };
      } catch {
        // The public page is gone (removed by hand): start again with a new address.
      }
    }
    return await createNew();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/portalLinks/${params.accountId}`);
  }
}

/** Stops sharing: removes the public page and the record, so the old address reads nothing. */
export async function stopPortalLink(uid: string, accountId: string, token: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'businesses', uid, 'portalLinks', accountId));
    batch.delete(doc(db, 'customerPortals', token));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/portalLinks/${accountId}`);
  }
}

/** Adds a staff member, or changes one. Salary slips already written keep their own amounts. */
export async function saveEmployee(
  uid: string,
  params: { id?: string; name: string; phone?: string; jobTitle?: string; monthlySalary: number; joinDate?: string; status?: Employee['status']; notes?: string }
): Promise<string> {
  const name = sanitizeStr(params.name, 120);
  if (!name) throw new Error('Enter the staff member\'s name.');
  const monthlySalary = round2(params.monthlySalary);
  if (!(monthlySalary >= 0)) throw new Error('The salary cannot be negative.');
  const id = params.id || generateSafeId('emp');
  const fields = {
    id,
    businessId: uid,
    name,
    phone: sanitizeStr(params.phone, 30),
    jobTitle: sanitizeStr(params.jobTitle, 60),
    monthlySalary,
    joinDate: sanitizeStr(params.joinDate, 10),
    status: params.status || 'active',
    notes: sanitizeStr(params.notes, 400),
  };
  const ref = doc(db, 'businesses', uid, 'employees', id);
  try {
    if (params.id) await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
    else await setDoc(ref, { ...fields, userId: getActorUid(uid), createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/employees/${id}`);
  }
}

export async function deleteEmployee(uid: string, empId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', uid, 'employees', empId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/employees/${empId}`);
  }
}

/**
 * Writes the month's salary slip of an employee (one document per employee and month, so preparing twice never
 * doubles it). The net is always worked out here from the parts. Paying is a separate, ordinary expense voucher.
 */
export async function saveSalarySlip(
  uid: string,
  params: {
    employee: Pick<Employee, 'id' | 'name'>;
    month: string;
    basic: number;
    additions: number;
    absentDays: number;
    otherDeductions: number;
    notes?: string;
    /** Set when the slip is paid (or cleared with '' when paying again after a cancelled payment). */
    paidVoucherId?: string;
    paidDate?: string;
    isNew?: boolean;
  }
): Promise<string> {
  const input = {
    basic: round2(params.basic),
    additions: round2(params.additions),
    absentDays: Math.round(Number(params.absentDays) * 2) / 2,
    otherDeductions: round2(params.otherDeductions),
    month: params.month,
  };
  const problems = validateSlip(input);
  if (problems.length) throw new Error(problems[0]);
  const id = slipId(params.employee.id, params.month);
  const fields = {
    id,
    businessId: uid,
    employeeId: params.employee.id,
    employeeName: sanitizeStr(params.employee.name, 120),
    month: params.month,
    basic: input.basic,
    additions: input.additions,
    absentDays: input.absentDays,
    otherDeductions: input.otherDeductions,
    net: netSalary(input),
    notes: sanitizeStr(params.notes, 400),
    ...(params.paidVoucherId !== undefined ? { paidVoucherId: params.paidVoucherId, paidDate: sanitizeStr(params.paidDate, 10) } : {}),
  };
  const ref = doc(db, 'businesses', uid, 'salarySlips', id);
  try {
    if (params.isNew) await setDoc(ref, { ...fields, userId: getActorUid(uid), createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    else await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/salarySlips/${id}`);
  }
}

const pieceRef = (uid: string, id: string) => doc(db, 'businesses', uid, 'pieceRecords', id);

/** One entry: pieces made on a day and the rate per piece (several entries on a day are added up). */
export async function addPieceEntry(uid: string, params: { date: string; weekStart: string; pieces: number; rate: number; note?: string }): Promise<string> {
  const pieces = Math.round(params.pieces * 100) / 100;
  const rate = Math.round(params.rate * 100) / 100;
  const problems = validatePieces({ pieces, rate, date: params.date, weekStart: params.weekStart });
  if (problems.length) throw new Error(problems[0]);
  const id = generateSafeId('pc');
  try {
    await setDoc(pieceRef(uid, id), {
      id, userId: getActorUid(uid), businessId: uid, kind: 'day', date: params.date, weekStart: params.weekStart,
      pieces, rate, note: sanitizeStr(params.note, 300), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/pieceRecords/${id}`);
  }
}

export async function updatePieceEntry(uid: string, id: string, params: { pieces: number; rate: number; note?: string; date: string; weekStart: string }): Promise<void> {
  const pieces = Math.round(params.pieces * 100) / 100;
  const rate = Math.round(params.rate * 100) / 100;
  const problems = validatePieces({ pieces, rate, date: params.date, weekStart: params.weekStart });
  if (problems.length) throw new Error(problems[0]);
  try {
    // The creator (userId) stays as it was: the rules do not let anyone else change it.
    await updateDoc(pieceRef(uid, id), {
      id, businessId: uid, kind: 'day', date: params.date, weekStart: params.weekStart,
      pieces, rate, note: sanitizeStr(params.note, 300), updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/pieceRecords/${id}`);
  }
}

/** A payment against a week, written right after its expense voucher was saved. */
export async function recordPiecePayment(uid: string, params: { weekStart: string; date: string; amount: number; note?: string; voucherId: string }): Promise<string> {
  const amount = Math.round(params.amount * 100) / 100;
  const problems = validatePiecePayment({ amount, date: params.date });
  if (problems.length) throw new Error(problems[0]);
  const id = generateSafeId('ppay');
  try {
    await setDoc(pieceRef(uid, id), {
      id, userId: getActorUid(uid), businessId: uid, kind: 'pay', date: params.date, weekStart: params.weekStart,
      amount, note: sanitizeStr(params.note, 300), voucherId: params.voucherId, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/pieceRecords/${id}`);
  }
}

export async function deletePieceRecord(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(pieceRef(uid, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/pieceRecords/${id}`);
  }
}

/** Records one payment against a month's salary, right after its expense voucher was saved. */
export async function recordSalaryPayment(
  uid: string,
  params: { employee: Pick<Employee, 'id' | 'name'>; month: string; date: string; amount: number; kind: PaymentKind; note?: string; voucherId: string }
): Promise<string> {
  const amount = round2(params.amount);
  const problems = validatePayment({ amount, kind: params.kind, month: params.month, date: params.date });
  if (problems.length) throw new Error(problems[0]);
  const id = generateSafeId('spay');
  try {
    await setDoc(doc(db, 'businesses', uid, 'salaryPayments', id), {
      id,
      userId: getActorUid(uid),
      businessId: uid,
      employeeId: params.employee.id,
      employeeName: sanitizeStr(params.employee.name, 120),
      month: params.month,
      date: params.date,
      amount,
      kind: params.kind,
      note: sanitizeStr(params.note, 300),
      voucherId: params.voucherId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/salaryPayments/${id}`);
  }
}

export async function deleteSalaryPayment(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', uid, 'salaryPayments', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/salaryPayments/${id}`);
  }
}

export async function deleteSalarySlip(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', uid, 'salarySlips', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/salarySlips/${id}`);
  }
}

export async function deleteInstallmentPlan(uid: string, planId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', uid, 'installmentPlans', planId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/installmentPlans/${planId}`);
  }
}

export async function deleteRecurringRule(uid: string, ruleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', uid, 'recurringInvoices', ruleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/recurringInvoices/${ruleId}`);
  }
}

export async function generateInvoiceFromRecurringRule(
  uid: string,
  rule: RecurringInvoiceRule,
  params: {
    accounts: Account[];
    products: Product[];
    business: BusinessProfile;
    runDateOverride?: string;
  }
): Promise<Voucher> {
  const { accounts, products, runDateOverride } = params;
  // Read now: another schedule may have just used the next invoice number.
  const liveSnap = await getDoc(doc(db, 'businesses', uid));
  const business = liveSnap.exists() ? (liveSnap.data() as BusinessProfile) : params.business;
  const runDate = runDateOverride || rule.nextRunDate || todayISO();
  const idempotencyKey = `rec_${rule.id}_${runDate}`;

  const partyAccount = accounts.find((a) => a.id === rule.partyAccountId) || null;
  const salesAcc = accounts.find((a) => a.systemCode === 'SALES_MAIN') || accounts.find((a) => a.category === 'Income Accounts') || null;
  const cashAcc = accounts.find((a) => a.systemCode === 'CASH_MAIN') || accounts.find((a) => a.category === 'Cash-in-hand') || null;

  const dueDate = computeNextRunDate(runDate, 'weekly'); // default net-7 due date
  const firstSeq = Number(business.sequences?.sales) || 1;
  const post = (invNumber: string, key: string) => postVoucher(uid, {
    voucherType: 'sales',
    voucherNumber: invNumber,
    date: runDate,
    dueDate,
    poNumber: rule.ruleNumber,
    partyAccount,
    primaryAccount: salesAcc,
    paymentAccount: cashAcc,
    convertedFromId: rule.id,
    convertedFromType: 'recurring',
    items: rule.items,
    subtotal: rule.subtotal,
    discountAmount: rule.discountAmount,
    discountType: rule.discountType,
    discountPercent: rule.discountPercent,
    taxAmount: rule.taxAmount,
    taxEnabled: rule.taxEnabled,
    taxMode: rule.taxMode,
    taxRatePercent: rule.taxRatePercent,
    taxBreakdown: rule.taxBreakdown,
    otherCharges: rule.otherCharges,
    customerPhone: rule.customerPhone,
    customerAddress: rule.customerAddress,
    customerNtn: rule.customerNtn,
    grandTotal: rule.grandTotal,
    paidAmount: 0,
    narration: sanitizeStr(`Recurring: ${rule.title}${rule.narration ? ` · ${rule.narration}` : ''}`, 400),
    accounts,
    products,
    business,
    isDraft: rule.autoMode === 'draft',
    templateId: rule.templateId,
    termsAndConditions: rule.termsAndConditions,
    idempotencyKey: key,
  });

  // A number typed by hand earlier may be in the way; take the next free one.
  let created: Voucher | null = null;
  for (let step = 0; !created; step++) {
    try {
      const invNumber = formatDocSequenceNumber(business, 'sales', firstSeq + step);
      created = await postUnlessCancelled(idempotencyKey, (key) => post(invNumber, key));
    } catch (error) {
      if (step >= 50 || !(error instanceof Error) || !error.message.startsWith('Duplicate ')) throw error;
    }
  }

  const nextDate = computeNextRunDate(runDate, rule.frequency, rule.customIntervalDays, Number(rule.startDate?.slice(8, 10)) || 0);
  const completed = Boolean(rule.endDate && nextDate > rule.endDate);

  try {
    await updateDoc(doc(db, 'businesses', uid, 'recurringInvoices', rule.id), {
      lastRunDate: runDate,
      nextRunDate: nextDate,
      // A second run on the same day returns the invoice already made, so it is not counted again.
      generatedCount: (rule.generatedCount || 0) + (rule.lastRunDate === runDate ? 0 : 1),
      status: completed ? 'completed' : rule.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${uid}/recurringInvoices/${rule.id}`);
  }

  return created;
}

// =========================================================
// INVOICE TEMPLATES
// =========================================================

export async function saveInvoiceTemplate(
  uid: string,
  params: Omit<InvoiceTemplateConfig, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<InvoiceTemplateConfig> {
  const id = params.id || generateSafeId('tpl');
  const actorUid = getActorUid(uid);
  const ref = doc(db, 'businesses', uid, 'invoiceTemplates', id);

  const payload = {
    id,
    userId: actorUid,
    businessId: uid,
    name: sanitizeStr(params.name, 80),
    preset: params.preset,
    accentColor: sanitizeStr(params.accentColor || '#087C46', 20),
    fontStyle: params.fontStyle || 'sans',
    paperSize: params.paperSize || 'a4',
    invoiceTitle: sanitizeStr(params.invoiceTitle || 'SALES INVOICE', 80),
    headerNote: sanitizeStr(params.headerNote || '', 250),
    footerNote: sanitizeStr(params.footerNote || '', 300),
    termsAndConditions: sanitizeStr(params.termsAndConditions || '', 1000),
    bankPaymentDetails: sanitizeStr(params.bankPaymentDetails || '', 400),
    showLogo: Boolean(params.showLogo),
    showSignature: Boolean(params.showSignature),
    showTaxBreakdown: Boolean(params.showTaxBreakdown),
    showAmountInWords: Boolean(params.showAmountInWords),
    showPaymentHistory: Boolean(params.showPaymentHistory),
    isDefault: Boolean(params.isDefault),
  };

  try {
    if (params.id) {
      const { userId: _keepOrigCreator, ...updateFields } = payload;
      await updateDoc(ref, { ...updateFields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }

    if (params.isDefault) {
      await updateDoc(doc(db, 'businesses', uid), {
        defaultTemplateId: id,
        updatedAt: serverTimestamp(),
      });
    }
    return payload as unknown as InvoiceTemplateConfig;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/invoiceTemplates/${id}`);
  }
}

export async function deleteInvoiceTemplate(uid: string, templateId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', uid, 'invoiceTemplates', templateId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${uid}/invoiceTemplates/${templateId}`);
  }
}

// =========================================================
// SUPPLIERS, WAREHOUSES, EXPENSES & TAX PROFILES
// =========================================================

export async function createSupplierWithAccount(
  businessId: string,
  input: {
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
  }
): Promise<{ account: Account; supplier: SupplierRecord }> {
  const id = generateSafeId('sup');
  const actorUid = getActorUid(businessId);
  const openingBal = round2(Math.max(0, Number(input.openingBalance) || 0));
  const cleanGroup = sanitizeStr(input.groupName, 80);

  const accountPayload = {
    id,
    userId: actorUid,
    businessId,
    name: sanitizeStr(input.supplierName, 120),
    category: 'Suppliers' as AccountCategory,
    groupName: cleanGroup,
    openingBalance: openingBal,
    openingType: 'Cr' as const,
    phone: sanitizeStr(input.phone, 30),
    email: sanitizeStr(input.email, 150),
    businessName: sanitizeStr(input.businessName, 120),
    address: sanitizeStr(input.address, 250),
    city: sanitizeStr(input.city, 60),
    country: sanitizeStr(input.country, 80),
    ntn: sanitizeStr(input.taxNumber, 40),
    paymentTerms: sanitizeStr(input.paymentTerms, 80),
    notes: sanitizeStr(input.notes, 300),
    isSystem: false,
    systemCode: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const supplierPayload = {
    supplierId: id,
    userId: actorUid,
    businessId,
    accountId: id,
    supplierName: sanitizeStr(input.supplierName, 120),
    businessName: sanitizeStr(input.businessName, 120),
    groupName: cleanGroup,
    phone: sanitizeStr(input.phone, 30),
    email: sanitizeStr(input.email, 150),
    address: sanitizeStr(input.address, 250),
    city: sanitizeStr(input.city, 60),
    country: sanitizeStr(input.country, 80),
    taxNumber: sanitizeStr(input.taxNumber, 40),
    openingBalance: openingBal,
    paymentTerms: sanitizeStr(input.paymentTerms, 80),
    notes: sanitizeStr(input.notes, 300),
    documentUrl: sanitizeStr(input.documentUrl, 1200),
    createdBy: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'businesses', businessId, 'accounts', id), accountPayload);
    batch.set(doc(db, 'businesses', businessId, 'suppliers', id), supplierPayload);
    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
      id: logId,
      userId: actorUid,
      businessId,
      action: 'CREATE_SUPPLIER',
      entityType: 'Supplier',
      entityId: id,
      summary: sanitizeStr(`Created supplier: ${supplierPayload.supplierName}`, 300),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      account: accountPayload as unknown as Account,
      supplier: supplierPayload as unknown as SupplierRecord,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${businessId}/suppliers/${id}`);
  }
}

export async function deleteSupplierRecord(businessId: string, supplierId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'suppliers', supplierId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${businessId}/suppliers/${supplierId}`);
  }
}

export async function saveWarehouse(
  businessId: string,
  input: {
    id?: string;
    name: string;
    code?: string;
    city?: string;
    address?: string;
    managerName?: string;
    isDefault: boolean;
  }
): Promise<WarehouseRecord> {
  const id = input.id || generateSafeId('wh');
  const actorUid = getActorUid(businessId);
  const ref = doc(db, 'businesses', businessId, 'warehouses', id);
  const payload = {
    id,
    userId: actorUid,
    businessId,
    name: sanitizeStr(input.name, 100),
    code: sanitizeStr(input.code, 30),
    city: sanitizeStr(input.city, 60),
    address: sanitizeStr(input.address, 250),
    managerName: sanitizeStr(input.managerName, 100),
    isDefault: Boolean(input.isDefault),
  };

  try {
    if (input.id) {
      const { userId: _keepOrigCreator, ...updates } = payload;
      await updateDoc(ref, { ...updates, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
    return payload as WarehouseRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${businessId}/warehouses/${id}`);
  }
}

export async function deleteWarehouse(businessId: string, warehouseId: string): Promise<void> {
  const [warehouseDocs, productDocs, movementDocs] = await Promise.all(
    ['warehouses', 'products', 'stockMovements'].map((subCol) => queryBusinessSubDocs(businessId, subCol))
  );
  const warehouses = warehouseDocs.map((d) => d.data() as WarehouseRecord);
  const name = (warehouseDocs.find((d) => d.id === warehouseId)?.data() as WarehouseRecord | undefined)?.name;
  const movements = movementDocs.map((d) => d.data() as StockMovement);
  const home = defaultWarehouseName(warehouses);
  const holdsStock =
    !!name &&
    productDocs.some((d) => {
      const stock = computeWarehouseStock({ product: d.data() as Product, movements, defaultWarehouse: home });
      return Math.abs(stock.get(name) || 0) > 0.001;
    });
  if (holdsStock) {
    throw new Error(`"${name}" still has stock. Transfer or sell the stock before deleting this warehouse.`);
  }
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'warehouses', warehouseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${businessId}/warehouses/${warehouseId}`);
  }
}

export async function recordExpense(
  businessId: string,
  input: {
    /** Optional deterministic id (used by the recurring generator to stay idempotent). */
    id?: string;
    expenseAccount: Account;
    paymentAccount: Account;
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
  }
): Promise<ExpenseRecord> {
  const cleanAmt = round2(Math.max(0, Number(input.amount) || 0));
  if (cleanAmt <= 0) throw new Error('Expense amount must be greater than zero.');
  const id = input.id && /^[A-Za-z0-9_-]{1,128}$/.test(input.id) ? input.id : generateSafeId('exp');
  const actorUid = getActorUid(businessId);
  const resolvedStatus = input.status || 'paid';
  const shouldPostLedger = resolvedStatus === 'paid';
  if (shouldPostLedger) await assertOpenPeriod(businessId, input.date || todayISO());
  const voucherId = shouldPostLedger ? generateSafeId('vch') : '';
  const vNo = shouldPostLedger ? `EXP-${Date.now().toString().slice(-5)}` : '';

  const payload: Record<string, unknown> = {
    id,
    userId: actorUid,
    businessId,
    voucherId,
    voucherNumber: vNo,
    expenseAccountId: input.expenseAccount.id,
    expenseAccountName: sanitizeStr(input.expenseAccount.name, 120),
    paymentAccountId: input.paymentAccount.id,
    paymentAccountName: sanitizeStr(input.paymentAccount.name, 120),
    category: sanitizeStr(input.category || input.expenseAccount.name, 80),
    date: input.date || todayISO(),
    amount: cleanAmt,
    vendorName: sanitizeStr(input.vendorName, 120),
    department: sanitizeStr(input.department, 80),
    employeeName: sanitizeStr(input.employeeName, 100),
    status: resolvedStatus,
    isRecurring: Boolean(input.isRecurring),
    ...(input.isRecurring && input.frequency ? { frequency: input.frequency } : {}),
    reference: sanitizeStr(input.reference, 100),
    receiptUrl: sanitizeStr(input.receiptUrl, 1200),
    notes: sanitizeStr(input.notes, 300),
    createdBy: actorUid,
  };

  try {
    const batch = writeBatch(db);

    if (shouldPostLedger) {
      // Record balanced voucher + journal entries + expense record atomically
      batch.set(doc(db, 'businesses', businessId, 'vouchers', voucherId), {
        id: voucherId,
        userId: actorUid,
        businessId,
        voucherType: 'payment',
        voucherNumber: vNo,
        date: payload.date,
        dueDate: '',
        poNumber: '',
        partyAccountId: input.expenseAccount.id,
        partyName: payload.expenseAccountName,
        primaryAccountId: input.expenseAccount.id,
        primaryAccountName: payload.expenseAccountName,
        paymentAccountId: input.paymentAccount.id,
        linkedVoucherId: '',
        linkedInvoiceNumber: '',
        items: [],
        journalLines: [
          {
            accountId: input.expenseAccount.id,
            accountName: payload.expenseAccountName,
            accountCategory: input.expenseAccount.category,
            debit: cleanAmt,
            credit: 0,
            narration: (payload.notes as string) || (payload.category as string),
          },
          {
            accountId: input.paymentAccount.id,
            accountName: payload.paymentAccountName,
            accountCategory: input.paymentAccount.category,
            debit: 0,
            credit: cleanAmt,
            narration: (payload.notes as string) || (payload.category as string),
          },
        ],
        subtotal: cleanAmt,
        discountAmount: 0,
        taxAmount: 0,
        otherCharges: 0,
        paymentMethod: input.paymentAccount.category === 'Bank Accounts' ? 'Bank Transfer' : 'Cash',
        paymentAccountName: payload.paymentAccountName,
        paymentReference: payload.reference,
        grandTotal: cleanAmt,
        paidAmount: cleanAmt,
        remainingAmount: 0,
        status: 'posted',
        workflowStatus: 'issued',
        isDraft: false,
        narration: sanitizeStr((payload.notes as string) || `Expense: ${payload.category}`, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const j1 = generateSafeId('jr');
      batch.set(doc(db, 'businesses', businessId, 'journalEntries', j1), {
        id: j1,
        userId: actorUid,
        businessId,
        voucherId,
        voucherNumber: vNo,
        voucherType: 'payment',
        date: payload.date,
        accountId: input.expenseAccount.id,
        accountName: payload.expenseAccountName,
        accountCategory: input.expenseAccount.category,
        debit: cleanAmt,
        credit: 0,
        narration: sanitizeStr((payload.notes as string) || (payload.category as string), 300),
        createdAt: serverTimestamp(),
      });

      const j2 = generateSafeId('jr');
      batch.set(doc(db, 'businesses', businessId, 'journalEntries', j2), {
        id: j2,
        userId: actorUid,
        businessId,
        voucherId,
        voucherNumber: vNo,
        voucherType: 'payment',
        date: payload.date,
        accountId: input.paymentAccount.id,
        accountName: payload.paymentAccountName,
        accountCategory: input.paymentAccount.category,
        debit: 0,
        credit: cleanAmt,
        narration: sanitizeStr((payload.notes as string) || (payload.category as string), 300),
        createdAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'businesses', businessId, 'expenses', id), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
      id: logId,
      userId: actorUid,
      businessId,
      action: shouldPostLedger ? 'RECORD_EXPENSE' : 'SUBMIT_EXPENSE_APPROVAL',
      entityType: 'Expense',
      entityId: id,
      summary: sanitizeStr(
        `${shouldPostLedger ? 'Recorded' : 'Submitted (' + resolvedStatus + ')'} expense ${payload.category}: ${cleanAmt}`,
        300
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return payload as unknown as ExpenseRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${businessId}/expenses/${id}`);
  }
}

export async function updateExpenseStatus(
  businessId: string,
  expense: ExpenseRecord,
  nextStatus: 'pending' | 'approved' | 'rejected' | 'paid',
  accounts: Account[]
): Promise<void> {
  const actorUid = getActorUid(businessId);
  if (nextStatus === 'paid' && !expense.voucherId) await assertOpenPeriod(businessId, expense.date || todayISO());
  try {
    const batch = writeBatch(db);
    const expRef = doc(db, 'businesses', businessId, 'expenses', expense.id);

    if (nextStatus === 'paid' && !expense.voucherId) {
      const expAcc = accounts.find((a) => a.id === expense.expenseAccountId);
      const payAcc = accounts.find((a) => a.id === expense.paymentAccountId);
      if (!expAcc || !payAcc) {
        throw new Error('Expense or Payment account is missing to post double-entry ledger.');
      }
      const voucherId = generateSafeId('vch');
      const vNo = `EXP-${Date.now().toString().slice(-5)}`;
      const cleanAmt = round2(expense.amount);

      batch.set(doc(db, 'businesses', businessId, 'vouchers', voucherId), {
        id: voucherId,
        userId: actorUid,
        businessId,
        voucherType: 'payment',
        voucherNumber: vNo,
        date: expense.date || todayISO(),
        dueDate: '',
        poNumber: '',
        partyAccountId: expAcc.id,
        partyName: sanitizeStr(expAcc.name, 120),
        primaryAccountId: expAcc.id,
        primaryAccountName: sanitizeStr(expAcc.name, 120),
        paymentAccountId: payAcc.id,
        linkedVoucherId: '',
        linkedInvoiceNumber: '',
        items: [],
        journalLines: [
          {
            accountId: expAcc.id,
            accountName: expAcc.name,
            accountCategory: expAcc.category,
            debit: cleanAmt,
            credit: 0,
            narration: expense.notes || expense.category,
          },
          {
            accountId: payAcc.id,
            accountName: payAcc.name,
            accountCategory: payAcc.category,
            debit: 0,
            credit: cleanAmt,
            narration: expense.notes || expense.category,
          },
        ],
        subtotal: cleanAmt,
        discountAmount: 0,
        taxAmount: 0,
        otherCharges: 0,
        paymentMethod: payAcc.category === 'Bank Accounts' ? 'Bank Transfer' : 'Cash',
        paymentAccountName: sanitizeStr(payAcc.name, 120),
        paymentReference: sanitizeStr(expense.reference, 100),
        grandTotal: cleanAmt,
        paidAmount: cleanAmt,
        remainingAmount: 0,
        status: 'posted',
        workflowStatus: 'issued',
        isDraft: false,
        narration: sanitizeStr(expense.notes || `Expense: ${expense.category}`, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const j1 = generateSafeId('jr');
      batch.set(doc(db, 'businesses', businessId, 'journalEntries', j1), {
        id: j1,
        userId: actorUid,
        businessId,
        voucherId,
        voucherNumber: vNo,
        voucherType: 'payment',
        date: expense.date || todayISO(),
        accountId: expAcc.id,
        accountName: sanitizeStr(expAcc.name, 120),
        accountCategory: expAcc.category,
        debit: cleanAmt,
        credit: 0,
        narration: sanitizeStr(expense.notes || expense.category, 300),
        createdAt: serverTimestamp(),
      });

      const j2 = generateSafeId('jr');
      batch.set(doc(db, 'businesses', businessId, 'journalEntries', j2), {
        id: j2,
        userId: actorUid,
        businessId,
        voucherId,
        voucherNumber: vNo,
        voucherType: 'payment',
        date: expense.date || todayISO(),
        accountId: payAcc.id,
        accountName: sanitizeStr(payAcc.name, 120),
        accountCategory: payAcc.category,
        debit: 0,
        credit: cleanAmt,
        narration: sanitizeStr(expense.notes || expense.category, 300),
        createdAt: serverTimestamp(),
      });

      batch.update(expRef, {
        status: 'paid',
        voucherId,
        voucherNumber: vNo,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(expRef, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    }

    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
      id: logId,
      userId: actorUid,
      businessId,
      action: `EXPENSE_STATUS_${nextStatus.toUpperCase()}`,
      entityType: 'Expense',
      entityId: expense.id,
      summary: sanitizeStr(`Expense ${expense.category} (${expense.amount}) marked ${nextStatus}`, 300),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${businessId}/expenses/${expense.id}`);
  }
}

/** Reverses the expense in the ledger (if it was posted) before removing it from the list. */
export async function deleteExpenseRecord(businessId: string, expense: ExpenseRecord): Promise<void> {
  await assertOpenPeriod(businessId, expense.date);
  if (expense.voucherId) {
    const snap = await getDoc(doc(db, 'businesses', businessId, 'vouchers', expense.voucherId));
    const voucher = snap.exists() ? (snap.data() as Voucher) : null;
    if (voucher && voucher.status !== 'cancelled') {
      await cancelVoucherWithReversal(businessId, voucher, 'Expense deleted');
    }
  }
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'expenses', expense.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${businessId}/expenses/${expense.id}`);
  }
}

export async function reconcileJournalEntries(
  businessId: string,
  updates: Array<{ id: string; reconciled: boolean; reconciledDate?: string }>
): Promise<void> {
  if (updates.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const u of updates) {
      batch.update(doc(db, 'businesses', businessId, 'journalEntries', u.id), {
        reconciled: Boolean(u.reconciled),
        reconciledDate: u.reconciled ? sanitizeStr(u.reconciledDate || todayISO(), 10) : '',
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${businessId}/journalEntries`);
  }
}

export async function updateChequeStatus(
  businessId: string,
  chequeStatus: 'pending' | 'cleared' | 'bounced',
  entryIds: string[],
  voucherId?: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const eid of entryIds) {
      batch.update(doc(db, 'businesses', businessId, 'journalEntries', eid), {
        chequeStatus,
      });
    }
    if (voucherId) {
      batch.update(doc(db, 'businesses', businessId, 'vouchers', voucherId), {
        chequeStatus,
        updatedAt: serverTimestamp(),
      });
    }
    const logId = generateSafeId('log');
    batch.set(doc(db, 'businesses', businessId, 'auditLogs', logId), {
      id: logId,
      userId: getActorUid(businessId),
      businessId,
      action: `CHEQUE_${chequeStatus.toUpperCase()}`,
      entityType: 'Voucher',
      entityId: voucherId || entryIds[0] || 'cheque',
      summary: sanitizeStr(`Cheque marked as ${chequeStatus} (${entryIds.length} ledger entries)`, 300),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${businessId}/journalEntries`);
  }
}

export async function closeFinancialYear(
  businessId: string,
  params: {
    closingDate: string;
    equityAccount: Account;
    accounts: Account[];
    journalEntries: JournalEntry[];
    business: BusinessProfile;
  }
): Promise<{ netProfit: number; closingVoucherNumber: string }> {
  const { closingDate, equityAccount, accounts, journalEntries, business } = params;
  if (!closingDate || closingDate > todayISO()) {
    throw new Error('The closing date cannot be in the future.');
  }
  if (business.closedThroughDate && closingDate <= business.closedThroughDate) {
    throw new Error(`The books are already closed through ${business.closedThroughDate}.`);
  }
  const pnlLines: JournalLineInput[] = [];
  let totalCreditsToClose = 0;
  let totalDebitsToClose = 0;

  for (const acc of accounts) {
    if (acc.category !== 'Income Accounts' && acc.category !== 'Expense Accounts') continue;
    const entries = journalEntries.filter((e) => e.accountId === acc.id && e.date <= closingDate);
    let signed = acc.openingType === 'Dr' ? acc.openingBalance : -acc.openingBalance;
    for (const e of entries) {
      signed = round2(signed + (Number(e.debit) || 0) - (Number(e.credit) || 0));
    }
    if (Math.abs(signed) < 0.01) continue;
    if (signed < 0) {
      const amt = round2(Math.abs(signed));
      totalCreditsToClose = round2(totalCreditsToClose + amt);
      pnlLines.push({
        accountId: acc.id,
        accountName: acc.name,
        accountCategory: acc.category,
        debit: amt,
        credit: 0,
        narration: `Year-End Close ${closingDate}`,
      });
    } else {
      const amt = round2(signed);
      totalDebitsToClose = round2(totalDebitsToClose + amt);
      pnlLines.push({
        accountId: acc.id,
        accountName: acc.name,
        accountCategory: acc.category,
        debit: 0,
        credit: amt,
        narration: `Year-End Close ${closingDate}`,
      });
    }
  }

  const netProfit = round2(totalCreditsToClose - totalDebitsToClose);
  const closingVoucherNumber = `YEC-${closingDate.replace(/-/g, '')}`;

  if (pnlLines.length > 0 && Math.abs(netProfit) >= 0.01) {
    pnlLines.push({
      accountId: equityAccount.id,
      accountName: equityAccount.name,
      accountCategory: equityAccount.category,
      debit: netProfit < 0 ? round2(Math.abs(netProfit)) : 0,
      credit: netProfit > 0 ? round2(netProfit) : 0,
      narration: `Net ${netProfit >= 0 ? 'Profit' : 'Loss'} transferred on ${closingDate}`,
    });

    await postVoucher(businessId, {
      voucherType: 'journal',
      voucherNumber: closingVoucherNumber,
      date: closingDate,
      manualLines: pnlLines,
      subtotal: 0,
      discountAmount: 0,
      taxAmount: 0,
      otherCharges: 0,
      grandTotal: round2(Math.max(totalCreditsToClose, totalDebitsToClose)),
      paidAmount: 0,
      narration: `Financial Year Closing through ${closingDate}`,
      accounts,
      products: [],
      business,
      allowClosedPeriod: true,
    });
  }

  await updateBusinessProfile(businessId, { closedThroughDate: closingDate });
  return { netProfit, closingVoucherNumber };
}

export async function installTaxRatePresetBatch(
  businessId: string,
  presets: Array<{ name: string; rate: number; taxType: TaxRate['taxType'] }>,
  existingRates: TaxRate[]
): Promise<number> {
  const actorUid = getActorUid(businessId);
  const existingNames = new Set(existingRates.map((r) => r.name.trim().toLowerCase()));
  const toCreate = presets.filter((p) => !existingNames.has(p.name.trim().toLowerCase()));
  if (toCreate.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    for (const p of toCreate) {
      const id = generateSafeId('tax');
      batch.set(doc(db, 'businesses', businessId, 'taxRates', id), {
        id,
        userId: actorUid,
        businessId,
        name: sanitizeStr(p.name, 80),
        rate: round2(Math.min(100, Math.max(0, Number(p.rate) || 0))),
        taxType: p.taxType,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return toCreate.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${businessId}/taxRates`);
  }
}

export async function saveTaxProfile(
  businessId: string,
  input: {
    id?: string;
    profileName: string;
    country: string;
    taxSystem: string;
    registrationNumber?: string;
    secondaryTaxNumber?: string;
    isDefault: boolean;
    isActive: boolean;
  }
): Promise<TaxProfileRecord> {
  const id = input.id || generateSafeId('txp');
  const actorUid = getActorUid(businessId);
  const ref = doc(db, 'businesses', businessId, 'taxProfiles', id);
  const payload = {
    id,
    userId: actorUid,
    businessId,
    profileName: sanitizeStr(input.profileName, 100),
    country: sanitizeStr(input.country, 80),
    taxSystem: sanitizeStr(input.taxSystem, 60),
    registrationNumber: sanitizeStr(input.registrationNumber, 60),
    secondaryTaxNumber: sanitizeStr(input.secondaryTaxNumber, 60),
    isDefault: Boolean(input.isDefault),
    isActive: Boolean(input.isActive),
  };

  try {
    if (input.id) {
      const { userId: _keepOrigCreator, ...updates } = payload;
      await updateDoc(ref, { ...updates, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
    return payload as TaxProfileRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${businessId}/taxProfiles/${id}`);
  }
}

export async function deleteTaxProfile(businessId: string, taxProfileId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'taxProfiles', taxProfileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `businesses/${businessId}/taxProfiles/${taxProfileId}`);
  }
}

/**
 * Generates due occurrences of recurring expenses as PENDING expenses (no money moves until a
 * user approves/pays them through the normal expense workflow, which then posts the ledger).
 * Idempotent: each occurrence has a deterministic id `expr_<templateId>_<yyyymmdd>` and is
 * skipped if it already exists, so reloads and multiple tabs never duplicate it.
 */
export async function generateDueRecurringExpenses(
  businessId: string,
  params: { expenses: ExpenseRecord[]; accounts: Account[]; todayIso?: string }
): Promise<{ created: number; skipped: string[] }> {
  const { expenses, accounts } = params;
  const today = params.todayIso || todayISO();
  const result = { created: 0, skipped: [] as string[] };
  const templates = expenses.filter(
    (e) =>
      e.isRecurring &&
      e.frequency &&
      e.status !== 'rejected' &&
      !(e.reference || '').startsWith('REC:')
  );
  for (const tpl of templates) {
    const occurrenceDates = expenses
      .filter((e) => e.reference === `REC:${tpl.id}`)
      .map((e) => e.date);
    const due = dueRecurringDates({
      anchorIso: tpl.date,
      frequency: tpl.frequency as string,
      todayIso: today,
      existingDates: occurrenceDates,
    });
    if (due.length === 0) continue;
    const expenseAccount = accounts.find((a) => a.id === tpl.expenseAccountId && isActiveAccount(a));
    const paymentAccount = accounts.find((a) => a.id === tpl.paymentAccountId && isActiveAccount(a));
    if (!expenseAccount || !paymentAccount) {
      result.skipped.push(`${tpl.category || tpl.expenseAccountName}: expense or payment account missing/inactive`);
      continue;
    }
    for (const date of due) {
      const id = `expr_${tpl.id}_${date.replace(/-/g, '')}`.slice(0, 128);
      const exists = await getDoc(doc(db, 'businesses', businessId, 'expenses', id));
      if (exists.exists()) continue;
      await recordExpense(businessId, {
        id,
        expenseAccount,
        paymentAccount,
        category: tpl.category,
        date,
        amount: tpl.amount,
        vendorName: tpl.vendorName,
        department: tpl.department,
        employeeName: tpl.employeeName,
        status: 'pending',
        isRecurring: false,
        reference: `REC:${tpl.id}`,
        notes: sanitizeStr(`Recurring ${tpl.frequency} expense (from ${tpl.date})`, 300),
      });
      result.created += 1;
    }
  }
  return result;
}

/**
 * Posting with a fixed key returns what was posted before. If that entry was cancelled since, the next key is
 * used, so doing it again really posts it.
 */
async function postUnlessCancelled(key: string, post: (idempotencyKey: string) => Promise<Voucher>): Promise<Voucher> {
  let voucher = await post(key);
  for (let n = 2; voucher.status === 'cancelled' && n <= 20; n++) voucher = await post(`${key}_${n}`);
  return voucher;
}

/**
 * Day-end cash closing for one cash/bank account. Compares the counted amount with the ledger's
 * expected closing balance and posts the difference (over → Other Income, short → Other Expenses)
 * as a journal through postVoucher, so period locks, account checks and atomicity all apply.
 * One closing per account per day (deterministic number + idempotency key).
 */
export async function postCashClosing(
  uid: string,
  params: {
    cashAccount: Account;
    date: string;
    counted: number;
    accounts: Account[];
    journalEntries: JournalEntry[];
    business: BusinessProfile;
    notes?: string;
  }
): Promise<{ summary: ReturnType<typeof computeCashClosing>; difference: number; voucher: Voucher | null }> {
  const { cashAccount, date, accounts, journalEntries, business, notes } = params;
  if (!isCashOrBankAccount(cashAccount)) throw new Error('Choose a cash or bank account to close.');
  const counted = round2(Number(params.counted));
  if (!Number.isFinite(counted) || counted < 0) throw new Error('Enter the counted amount (0 or more).');
  const summary = computeCashClosing({ account: cashAccount, journalEntries, date });
  const difference = round2(counted - summary.expectedClosing);
  const lines = buildCashClosingLines({ cashAccount, expected: summary.expectedClosing, counted, accounts });
  if (lines.length === 0) return { summary, difference: 0, voucher: null };

  const stamp = date.replace(/-/g, '');
  const post = (idempotencyKey: string) => postVoucher(uid, {
    voucherType: 'journal',
    voucherNumber: `CLS-${stamp}-${cashAccount.id.slice(-6).toUpperCase()}`,
    date,
    manualLines: lines,
    subtotal: 0,
    discountAmount: 0,
    taxAmount: 0,
    otherCharges: 0,
    grandTotal: Math.abs(difference),
    paidAmount: 0,
    narration: sanitizeStr(
      `Cash closing ${cashAccount.name} ${date}: expected ${summary.expectedClosing}, counted ${counted}${notes ? ` — ${notes}` : ''}`,
      400
    ),
    accounts,
    products: [],
    business,
    idempotencyKey,
  });
  const voucher = await postUnlessCancelled(`cls_${cashAccount.id}_${stamp}`, post);
  return { summary, difference, voucher };
}

/**
 * Consumes raw materials and adds the finished goods at their cost, in one transaction.
 * Stored as a journal voucher marked `convertedFromType: 'manufacturing'`.
 */
export async function postManufacturingJournal(
  uid: string,
  input: {
    /** Same id on a retry, so a double click cannot manufacture twice. */
    voucherId: string;
    voucherNumber: string;
    date: string;
    consumed: ConsumedLine[];
    produced: ProducedLine[];
    expenses: { accountId: string; amount: number }[];
    narration?: string;
    accounts: Account[];
    /** The journal being edited: cancelled and reversed in the same transaction that posts this one. */
    replaces?: Voucher | null;
  }
): Promise<void> {
  const voucherNumber = sanitizeStr(input.voucherNumber, 50);
  if (!voucherNumber) throw new Error('Manufacturing journal number is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('Select the voucher date.');
  const { accounts, date, expenses } = input;
  const result = computeManufacturing(input.consumed, input.produced, expenses);
  assertLineLimit([...result.consumed, ...result.produced]);
  if (expenses.length > 20) throw new Error('At most 20 expense lines.');

  const journals = await queryBusinessSubDocs(uid, 'vouchers');
  if (
    journals.some((d) => {
      const v = d.data() as Voucher;
      return (
        d.id !== input.voucherId &&
        d.id !== input.replaces?.id &&
        v.voucherType === 'journal' &&
        v.status !== 'cancelled' &&
        (v.voucherNumber || '').toLowerCase() === voucherNumber.toLowerCase()
      );
    })
  ) {
    throw new Error(`Number "${voucherNumber}" is already used. Choose another.`);
  }

  const actorUid = getActorUid(uid);
  const voucherId = input.voucherId;
  const voucherRef = doc(db, 'businesses', uid, 'vouchers', voucherId);
  const ids = Array.from(new Set([...result.consumed, ...result.produced].map((l) => l.productId)));

  try {
    await runTransaction(db, async (tx) => {
      const [existing, bizSnap, productSnaps] = await Promise.all([
        tx.get(voucherRef),
        tx.get(doc(db, 'businesses', uid)),
        Promise.all(ids.map((id) => tx.get(doc(db, 'businesses', uid, 'products', id)))),
      ]);
      if (existing.exists()) return;
      const closed = String(bizSnap.data()?.closedThroughDate || '');
      if (closed && date <= closed) throw closedPeriodError(closed, date);

      const products = new Map<string, Product>();
      for (const snap of productSnaps) {
        if (!snap.exists()) throw new Error('One of the items no longer exists. Refresh and try again.');
        products.set(snap.id, snap.data() as Product);
      }

      // Editing: the new journal is worked out as if the old one were already reversed, and both are written
      // together, so a dropped connection leaves the old entry exactly as it was.
      const reversal = input.replaces ? await readReversal(tx, uid, input.replaces.id, { reason: EDIT_REASON }) : null;
      if (input.replaces && !reversal) {
        throw new Error('This entry was already edited or cancelled. Close this screen and open it again.');
      }
      reversal?.products.forEach(({ currentStock, purchaseRate }, id) => {
        const live = products.get(id);
        if (live) products.set(id, { ...live, currentStock, ...(purchaseRate !== undefined ? { purchaseRate } : {}) });
      });

      // Materials leave stock at the cost the books carry them at, and the finished goods are worth exactly
      // that plus the expenses. A rate typed in the form can never create profit or loss.
      const result = computeManufacturing(
        input.consumed.map((c) => ({ ...c, rate: Number(products.get(c.productId)!.purchaseRate) || 0 })),
        input.produced,
        expenses
      );

      // Inventory changes by what goes in minus what the used materials were carried at. Whatever the
      // expenses do not explain (a rate typed differently from cost) is an inventory gain or loss.
      const bookCost = round2(
        result.consumed.reduce((s, c) => s + round2(c.quantity * (Number(products.get(c.productId)!.purchaseRate) || 0)), 0)
      );
      const difference = round2(result.componentsCost - bookCost);
      const adjustment = round2(difference + result.difference);
      const inventoryChange = round2(result.expenseTotal + adjustment);

      const lines: JournalLineInput[] = [];
      const addLine = (account: Account, amount: number, narration: string) => {
        if (Math.abs(amount) < 0.005) return;
        lines.push({
          accountId: account.id,
          accountName: account.name,
          accountCategory: account.category,
          debit: amount > 0 ? round2(amount) : 0,
          credit: amount < 0 ? round2(-amount) : 0,
          narration,
        });
      };
      const sysAccount = (code: 'INVENTORY_MAIN' | 'INVENTORY_ADJ') => {
        const account = findSystemAccount(accounts, code);
        if (!account) throw new Error('The stock accounts are missing. Open Accounts and repair the chart of accounts.');
        return account;
      };
      if (Math.abs(inventoryChange) >= 0.005) addLine(sysAccount('INVENTORY_MAIN'), inventoryChange, 'Manufactured stock at cost');
      if (Math.abs(adjustment) >= 0.005) addLine(sysAccount('INVENTORY_ADJ'), -adjustment, 'Manufacturing rate difference');
      for (const expense of expenses) {
        const account = accounts.find((a) => a.id === expense.accountId);
        if (!account) throw new Error('Select the account for every manufacturing expense.');
        if (!isActiveAccount(account)) throw new Error(`Account "${account.name}" is inactive.`);
        addLine(account, -round2(expense.amount), 'Manufacturing expense');
      }
      const journalLines = lines.length > 0 ? assertBalancedLines(lines) : [];

      const itemOf = (role: 'consumed' | 'produced', productId: string, quantity: number, rate: number, value: number, location?: string) => {
        const product = products.get(productId)!;
        return {
          role,
          productId,
          name: sanitizeStr(product.name, 120),
          itemType: 'product' as const,
          unit: sanitizeStr(product.unit || 'Pcs', 20),
          quantity,
          rate,
          location: sanitizeStr(location || product.location || 'Main Warehouse', 80),
          discountPercent: 0,
          discountAmount: 0,
          taxRateId: '',
          taxName: '',
          taxRate: 0,
          taxAmount: 0,
          lineTotal: value,
        };
      };
      const items = [
        ...result.consumed.map((c) => itemOf('consumed', c.productId, c.quantity, Number(c.rate) || 0, c.value, c.location)),
        ...result.produced.map((p) => itemOf('produced', p.productId, p.quantity, p.unitCost, p.value, p.location)),
      ];

      // PHASE 2: WRITES
      tx.set(voucherRef, {
        id: voucherId,
        userId: actorUid,
        businessId: uid,
        voucherType: 'journal',
        convertedFromType: 'manufacturing',
        voucherNumber,
        date,
        partyName: 'Manufacturing Journal',
        items,
        journalLines,
        subtotal: result.componentsCost,
        otherCharges: result.expenseTotal,
        otherChargeLabel: 'Manufacturing Expenses',
        grandTotal: result.totalCost,
        paidAmount: 0,
        remainingAmount: 0,
        status: 'posted',
        workflowStatus: 'issued',
        isDraft: false,
        narration: sanitizeStr(input.narration, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const jl of journalLines) {
        const id = generateSafeId('jr');
        tx.set(doc(db, 'businesses', uid, 'journalEntries', id), {
          id,
          userId: actorUid,
          businessId: uid,
          voucherId,
          voucherNumber,
          voucherType: 'journal',
          date,
          accountId: jl.accountId,
          accountName: sanitizeStr(jl.accountName, 120),
          accountCategory: jl.accountCategory,
          debit: jl.debit,
          credit: jl.credit,
          narration: sanitizeStr(`${jl.narration} (${voucherNumber})`, 300),
          createdAt: serverTimestamp(),
        });
      }

      for (const item of items) {
        const id = generateSafeId('stk');
        tx.set(doc(db, 'businesses', uid, 'stockMovements', id), {
          id,
          userId: actorUid,
          businessId: uid,
          productId: item.productId,
          productName: item.name,
          movementType: item.role === 'consumed' ? 'out' : 'in',
          quantity: item.quantity,
          rate: item.rate,
          voucherId,
          voucherNumber,
          fromLocation: '',
          toLocation: item.location,
          date,
          notes: item.role === 'consumed' ? `Used in ${voucherNumber}` : `Manufactured ${voucherNumber}`,
          createdAt: serverTimestamp(),
        });
      }

      for (const id of ids) {
        const live = products.get(id)!;
        let stock = Number(live.currentStock) || 0;
        let rate = Number(live.purchaseRate) || 0;
        let revalued = false;
        for (const item of items.filter((i) => i.productId === id)) {
          if (item.role === 'produced') {
            rate = averageCost(stock, rate, item.quantity, item.rate);
            revalued = true;
            stock = round2(stock + item.quantity);
          } else {
            stock = round2(stock - item.quantity);
          }
        }
        const reversedCost = reversal?.products.get(id)?.purchaseRate;
        tx.update(doc(db, 'businesses', uid, 'products', id), {
          currentStock: stock,
          ...(revalued ? { purchaseRate: rate } : reversedCost !== undefined ? { purchaseRate: reversedCost } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      // Items only the old journal had; each document is written once.
      reversal?.write(new Set(ids));

      const logId = generateSafeId('log');
      tx.set(doc(db, 'businesses', uid, 'auditLogs', logId), {
        id: logId,
        userId: actorUid,
        businessId: uid,
        action: 'POST_MANUFACTURING',
        entityType: 'Voucher',
        entityId: voucherId,
        summary: sanitizeStr(`Manufacturing journal #${voucherNumber} = ${result.totalCost}`, 300),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !(error as { code?: string }).code) throw error;
    handleFirestoreError(error, OperationType.WRITE, `businesses/${uid}/vouchers/${voucherId}`);
  }
}
