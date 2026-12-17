import { tabFromPath } from '../lib/routing';
import { startBrandingSync } from '../lib/brandingSync';
import { createSnapshotRows } from '../lib/snapshotRows';
import { DEFAULT_BUDGET_SETTINGS, type BudgetSettings } from '../lib/budgets';
import type { InstallmentPlan } from '../lib/installments';
import type { Employee, SalaryPayment, SalarySlip } from '../lib/payroll';
import type { PieceRecord } from '../lib/pieceWork';
import {
  DEFAULT_MESSAGE_SETTINGS,
  documentTemplateKey,
  voucherTemplateKey,
  type MessageSettings,
} from '../lib/messageTemplates';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getRedirectResult, onAuthStateChanged, signOut, User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { applyPendingLink, savePendingLink } from '../lib/pendingLink';
import { AUTH_FEATURES, USE_REDIRECT_SIGN_IN } from '../lib/authConfig';
import {
  authErrorMessage,
  completePendingLink,
  needsEmailVerification,
  OAuthMethod,
  PendingLink,
  pendingLinkFromError,
  startOAuthSignIn,
  isProviderConfigured,
} from '../lib/authCore';
import { useReleaseSignIn } from '../lib/useReleaseSignIn';
import {
  Account,
  AccountWithBalance,
  AuditLog,
  BusinessInvitation,
  BusinessMember,
  BusinessProfile,
  CommercialDocType,
  CommercialDocument,
  CustomerRecord,
  ExpenseRecord,
  InvoiceTemplateConfig,
  JournalEntry,
  MainTab,
  NumberingDocKey,
  PaymentRecord,
  PermissionKey,
  Product,
  ProductCategory,
  RecurringInvoiceRule,
  StockMovement,
  SupplierRecord,
  TaxProfileRecord,
  TaxRate,
  UserBusinessMembership,
  UserProfile,
  Voucher,
  VoucherType,
  WarehouseRecord,
  todayISO,
} from '../types/accounting';
import { computeAccountBalances, formatDateDisplay } from '../lib/accountingEngine';
import { setDisplayFormat } from '../lib/displayFormat';
import {
  ChartOfAccountsReport,
  ensureChartOfAccounts,
  formatDocSequenceNumber,
  generateDueRecurringExpenses,
  generateInvoiceFromRecurringRule,
  initializeBusinessIfNeeded,
  syncUserProfile,
} from '../services/firestoreService';
import { SYSTEM_ACCOUNT_CODES, findSystemAccount } from '../lib/chartOfAccounts';
import { hasMemberPermission } from '../lib/rbac';
import { TRANSLATIONS } from '../lib/i18n';
import { getFriendlyErrorMessage } from '../lib/errorUtils';

export interface DateFilter {
  preset: 'all' | 'today' | 'week' | 'month' | 'fy' | 'custom';
  from: string;
  to: string;
}

/** A saved entry the user may now send to the party. */
export type PendingMessage = { voucher: Voucher } | { document: CommercialDocument };

export type AccountAction = 'edit' | 'delete' | 'restore';

export interface VoucherModalPrefill {
  partyId?: string;
  /** Item to put on a new sale or purchase. */
  productId?: string;
  /** Cash or bank account the money moves through. */
  paymentAccountId?: string;
  linkedVoucher?: Voucher;
  editDraft?: Voucher;
  duplicateFrom?: Voucher;
  /** With duplicateFrom: keep the old entry's date (used when correcting a posted entry). */
  keepDate?: boolean;
  /** The posted entry being edited: it is cancelled and reversed when the corrected one is saved. */
  replaces?: Voucher;
  convertedFromDoc?: CommercialDocument;
  mode?: 'expense' | 'supplier_payment' | 'customer_receipt';
  /** Amount and note to start a receipt or payment with. */
  amount?: number;
  narration?: string;
  /** Called once with the saved voucher (not for drafts). */
  onSaved?: (voucher: Voucher) => void;
}

interface BookContextValue {
  user: User | null;
  authLoading: boolean;
  dataLoading: boolean;
  errorMsg: string | null;
  clearError: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithFacebook: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  signingIn: boolean;
  /** Signed in with an email that is not verified yet — no business data is opened. */
  emailPending: boolean;
  refreshVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  userProfile: UserProfile | null;
  memberships: UserBusinessMembership[];
  activeBusinessId: string;
  switchBusiness: (businessId: string) => Promise<void>;
  members: BusinessMember[];
  currentMember: BusinessMember | null;
  can: (perm: PermissionKey) => boolean;
  pendingInvites: BusinessInvitation[];
  sentInvites: BusinessInvitation[];
  business: BusinessProfile | null;
  /** The one method that values the stock for the whole business (Balance Sheet and every stock report). */
  inventoryValuationMethod: 'weighted_avg' | 'fifo';
  accounts: Account[];
  accountsWithBalances: AccountWithBalance[];
  customers: CustomerRecord[];
  suppliers: SupplierRecord[];
  warehouses: WarehouseRecord[];
  expenses: ExpenseRecord[];
  taxProfiles: TaxProfileRecord[];
  taxRates: TaxRate[];
  categories: ProductCategory[];
  products: Product[];
  /** The entries in the books: cancelled ones are left out, together with their lines below. */
  vouchers: Voucher[];
  /** Cancelled ones too, only for following an edited entry to its corrected copy. */
  allVouchers: Voucher[];
  /** Ledger lines including cancelled entries, for the cheque register (a bounced cheque stays listed there). */
  allJournalEntries: JournalEntry[];
  proformaInvoices: CommercialDocument[];
  quotations: CommercialDocument[];
  estimates: CommercialDocument[];
  deliveryChallans: CommercialDocument[];
  salesOrders: CommercialDocument[];
  purchaseOrders: CommercialDocument[];
  allCommercialDocs: CommercialDocument[];
  recurringRules: RecurringInvoiceRule[];
  installmentPlans: InstallmentPlan[];
  /** Staff and salary slips; empty for people who may not manage expenses. */
  employees: Employee[];
  salarySlips: SalarySlip[];
  salaryPayments: SalaryPayment[];
  pieceRecords: PieceRecord[];
  invoiceTemplates: InvoiceTemplateConfig[];
  payments: PaymentRecord[];
  journalEntries: JournalEntry[];
  stockMovements: StockMovement[];
  auditLogs: AuditLog[];
  /** False until the audit history has been read, so the screen does not say there is none too early. */
  auditLogsLoaded: boolean;
  /** The audit history screen is open: read it now. */
  loadAuditLogs: () => void;
  activeTab: MainTab;
  setActiveTab: (tab: MainTab) => void;
  messageSettings: MessageSettings;
  /** Monthly spending limits per expense account. */
  budgetSettings: BudgetSettings;
  pendingMessage: PendingMessage | null;
  /** After a save: asks to send the message, if the business has that switched on. */
  offerMessage: (saved: PendingMessage) => void;
  closeMessage: () => void;
  accountsById: Map<string, Account>;
  /** Only names that belong to exactly one account. */
  accountIdByName: Map<string, string>;
  /** The account screen shown over the current tab ('' = none). */
  activeAccountId: string;
  openAccount: (accountId: string | null) => void;
  /** Edit, delete or restore an account: done by the Accounts tab, which owns the form and messages. */
  requestAccountAction: (accountId: string, action: AccountAction) => void;
  accountRequest: { id: string; action: AccountAction } | null;
  clearAccountRequest: () => void;
  dateFilter: DateFilter;
  setDateFilter: (f: DateFilter) => void;
  t: (typeof TRANSLATIONS)['en'];
  nextVoucherNumber: (type: NumberingDocKey) => string;
  activeVoucherModal: VoucherType | null;
  openVoucherModal: (type: VoucherType | null, prefill?: VoucherModalPrefill) => void;
  voucherPrefill: VoucherModalPrefill | null;
  activeCommercialModal: CommercialDocType | null;
  activeCommercialEdit: CommercialDocument | null;
  openCommercialModal: (docType: CommercialDocType | null, editDoc?: CommercialDocument | null) => void;
  /** System ledger codes missing from the active business's chart of accounts (live). */
  missingSystemAccounts: string[];
  chartRepairing: boolean;
  chartReport: ChartOfAccountsReport | null;
  repairChartOfAccounts: () => Promise<ChartOfAccountsReport | null>;
}

const BookContext = createContext<BookContextValue | null>(null);

function activeBizStorageKey(uid: string): string {
  return `hisabpro_active_biz_${uid}`;
}

export const BookProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [readyForListeners, setReadyForListeners] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const signInInFlightRef = useRef(false);
  const signInAttemptRef = useRef(0);
  const [emailPending, setEmailPending] = useState(false);
  const [verificationTick, setVerificationTick] = useState(0);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [memberships, setMemberships] = useState<UserBusinessMembership[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string>('');
  const [members, setMembers] = useState<BusinessMember[]>([]);
  const [pendingInvites, setPendingInvites] = useState<BusinessInvitation[]>([]);
  const [sentInvites, setSentInvites] = useState<BusinessInvitation[]>([]);

  const [business, setBusiness] = useState<BusinessProfile | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [taxProfiles, setTaxProfiles] = useState<TaxProfileRecord[]>([]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [proformaInvoices, setProformaInvoices] = useState<CommercialDocument[]>([]);
  const [quotations, setQuotations] = useState<CommercialDocument[]>([]);
  const [estimates, setEstimates] = useState<CommercialDocument[]>([]);
  const [deliveryChallans, setDeliveryChallans] = useState<CommercialDocument[]>([]);
  const [salesOrders, setSalesOrders] = useState<CommercialDocument[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<CommercialDocument[]>([]);
  const [recurringRules, setRecurringRules] = useState<RecurringInvoiceRule[]>([]);
  const [installmentPlans, setInstallmentPlans] = useState<InstallmentPlan[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [salarySlips, setSalarySlips] = useState<SalarySlip[]>([]);
  const [salaryPayments, setSalaryPayments] = useState<SalaryPayment[]>([]);
  const [pieceRecords, setPieceRecords] = useState<PieceRecord[]>([]);
  const [invoiceTemplates, setInvoiceTemplates] = useState<InvoiceTemplateConfig[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditLogsLoaded, setAuditLogsLoaded] = useState(false);
  // Only the audit history screen shows these, and they grow with every action, so they are read after the rest.
  const auditWantedRef = useRef(false);
  const startAuditRef = useRef<(() => void) | null>(null);
  const loadAuditLogs = useCallback(() => {
    auditWantedRef.current = true;
    startAuditRef.current?.();
  }, []);

  const [activeTab, setActiveTab] = useState<MainTab>(() => tabFromPath(window.location.pathname) ?? 'dashboard');
  const [activeAccountId, setActiveAccountId] = useState('');
  const [messageSettings, setMessageSettings] = useState<MessageSettings>(DEFAULT_MESSAGE_SETTINGS);
  const [budgetSettings, setBudgetSettings] = useState<BudgetSettings>(DEFAULT_BUDGET_SETTINGS);
  const [pendingMessage, setPendingMessage] = useState<PendingMessage | null>(null);
  const [accountRequest, setAccountRequest] = useState<{ id: string; action: AccountAction } | null>(null);
  const [dateFilter, setDateFilter] = useState<DateFilter>({
    preset: 'all',
    from: '',
    to: '',
  });

  const [activeVoucherModal, setActiveVoucherModal] = useState<VoucherType | null>(null);
  const [voucherPrefill, setVoucherPrefill] = useState<VoucherModalPrefill | null>(null);
  const [activeCommercialModal, setActiveCommercialModal] = useState<CommercialDocType | null>(null);
  const [activeCommercialEdit, setActiveCommercialEdit] = useState<CommercialDocument | null>(null);

  const recurringCheckedRef = useRef<string>('');
  const chartCheckedRef = useRef<string>('');
  const [chartRepairing, setChartRepairing] = useState(false);
  const [chartReport, setChartReport] = useState<ChartOfAccountsReport | null>(null);
  const [accountsLoaded, setAccountsLoaded] = useState(false);

  const clearBusinessSubCollections = () => {
    setMembers([]);
    setBusiness(null);
    setAccounts([]);
    setAccountsLoaded(false);
    setChartReport(null);
    setCustomers([]);
    setSuppliers([]);
    setWarehouses([]);
    setExpenses([]);
    setTaxProfiles([]);
    setTaxRates([]);
    setCategories([]);
    setProducts([]);
    setVouchers([]);
    setProformaInvoices([]);
    setQuotations([]);
    setEstimates([]);
    setDeliveryChallans([]);
    setSalesOrders([]);
    setPurchaseOrders([]);
    setRecurringRules([]);
    setInstallmentPlans([]);
    setEmployees([]);
    setSalarySlips([]);
    setSalaryPayments([]);
    setPieceRecords([]);
    setInvoiceTemplates([]);
    setPayments([]);
    setJournalEntries([]);
    setStockMovements([]);
    setAuditLogs([]);
    setAuditLogsLoaded(false);
    setActiveAccountId('');
    setAccountRequest(null);
    setMessageSettings(DEFAULT_MESSAGE_SETTINGS);
    setBudgetSettings(DEFAULT_BUDGET_SETTINGS);
    setPendingMessage(null);
  };

  const openVoucherModal = (
    type: VoucherType | null,
    prefill?: VoucherModalPrefill
  ) => {
    setVoucherPrefill(prefill || null);
    setActiveVoucherModal(type);
  };

  const offerMessage = (saved: PendingMessage) => {
    if (!messageSettings.sendAfterSave) return;
    // Only entries with a customer or supplier, of a kind that has a template, and no draft vouchers.
    // (Estimates and orders start as "draft" by default and are still sent to the customer.)
    const entry = 'voucher' in saved ? saved.voucher : saved.document;
    const key =
      'voucher' in saved ? voucherTemplateKey(saved.voucher.voucherType) : documentTemplateKey(saved.document.docType);
    if (!key || !entry.partyAccountId || ('voucher' in saved && entry.status === 'draft')) return;
    setPendingMessage(saved);
  };
  const closeMessage = () => setPendingMessage(null);

  // A cancelled entry is shown nowhere. Its record, its ledger lines and the reversing ones stay saved;
  // they add up to nothing, so leaving both out changes no balance.
  const live = useMemo(() => {
    const gone = new Set(vouchers.filter((v) => v.status === 'cancelled').map((v) => v.id));
    const kept = <T extends { voucherId?: string }>(rows: T[]): T[] =>
      gone.size ? rows.filter((r) => !r.voucherId || !gone.has(r.voucherId)) : rows;
    return {
      vouchers: gone.size ? vouchers.filter((v) => !gone.has(v.id)) : vouchers,
      journalEntries: kept(journalEntries),
      stockMovements: kept(stockMovements),
      payments: kept(payments),
      expenses: kept(expenses),
    };
  }, [vouchers, journalEntries, stockMovements, payments, expenses]);

  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const accountIdByName = useMemo(() => {
    const seen = new Map<string, string>();
    for (const a of accounts) seen.set(a.name, seen.has(a.name) ? '' : a.id);
    return seen;
  }, [accounts]);
  const openAccount = (accountId: string | null) => setActiveAccountId(accountId || '');
  const requestAccountAction = (accountId: string, action: AccountAction) => {
    setActiveAccountId('');
    setAccountRequest({ id: accountId, action });
    setActiveTab('accounts');
  };
  const clearAccountRequest = () => setAccountRequest(null);

  const openCommercialModal = (
    docType: CommercialDocType | null,
    editDoc?: CommercialDocument | null
  ) => {
    setActiveCommercialEdit(editDoc || null);
    setActiveCommercialModal(docType);
  };

  useEffect(() => {
    // Completes a redirect sign-in and surfaces its errors.
    getRedirectResult(auth).catch((err) => {
      savePendingLink(err);
      setErrorMsg(authErrorMessage(err));
    });
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthLoading(false);
      if (!u) {
        setEmailPending(false);
        setReadyForListeners(false);
        setUserProfile(null);
        setMemberships([]);
        setActiveBusinessId('');
        setPendingInvites([]);
        setSentInvites([]);
        clearBusinessSubCollections();
        return;
      }

      // Once this device has opened the account successfully, show saved data straight away and
      // run the setup checks in the background instead of making every refresh wait for them.
      const setUpKey = `hisabpro_setup_done_${u.uid}`;
      let setUpBefore = false;
      try {
        setUpBefore = localStorage.getItem(setUpKey) === '1';
      } catch {
        // ignore localStorage restrictions
      }
      const runSetup = async () => {
        await initializeBusinessIfNeeded(u);
        try {
          localStorage.setItem(setUpKey, '1');
        } catch {
          // ignore localStorage restrictions
        }
      };

      setDataLoading(!setUpBefore);
      try {
        const pendingVerification = await needsEmailVerification(u);
        setEmailPending(pendingVerification);
        if (pendingVerification) {
          setReadyForListeners(false);
          return;
        }
        void applyPendingLink(u).catch((err) => setErrorMsg(authErrorMessage(err)));
        if (!setUpBefore) await runSetup();
        let initialBiz = u.uid;
        try {
          const saved = localStorage.getItem(activeBizStorageKey(u.uid));
          if (saved && saved.trim()) initialBiz = saved.trim();
        } catch {
          // ignore localStorage restrictions
        }
        setActiveBusinessId(initialBiz);
        setReadyForListeners(true);
        if (setUpBefore) {
          void runSetup().catch((err) => {
            // Offline is fine here: the saved data is already on screen.
            if (navigator.onLine) setErrorMsg(getFriendlyErrorMessage(err, 'Unable to check your business account.'));
          });
        }
      } catch (err) {
        setErrorMsg(getFriendlyErrorMessage(err, 'Unable to load your business account.'));
      } finally {
        setDataLoading(false);
      }
    });
    return () => unsub();
  }, [verificationTick]);

  // User profile, memberships index & invitations listeners
  useEffect(() => {
    if (!user || !readyForListeners) return;
    const uid = user.uid;
    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          if (snap.exists()) {
            const prof = snap.data() as UserProfile;
            setUserProfile(prof);
            if (prof.activeBusinessId) {
              setActiveBusinessId((prev) => prev || prof.activeBusinessId || uid);
            }
          }
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.GET, `users/${uid}`);
          } catch {
            // Non-blocking fallback
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'businessMemberships'), where('userId', '==', uid)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as UserBusinessMembership)
            .filter((m) => m.status === 'active')
            .sort((a, b) => a.businessName.localeCompare(b.businessName));
          setMemberships(list);

          // If current activeBusinessId is not accessible (e.g., removed), fall back cleanly
          if (list.length > 0) {
            setActiveBusinessId((prev) => {
              if (!prev) return list[0].businessId;
              if (prev === uid || list.some((m) => m.businessId === prev)) return prev;
              return list[0].businessId;
            });
          }
        },
        () => {
          // Non-blocking fallback
        }
      )
    );

    if (user.email && user.emailVerified) {
      const cleanEmail = user.email.toLowerCase();
      unsubs.push(
        onSnapshot(
          query(collection(db, 'businessInvites'), where('inviteeEmail', '==', cleanEmail)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as BusinessInvitation)
              .filter((inv) => inv.status === 'pending');
            setPendingInvites(list);
          },
          () => {
            setPendingInvites([]);
          }
        )
      );
    }

    unsubs.push(
      onSnapshot(
        query(collection(db, 'businessInvites'), where('invitedBy', '==', uid)),
        (snap) => {
          setSentInvites(snap.docs.map((d) => d.data() as BusinessInvitation));
        },
        () => {
          setSentInvites([]);
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [user, readyForListeners]);

  // Active business root profile + members listeners
  useEffect(() => {
    if (!user || !readyForListeners || !activeBusinessId) return;
    const bizId = activeBusinessId;
    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'businesses', bizId),
        (snap) => {
          if (snap.exists()) {
            setBusiness(snap.data() as BusinessProfile);
          } else {
            setBusiness(null);
          }
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.GET, `businesses/${bizId}`);
          } catch (e) {
            setErrorMsg(getFriendlyErrorMessage(e, 'Unable to load the selected business profile.'));
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'businesses', bizId, 'members'), where('businessId', '==', bizId)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as BusinessMember)
            .sort((a, b) => a.displayName.localeCompare(b.displayName));
          setMembers(list);
        },
        () => {
          setMembers([]);
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [user, readyForListeners, activeBusinessId]);

  const currentMember = useMemo(() => {
    if (!user) return null;
    return members.find((m) => m.uid === user.uid || m.userId === user.uid) || null;
  }, [members, user]);

  const isLegacyOrDirectOwner = useMemo(() => {
    if (!user || !activeBusinessId) return false;
    if (activeBusinessId === user.uid) return true;
    if (business && (business.ownerId === user.uid || business.userId === user.uid)) return true;
    return false;
  }, [user, activeBusinessId, business]);

  const can = (perm: PermissionKey): boolean => {
    return hasMemberPermission(currentMember, perm, isLegacyOrDirectOwner);
  };

  const canManagePayroll = useMemo(
    () => hasMemberPermission(currentMember, 'manageExpenses', isLegacyOrDirectOwner),
    [currentMember, isLegacyOrDirectOwner]
  );

  const canViewAuditLogs = useMemo(
    () => hasMemberPermission(currentMember, 'viewAuditLogs', isLegacyOrDirectOwner),
    [currentMember, isLegacyOrDirectOwner]
  );

  // Logo, stamp and signature follow the business to every device.
  const canManageBusiness = useMemo(
    () => hasMemberPermission(currentMember, 'manageBusiness', isLegacyOrDirectOwner),
    [currentMember, isLegacyOrDirectOwner]
  );
  useEffect(() => {
    if (!user || !readyForListeners || !activeBusinessId) return;
    return startBrandingSync(activeBusinessId, canManageBusiness);
  }, [user, readyForListeners, activeBusinessId, canManageBusiness]);

  // Active business subcollections listeners
  useEffect(() => {
    if (!user || !readyForListeners || !activeBusinessId) return;
    const bizId = activeBusinessId;
    const unsubs: Array<() => void> = [];

    const bindCollection = <T,>(
      subName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      sortFn?: (a: T, b: T) => number,
      /** Add-on features (instalments, payroll): if the database does not allow reading yet, the list is just empty and no error banner is shown. */
      optional = false,
      onFail?: () => void
    ) => {
      const path = `businesses/${bizId}/${subName}`;
      const colRef = collection(db, 'businesses', bizId, subName);
      // Always read by businessId. A personal workspace (id == owner uid) may also hold legacy
      // documents written before `businessId` existed, stamped only with userId == owner uid.
      // The business profile can be flagged "migrated" without those documents ever being
      // backfilled, which made them invisible (e.g. the original system ledger accounts), so we
      // merge both result sets instead of choosing one.
      const isPersonalWorkspace = !bizId.startsWith('biz_');
      const queries = [query(colRef, where('businessId', '==', bizId))];
      if (isPersonalWorkspace) {
        queries.push(query(colRef, where('userId', '==', bizId)));
      }
      const partials: Array<Map<string, T> | null> = queries.map(() => null);
      const emit = () => {
        if (partials.some((p) => p === null)) return; // wait for every first snapshot
        const merged = new Map<string, T>();
        for (const p of partials) p!.forEach((v, k) => merged.set(k, v));
        const list = Array.from(merged.values());
        if (sortFn) list.sort(sortFn);
        setter(list);
      };
      queries.forEach((q, idx) => {
        const readRows = createSnapshotRows<T>();
        unsubs.push(
          onSnapshot(
            q,
            (snap) => {
              partials[idx] = readRows(snap);
              emit();
            },
            (err) => {
              if (idx > 0) {
                // Legacy supplement is best-effort; never block the primary data on it.
                partials[idx] = new Map();
                emit();
                return;
              }
              if (optional) {
                partials[idx] = new Map();
                emit();
                return;
              }
              try {
                handleFirestoreError(err, OperationType.LIST, path);
              } catch (e) {
                setErrorMsg(getFriendlyErrorMessage(e, 'Unable to sync accounting data.'));
              }
              onFail?.();
            }
          )
        );
      });
    };

    const setAccountsAndLoaded: React.Dispatch<React.SetStateAction<Account[]>> = (v) => {
      setAccounts(v);
      setAccountsLoaded(true);
    };
    bindCollection<Account>('accounts', setAccountsAndLoaded, (a, b) => a.name.localeCompare(b.name));
    bindCollection<CustomerRecord>('customers', setCustomers, (a, b) =>
      a.customerName.localeCompare(b.customerName)
    );
    bindCollection<SupplierRecord>('suppliers', setSuppliers, (a, b) =>
      a.supplierName.localeCompare(b.supplierName)
    );
    bindCollection<WarehouseRecord>('warehouses', setWarehouses, (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name)
    );
    bindCollection<ExpenseRecord>('expenses', setExpenses, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.id.localeCompare(a.id)
    );
    bindCollection<TaxProfileRecord>('taxProfiles', setTaxProfiles, (a, b) =>
      a.profileName.localeCompare(b.profileName)
    );
    bindCollection<TaxRate>('taxRates', setTaxRates, (a, b) => a.rate - b.rate);
    bindCollection<ProductCategory>('categories', setCategories, (a, b) => a.name.localeCompare(b.name));
    bindCollection<Product>('products', setProducts, (a, b) => a.name.localeCompare(b.name));
    bindCollection<Voucher>('vouchers', setVouchers, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.voucherNumber.localeCompare(a.voucherNumber)
    );
    bindCollection<CommercialDocument>('proformaInvoices', setProformaInvoices, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.docNumber.localeCompare(a.docNumber)
    );
    bindCollection<CommercialDocument>('quotations', setQuotations, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.docNumber.localeCompare(a.docNumber)
    );
    bindCollection<CommercialDocument>('estimates', setEstimates, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.docNumber.localeCompare(a.docNumber)
    );
    bindCollection<CommercialDocument>('deliveryChallans', setDeliveryChallans, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.docNumber.localeCompare(a.docNumber)
    );
    bindCollection<CommercialDocument>('salesOrders', setSalesOrders, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.docNumber.localeCompare(a.docNumber)
    );
    bindCollection<CommercialDocument>('purchaseOrders', setPurchaseOrders, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.docNumber.localeCompare(a.docNumber)
    );
    bindCollection<RecurringInvoiceRule>('recurringInvoices', setRecurringRules, (a, b) =>
      a.nextRunDate.localeCompare(b.nextRunDate)
    );
    bindCollection<InstallmentPlan>('installmentPlans', setInstallmentPlans, (a, b) => a.partyName.localeCompare(b.partyName) || a.id.localeCompare(b.id), true);
    bindCollection<InvoiceTemplateConfig>('invoiceTemplates', setInvoiceTemplates, (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name)
    );
    unsubs.push(
      onSnapshot(
        doc(db, 'businesses', bizId, 'preferences', 'messaging'),
        (snap) => setMessageSettings({ ...DEFAULT_MESSAGE_SETTINGS, ...(snap.data() as Partial<MessageSettings> | undefined) }),
        // Rules not deployed yet, or no access: the built-in messages are used.
        () => setMessageSettings(DEFAULT_MESSAGE_SETTINGS)
      )
    );
    unsubs.push(
      onSnapshot(
        doc(db, 'businesses', bizId, 'preferences', 'budgets'),
        (snap) => {
          const limits = (snap.data() as Partial<BudgetSettings> | undefined)?.limits;
          setBudgetSettings({ limits: limits && typeof limits === 'object' ? limits : {} });
        },
        // No access or rules not deployed yet: no limits, so no alerts.
        () => setBudgetSettings(DEFAULT_BUDGET_SETTINGS)
      )
    );
    bindCollection<PaymentRecord>('payments', setPayments, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.id.localeCompare(a.id)
    );
    bindCollection<JournalEntry>('journalEntries', setJournalEntries, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.voucherNumber.localeCompare(a.voucherNumber)
    );
    bindCollection<StockMovement>('stockMovements', setStockMovements, (a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.id.localeCompare(a.id)
    );

    if (canManagePayroll) {
      bindCollection<Employee>('employees', setEmployees, (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id), true);
      bindCollection<SalarySlip>('salarySlips', setSalarySlips, (a, b) => b.month.localeCompare(a.month) || a.employeeName.localeCompare(b.employeeName), true);
      bindCollection<SalaryPayment>('salaryPayments', setSalaryPayments, (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id), true);
      bindCollection<PieceRecord>('pieceRecords', setPieceRecords, (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id), true);
    } else {
      setPieceRecords([]);
      setEmployees([]);
      setSalarySlips([]);
      setSalaryPayments([]);
    }

    // The audit history starts when its screen is opened, or a little later by itself so it is also kept for offline use.
    let auditTimer: number | undefined;
    if (canViewAuditLogs) {
      let started = false;
      const startAudit = () => {
        if (started) return;
        started = true;
        const show: React.Dispatch<React.SetStateAction<AuditLog[]>> = (v) => {
          setAuditLogs(v);
          setAuditLogsLoaded(true);
        };
        bindCollection<AuditLog>('auditLogs', show, (a, b) => b.id.localeCompare(a.id), false, () => setAuditLogsLoaded(true));
      };
      startAuditRef.current = startAudit;
      if (auditWantedRef.current) startAudit();
      else auditTimer = window.setTimeout(startAudit, 10000);
    } else {
      setAuditLogs([]);
      setAuditLogsLoaded(false);
    }

    return () => {
      startAuditRef.current = null;
      window.clearTimeout(auditTimer);
      unsubs.forEach((u) => u());
    };
  }, [user, readyForListeners, activeBusinessId, canViewAuditLogs, canManagePayroll]);

  // Idempotent due recurring invoice check when active workspace loads
  useEffect(() => {
    if (!user || !activeBusinessId || !business || accounts.length === 0 || recurringRules.length === 0) {
      return;
    }
    if (!hasMemberPermission(currentMember, 'createInvoices', isLegacyOrDirectOwner)) {
      return;
    }
    const today = todayISO();
    const checkKey = `${activeBusinessId}_${today}`;
    if (recurringCheckedRef.current === checkKey) return;

    const dueRules = recurringRules.filter(
      (r) =>
        r.status === 'active' &&
        r.nextRunDate <= today &&
        (!r.endDate || r.nextRunDate <= r.endDate)
    );
    if (dueRules.length === 0) {
      recurringCheckedRef.current = checkKey;
      return;
    }

    recurringCheckedRef.current = checkKey;
    void (async () => {
      for (const rule of dueRules) {
        try {
          await generateInvoiceFromRecurringRule(activeBusinessId, rule, {
            accounts,
            products,
            business,
          });
        } catch {
          // ignore individual rule error to avoid blocking workspace
        }
      }
    })();
  }, [
    user,
    activeBusinessId,
    business,
    accounts,
    products,
    recurringRules,
    currentMember,
    isLegacyOrDirectOwner,
  ]);

  // Live view of which system ledger accounts the active business is missing.
  const missingSystemAccounts = useMemo(() => {
    if (!accountsLoaded) return [];
    return SYSTEM_ACCOUNT_CODES.filter((code) => !findSystemAccount(accounts, code));
  }, [accounts, accountsLoaded]);

  const canRepairChart = hasMemberPermission(currentMember, 'manageAccounts', isLegacyOrDirectOwner);

  const repairChartOfAccounts = async (): Promise<ChartOfAccountsReport | null> => {
    if (!user || !activeBusinessId) return null;
    if (!canRepairChart) {
      setErrorMsg('Only the business owner or users with "Manage Accounts" permission can repair the chart of accounts.');
      return null;
    }
    setChartRepairing(true);
    try {
      const report = await ensureChartOfAccounts(activeBusinessId);
      setChartReport(report);
      return report;
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err, 'Unable to repair the chart of accounts.'));
      return null;
    } finally {
      setChartRepairing(false);
    }
  };

  // Idempotent automatic repair: once per business per session, after accounts have loaded,
  // create only the missing system ledger accounts (the onSnapshot listener then refreshes
  // every account dropdown automatically).
  useEffect(() => {
    if (!user || !activeBusinessId || !business || !accountsLoaded || !canRepairChart) return;
    if (chartCheckedRef.current === activeBusinessId) return;
    chartCheckedRef.current = activeBusinessId;
    const hasUnlinkedAccounts = accounts.some((a) => a.businessId !== activeBusinessId);
    if (missingSystemAccounts.length === 0 && !hasUnlinkedAccounts) return;
    void repairChartOfAccounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activeBusinessId, business, accountsLoaded, canRepairChart, missingSystemAccounts.length]);

  // Recurring expenses: once per business per day, create due occurrences as PENDING expenses.
  const recurringExpenseCheckedRef = useRef<string>('');
  useEffect(() => {
    if (!user || !activeBusinessId || !accountsLoaded) return;
    if (!hasMemberPermission(currentMember, 'manageExpenses', isLegacyOrDirectOwner)) return;
    if (!expenses.some((e) => e.isRecurring && e.frequency)) return;
    const key = `${activeBusinessId}_${todayISO()}`;
    if (recurringExpenseCheckedRef.current === key) return;
    recurringExpenseCheckedRef.current = key;
    void generateDueRecurringExpenses(activeBusinessId, { expenses, accounts })
      .then((r) => {
        if (r.skipped.length) console.warn('[RecurringExpenses] skipped', r.skipped);
      })
      .catch((err) => console.error('[RecurringExpenses] failed', err));
  }, [user, activeBusinessId, accountsLoaded, expenses, accounts, currentMember, isLegacyOrDirectOwner]);

  const switchBusiness = async (businessId: string) => {
    if (!user || !businessId || businessId === activeBusinessId) return;
    setErrorMsg(null);
    clearBusinessSubCollections();
    setActiveBusinessId(businessId);
    try {
      localStorage.setItem(activeBizStorageKey(user.uid), businessId);
    } catch {
      // ignore localStorage restrictions
    }
    try {
      await syncUserProfile(user.uid, { activeBusinessId: businessId });
    } catch {
      // ignore non-critical profile sync failure
    }
  };

  const allCommercialDocs = useMemo(() => {
    return [
      ...proformaInvoices,
      ...quotations,
      ...estimates,
      ...deliveryChallans,
      ...salesOrders,
      ...purchaseOrders,
    ].sort((a, b) =>
      b.date !== a.date ? b.date.localeCompare(a.date) : b.docNumber.localeCompare(a.docNumber)
    );
  }, [proformaInvoices, quotations, estimates, deliveryChallans, salesOrders, purchaseOrders]);

  const accountsWithBalances = useMemo(() => {
    const customerByAccountId = new Map<string, CustomerRecord>();
    for (const c of customers) {
      if (c.accountId) customerByAccountId.set(c.accountId, c);
    }
    const base = computeAccountBalances(
      accounts,
      live.journalEntries,
      dateFilter.from || undefined,
      dateFilter.to || undefined
    );
    return base.map((acc) => {
      const cust = customerByAccountId.get(acc.id);
      if (!cust) return acc;
      return {
        ...acc,
        whatsappNumber: acc.whatsappNumber || cust.whatsappNumber || '',
        email: acc.email || cust.email || '',
        businessName: acc.businessName || cust.businessName || '',
        city: acc.city || cust.city || '',
        country: acc.country || cust.country || '',
        creditLimit: acc.creditLimit ?? cust.creditLimit ?? 0,
        paymentTerms: acc.paymentTerms || cust.paymentTerms || '',
        source: acc.source || cust.source,
      };
    });
  }, [accounts, customers, live, dateFilter]);

  const lang = business?.language === 'ur' ? 'ur' : 'en';
  const t = TRANSLATIONS[lang];

  const signInWithOAuth = async (method: OAuthMethod) => {
    if (signInInFlightRef.current) return; // ignore double taps
    signInInFlightRef.current = true;
    const mine = ++signInAttemptRef.current;
    setSigningIn(true);
    setErrorMsg(null);
    try {
      await startOAuthSignIn(auth, method, USE_REDIRECT_SIGN_IN);
    } catch (err) {
      savePendingLink(err);
      if (mine === signInAttemptRef.current) setErrorMsg(authErrorMessage(err));
    } finally {
      if (mine === signInAttemptRef.current) {
        signInInFlightRef.current = false;
        setSigningIn(false);
      }
    }
  };
  const releaseSignIn = useCallback(() => {
    signInAttemptRef.current++;
    signInInFlightRef.current = false;
    setSigningIn(false);
  }, []);
  useReleaseSignIn(signingIn, releaseSignIn);
  const signInWithGoogle = () => signInWithOAuth('google.com');
  const appleReadyRef = useRef(true);
  const facebookReadyRef = useRef(true);
  useEffect(() => {
    if (auth.currentUser || import.meta.env?.DEV) return;
    const key = auth.app.options.apiKey || '';
    if (AUTH_FEATURES.apple) void isProviderConfigured(key, 'apple.com').then((ok) => {
      appleReadyRef.current = ok;
    });
    if (AUTH_FEATURES.facebook) void isProviderConfigured(key, 'facebook.com').then((ok) => {
      facebookReadyRef.current = ok;
    });
  }, []);
  const signInWithFacebook = async () => {
    if (!facebookReadyRef.current) {
      setErrorMsg('Sign in with Facebook is not enabled yet. Please use another sign-in option.');
      return;
    }
    await signInWithOAuth('facebook.com');
  };
  const signInWithApple = async () => {
    if (!appleReadyRef.current) {
      setErrorMsg('Sign in with Apple is not enabled yet. Please use another sign-in option.');
      return;
    }
    await signInWithOAuth('apple.com');
  };

  const refreshVerification = async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) return false;
    await current.reload();
    if (!current.emailVerified) return false;
    await current.getIdToken(true); // the security rules read email_verified from the token
    setVerificationTick((n) => n + 1);
    return true;
  };

  const logout = async () => {
    try {
      // Signed out on purpose: the next visit should open the quick sign-in page, not wait for the whole app.
      localStorage.removeItem('hp-returning');
    } catch {
      // Private browsing.
    }
    await signOut(auth);
  };

  const nextVoucherNumber = (type: NumberingDocKey): string => {
    return formatDocSequenceNumber(business, type);
  };

  // Set before the screens below draw, so every amount is written the way the owner chose.
  setDisplayFormat({ decimals: business?.amountDecimals, symbol: business?.currencySymbol, currency: business?.currency });
  const inventoryValuationMethod: 'weighted_avg' | 'fifo' = business?.inventoryValuationMethod === 'fifo' ? 'fifo' : 'weighted_avg';

  return (
    <BookContext.Provider
      value={{
        user,
        authLoading,
        dataLoading,
        errorMsg,
        clearError: () => setErrorMsg(null),
        signInWithGoogle,
        signInWithFacebook,
        signInWithApple,
        signingIn,
        emailPending,
        refreshVerification,
        logout,
        userProfile,
        memberships,
        activeBusinessId: activeBusinessId || user?.uid || '',
        switchBusiness,
        members,
        currentMember,
        can,
        pendingInvites,
        sentInvites,
        business,
        inventoryValuationMethod,
        accounts,
        accountsWithBalances,
        customers,
        suppliers,
        warehouses,
        expenses: live.expenses,
        taxProfiles,
        taxRates,
        categories,
        products,
        vouchers: live.vouchers,
        allVouchers: vouchers,
        allJournalEntries: journalEntries,
        proformaInvoices,
        quotations,
        estimates,
        deliveryChallans,
        salesOrders,
        purchaseOrders,
        allCommercialDocs,
        recurringRules,
        installmentPlans,
        employees,
        salarySlips,
        salaryPayments,
        pieceRecords,
        invoiceTemplates,
        payments: live.payments,
        journalEntries: live.journalEntries,
        stockMovements: live.stockMovements,
        auditLogs,
        auditLogsLoaded,
        loadAuditLogs,
        activeTab,
        setActiveTab,
        messageSettings,
        budgetSettings,
        pendingMessage,
        offerMessage,
        closeMessage,
        accountsById,
        accountIdByName,
        activeAccountId,
        openAccount,
        requestAccountAction,
        accountRequest,
        clearAccountRequest,
        dateFilter,
        setDateFilter,
        t,
        nextVoucherNumber,
        activeVoucherModal,
        openVoucherModal,
        voucherPrefill,
        activeCommercialModal,
        activeCommercialEdit,
        openCommercialModal,
        missingSystemAccounts,
        chartRepairing,
        chartReport,
        repairChartOfAccounts,
      }}
    >
      {children}
    </BookContext.Provider>
  );
};

export function useBook(): BookContextValue {
  const ctx = useContext(BookContext);
  if (!ctx) throw new Error('useBook must be used inside BookProvider');
  return ctx;
}

/** Formats an ISO date (YYYY-MM-DD) for display using the active business's date format (default DD-MM-YYYY). */
export function useFormatDate(): (iso: string | undefined) => string {
  const ctx = useContext(BookContext);
  const fmt = ctx?.business?.dateFormat || 'DD-MM-YYYY';
  return (iso) => formatDateDisplay(iso, fmt);
}
