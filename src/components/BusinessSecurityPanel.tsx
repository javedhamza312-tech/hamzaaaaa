import React, { useMemo, useState } from 'react';
import { BackCloses } from '../lib/useBackToClose';
import { DateField } from './DateField';
import { isActiveAccount } from '../lib/chartOfAccounts';
import { confirmAndDelete, confirmDelete } from '../lib/confirmDelete';
import {
  Building2,
  CheckCircle2,
  Database,
  Download,
  Edit2,
  ImagePlus,
  MailCheck,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  Truck,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { PopupHeader } from './EntryScreen';
import {
  compressImageFileToDataUrl,
  compressImageToLength,
  PROFILE_IMAGE_MAX_LENGTH,
  setBusinessLogo,
} from '../lib/brandingStorage';
import { formatCurrency } from '../lib/accountingEngine';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { getAppCheckStatus } from '../lib/firebase';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_LABELS,
  ROLE_PERMISSION_PRESETS,
  getRoleBadgeClasses,
  normalizeRolePermissions,
} from '../lib/rbac';
import {
  acceptBusinessInvitation,
  createNewBusiness,
  createSupplierWithAccount,
  deleteExpenseRecord,
  deleteSupplierRecord,
  removeAccount,
  deleteTaxProfile,
  deleteWarehouse,
  inviteTeamMember,
  recordExpense,
  removeTeamMember,
  revokeBusinessInvitation,
  saveTaxProfile,
  saveWarehouse,
  syncUserProfile,
  updateExpenseStatus,
  updateTeamMemberRole,
} from '../services/firestoreService';
import {
  RestoreSummary,
  analyzeMigrationStatus,
  exportFullBusinessBackupJson,
  restoreBusinessFromBackupJson,
  runNonDestructiveMigration,
} from '../services/migrationService';
import { notRestoredLine, restoreLabel } from '../lib/restoreExtras';
import {
  BUSINESS_ROLES,
  BusinessInvitation,
  BusinessMember,
  BusinessRole,
  ExpenseRecord,
  MigrationReport,
  PermissionKey,
  RecurringFrequency,
  RolePermissions,
  todayISO,
} from '../types/accounting';
import { NumericInput } from './NumericInput';
import { markBackupDone } from '../lib/backupReminder';

export type SecurityPanelSection =
  | 'businesses'
  | 'profile'
  | 'team'
  | 'operations'
  | 'security';

interface BusinessSecurityPanelProps {
  /** The open tab; the page that shows the panel keeps it in the address. */
  section: SecurityPanelSection;
  onSection: (section: SecurityPanelSection) => void;
}

const CURRENCIES = ['PKR', 'USD', 'AED', 'SAR', 'GBP', 'EUR', 'CAD', 'AUD'];
const COUNTRIES = [
  { name: 'Pakistan', tz: 'Asia/Karachi', currency: 'PKR', tax: 'FBR GST' },
  { name: 'United Arab Emirates', tz: 'Asia/Dubai', currency: 'AED', tax: 'UAE VAT 5%' },
  { name: 'Saudi Arabia', tz: 'Asia/Riyadh', currency: 'SAR', tax: 'ZATCA VAT 15%' },
  { name: 'United Kingdom', tz: 'Europe/London', currency: 'GBP', tax: 'HMRC VAT 20%' },
  { name: 'United States', tz: 'America/New_York', currency: 'USD', tax: 'State Sales Tax' },
  { name: 'Canada', tz: 'America/Toronto', currency: 'CAD', tax: 'GST / HST' },
  { name: 'Australia', tz: 'Australia/Sydney', currency: 'AUD', tax: 'ATO GST 10%' },
];

export const BusinessSecurityPanel: React.FC<BusinessSecurityPanelProps> = ({
  section: tab,
  onSection: setTab,
}) => {
  const formatDate = useFormatDate();
  const {
    user,
    userProfile,
    memberships,
    activeBusinessId,
    switchBusiness,
    members,
    currentMember,
    can,
    pendingInvites,
    sentInvites,
    business,
    accounts,
    suppliers,
    warehouses,
    expenses,
    taxProfiles,
  } = useBook();

  const [opsSubTab, setOpsSubTab] = useState<'suppliers' | 'warehouses' | 'expenses' | 'taxProfiles'>('suppliers');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Create business modal
  const [createBizOpen, setCreateBizOpen] = useState(false);
  const [newBizName, setNewBizName] = useState('');
  const [newBizCountry, setNewBizCountry] = useState('Pakistan');
  const [newBizCurrency, setNewBizCurrency] = useState('PKR');
  const [newBizTz, setNewBizTz] = useState('Asia/Karachi');
  const [newBizCity, setNewBizCity] = useState('');
  const [newBizAddress, setNewBizAddress] = useState('');
  const [newBizNtn, setNewBizNtn] = useState('');
  const [newBizReg, setNewBizReg] = useState('');

  // User profile form
  const [profName, setProfName] = useState(userProfile?.displayName || user?.displayName || '');
  const [profPhone, setProfPhone] = useState(userProfile?.phone || '');
  const [profAvatar, setProfAvatar] = useState(userProfile?.profileImage || user?.photoURL || '');

  // Team invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<BusinessRole>('Accountant');
  const [inviteCustomName, setInviteCustomName] = useState('');
  const [invitePerms, setInvitePerms] = useState<RolePermissions>({
    ...ROLE_PERMISSION_PRESETS.Accountant,
  });

  // Edit member modal
  const [editingMember, setEditingMember] = useState<BusinessMember | null>(null);
  const [editRole, setEditRole] = useState<BusinessRole>('Accountant');
  const [editCustomName, setEditCustomName] = useState('');
  const [editStatus, setEditStatus] = useState<'active' | 'suspended'>('active');
  const [editPerms, setEditPerms] = useState<RolePermissions>({
    ...ROLE_PERMISSION_PRESETS.Accountant,
  });

  // Supplier form
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supCity, setSupCity] = useState('');
  const [supTax, setSupTax] = useState('');
  const [supOpening, setSupOpening] = useState('');

  // Warehouse form
  const [whName, setWhName] = useState('');
  const [whCode, setWhCode] = useState('');
  const [whCity, setWhCity] = useState('');
  const [whManager, setWhManager] = useState('');

  // Expense form
  const [expAccId, setExpAccId] = useState('');
  const [expPayAccId, setExpPayAccId] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(todayISO());
  const [expVendor, setExpVendor] = useState('');
  const [expDept, setExpDept] = useState('');
  const [expEmployee, setExpEmployee] = useState('');
  const [expStatus, setExpStatus] = useState<'paid' | 'pending'>('paid');
  const [expIsRecurring, setExpIsRecurring] = useState(false);
  const [expFrequency, setExpFrequency] = useState<RecurringFrequency>('monthly');
  const [expNotes, setExpNotes] = useState('');
  const [expReceiptUrl, setExpReceiptUrl] = useState('');
  const [expStatusFilter, setExpStatusFilter] = useState<'all' | 'pending' | 'approved' | 'paid' | 'rejected'>('all');

  // Tax profile form
  const [tpName, setTpName] = useState('');
  const [tpCountry, setTpCountry] = useState('Pakistan');
  const [tpSystem, setTpSystem] = useState('GST / VAT');
  const [tpRegNo, setTpRegNo] = useState('');

  // Migration & Restore state
  const [migReport, setMigReport] = useState<MigrationReport | null>(null);
  const [migLoading, setMigLoading] = useState(false);
  const [restoreSummary, setRestoreSummary] = useState<RestoreSummary | null>(null);

  const currency = business?.currency || 'PKR';
  const appCheck = useMemo(() => getAppCheckStatus(), []);
  const expenseAccounts = useMemo(
    () => accounts.filter((a) => isActiveAccount(a) && a.category === 'Expense Accounts'),
    [accounts]
  );
  const cashBankAccounts = useMemo(
    () => accounts.filter((a) => isActiveAccount(a) && (a.category === 'Cash-in-hand' || a.category === 'Bank Accounts')),
    [accounts]
  );
  const activeSentInvites = useMemo(
    () => sentInvites.filter((inv) => inv.businessId === activeBusinessId),
    [sentInvites, activeBusinessId]
  );

  const showOk = (msg: string) => {
    setNotice({ type: 'ok', msg });
    setTimeout(() => setNotice(null), 4000);
  };

  // A supplier whose account was deleted but has old entries is kept in the books, not listed here.
  const listedSuppliers = suppliers.filter(
    (s) => accounts.find((a) => a.id === s.accountId)?.isActive !== false
  );

  const showErr = (err: unknown, fallback: string) => {
    setNotice({ type: 'err', msg: getFriendlyErrorMessage(err, fallback) });
  };

  const handleCreateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newBizName.trim()) return;
    setBusy(true);
    try {
      const created = await createNewBusiness(user, {
        businessName: newBizName.trim(),
        currency: newBizCurrency,
        country: newBizCountry,
        timeZone: newBizTz,
        city: newBizCity,
        address: newBizAddress,
        ntn: newBizNtn,
        registrationNumber: newBizReg,
      });
      setCreateBizOpen(false);
      setNewBizName('');
      setNewBizCity('');
      setNewBizAddress('');
      setNewBizNtn('');
      setNewBizReg('');
      if (created.businessId) {
        await switchBusiness(created.businessId);
      }
      showOk(`Created business "${created.businessName}" (${created.currency}).`);
    } catch (err) {
      showErr(err, 'Could not create new business.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (inv: BusinessInvitation) => {
    if (!user) return;
    setBusy(true);
    try {
      await acceptBusinessInvitation(inv, user);
      await switchBusiness(inv.businessId);
      showOk(`Joined "${inv.businessName}" as ${inv.role}.`);
    } catch (err) {
      showErr(err, 'Unable to accept invitation.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    try {
      await syncUserProfile(user.uid, {
        displayName: profName.trim() || user.displayName || 'User',
        phone: profPhone.trim(),
        profileImage: profAvatar.trim(),
      });
      showOk('User profile updated.');
    } catch (err) {
      showErr(err, 'Failed to update user profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleAvatarUpload = async (file: File) => {
    if (!user) return;
    setBusy(true);
    try {
      const dataUrl = await compressImageToLength(file, PROFILE_IMAGE_MAX_LENGTH);
      await syncUserProfile(user.uid, { profileImage: dataUrl });
      setProfAvatar(dataUrl);
      showOk('Profile image saved.');
    } catch (err) {
      showErr(err, 'Unable to save the profile image.');
    } finally {
      setBusy(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !business) return;
    setBusy(true);
    try {
      await inviteTeamMember(business, user, {
        inviteeEmail: inviteEmail.trim(),
        inviteeName: inviteName.trim(),
        role: inviteRole,
        customRoleName: inviteRole === 'Custom Role' ? inviteCustomName.trim() : '',
        permissions: invitePerms,
      });
      setInviteEmail('');
      setInviteName('');
      setInviteCustomName('');
      showOk(`Invitation created for ${inviteEmail.trim()}. They can accept it after signing in.`);
    } catch (err) {
      showErr(err, 'Could not send team invitation.');
    } finally {
      setBusy(false);
    }
  };

  const openEditMember = (m: BusinessMember) => {
    setEditingMember(m);
    setEditRole(m.role);
    setEditCustomName(m.customRoleName || '');
    setEditStatus(m.status === 'suspended' ? 'suspended' : 'active');
    setEditPerms(normalizeRolePermissions(m.role, m.permissions));
  };

  const handleUpdateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || !activeBusinessId) return;
    setBusy(true);
    try {
      await updateTeamMemberRole(activeBusinessId, editingMember, {
        role: editRole,
        customRoleName: editRole === 'Custom Role' ? editCustomName.trim() : '',
        permissions: editPerms,
        status: editStatus,
      });
      setEditingMember(null);
      showOk('Member role & permissions updated.');
    } catch (err) {
      showErr(err, 'Failed to update member permissions.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (m: BusinessMember) => {
    if (!activeBusinessId) return;
    if (!(await confirmDelete(`Are you sure you want to remove ${m.displayName}?`))) return;
    setBusy(true);
    try {
      await removeTeamMember(activeBusinessId, m);
      showOk(`Removed ${m.displayName} from business.`);
    } catch (err) {
      showErr(err, 'Failed to remove member.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !supName.trim()) return;
    setBusy(true);
    try {
      await createSupplierWithAccount(activeBusinessId, {
        supplierName: supName.trim(),
        phone: supPhone.trim(),
        city: supCity.trim(),
        taxNumber: supTax.trim(),
        openingBalance: Number(supOpening) || 0,
      });
      setSupName('');
      setSupPhone('');
      setSupCity('');
      setSupTax('');
      setSupOpening('');
      showOk('Supplier & payable ledger account created.');
    } catch (err) {
      showErr(err, 'Failed to create supplier.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !whName.trim()) return;
    setBusy(true);
    try {
      await saveWarehouse(activeBusinessId, {
        name: whName.trim(),
        code: whCode.trim(),
        city: whCity.trim(),
        managerName: whManager.trim(),
        isDefault: warehouses.length === 0,
      });
      setWhName('');
      setWhCode('');
      setWhCity('');
      setWhManager('');
      showOk('Warehouse saved.');
    } catch (err) {
      showErr(err, 'Failed to save warehouse.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId) return;
    const expAcc = expenseAccounts.find((a) => a.id === expAccId) || expenseAccounts[0];
    const payAcc = cashBankAccounts.find((a) => a.id === expPayAccId) || cashBankAccounts[0];
    if (!expAcc || !payAcc) {
      showErr(new Error('Create an Expense account and Cash/Bank account first.'), 'Missing accounts.');
      return;
    }
    setBusy(true);
    try {
      await recordExpense(activeBusinessId, {
        expenseAccount: expAcc,
        paymentAccount: payAcc,
        category: expAcc.name,
        date: expDate,
        amount: Number(expAmount) || 0,
        vendorName: expVendor.trim(),
        department: expDept.trim(),
        employeeName: expEmployee.trim(),
        status: expStatus,
        isRecurring: expIsRecurring,
        frequency: expIsRecurring ? expFrequency : undefined,
        receiptUrl: expReceiptUrl.trim(),
        notes: expNotes.trim(),
      });
      setExpAmount('');
      setExpVendor('');
      setExpDept('');
      setExpEmployee('');
      setExpNotes('');
      setExpReceiptUrl('');
      setExpIsRecurring(false);
      showOk(
        expStatus === 'paid'
          ? 'Expense recorded & posted to double-entry ledger.'
          : 'Expense submitted for approval.'
      );
    } catch (err) {
      showErr(err, 'Failed to record expense.');
    } finally {
      setBusy(false);
    }
  };

  const handleExpenseStatusChange = async (
    expense: ExpenseRecord,
    nextStatus: 'approved' | 'rejected' | 'paid'
  ) => {
    if (!activeBusinessId) return;
    setBusy(true);
    try {
      await updateExpenseStatus(activeBusinessId, expense, nextStatus, accounts);
      showOk(
        nextStatus === 'paid'
          ? `Expense paid & posted to ledger.`
          : `Expense marked as ${nextStatus}.`
      );
    } catch (err) {
      showErr(err, 'Failed to update expense status.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddTaxProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !tpName.trim()) return;
    setBusy(true);
    try {
      await saveTaxProfile(activeBusinessId, {
        profileName: tpName.trim(),
        country: tpCountry.trim(),
        taxSystem: tpSystem.trim(),
        registrationNumber: tpRegNo.trim(),
        isDefault: taxProfiles.length === 0,
        isActive: true,
      });
      setTpName('');
      setTpRegNo('');
      showOk('Tax profile saved.');
    } catch (err) {
      showErr(err, 'Failed to save tax profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyzeMigration = async () => {
    if (!user || !activeBusinessId) return;
    setMigLoading(true);
    try {
      const rep = await analyzeMigrationStatus(user, activeBusinessId);
      setMigReport(rep);
    } catch (err) {
      showErr(err, 'Unable to analyze migration status.');
    } finally {
      setMigLoading(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (!user || !activeBusinessId) return;
    setMigLoading(true);
    try {
      const { jsonString, fileName } = await exportFullBusinessBackupJson(user, activeBusinessId);
      const blob = new Blob([jsonString], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      markBackupDone(user.uid, activeBusinessId);
      showOk(`Backup downloaded: ${fileName}`);
      await handleAnalyzeMigration();
    } catch (err) {
      showErr(err, 'Failed to export backup JSON.');
    } finally {
      setMigLoading(false);
    }
  };

  const handleRunMigration = async () => {
    if (!user || !activeBusinessId) return;
    setMigLoading(true);
    try {
      const res = await runNonDestructiveMigration(user, activeBusinessId);
      showOk(
        `Non-destructive migration complete (${res.updatedRecords} records upgraded${
          res.usedCloudFunction ? ' via Cloud Function' : ''
        }).`
      );
      await handleAnalyzeMigration();
    } catch (err) {
      showErr(err, 'Migration failed.');
    } finally {
      setMigLoading(false);
    }
  };

  const handleRestoreBackup = async (file: File) => {
    if (!user || !activeBusinessId) return;
    setMigLoading(true);
    setRestoreSummary(null);
    try {
      const jsonText = await file.text();
      const summary = await restoreBusinessFromBackupJson(user, activeBusinessId, jsonText);
      setRestoreSummary(summary);
      const leftOut = summary.notRestored.reduce((total, item) => total + item.count, 0);
      showOk(
        business?.language === 'ur'
          ? `بحالی مکمل: ${summary.restoredCount} ریکارڈ بحال ہوئے، ${summary.skippedCount} پہلے سے موجود چھوڑ دیے گئے۔${leftOut ? ` ${leftOut} بحال نہیں ہوئے، تفصیل نیچے ہے۔` : ''}`
          : `Restore complete: ${summary.restoredCount} records restored, ${summary.skippedCount} existing skipped.${leftOut ? ` ${leftOut} not restored, see below.` : ''}`
      );
    } catch (err) {
      showErr(err, 'Failed to restore from JSON backup.');
    } finally {
      setMigLoading(false);
    }
  };

  const handleLogoUpload = async (file: File) => {
    if (!activeBusinessId || !user) return;
    setBusy(true);
    try {
      setBusinessLogo(activeBusinessId, await compressImageFileToDataUrl(file, 160));
      showOk('Logo saved on this device.');
    } catch (err) {
      showErr(err, 'Failed to save the business logo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Navigation Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex items-center gap-1.5 overflow-x-auto lg:flex-wrap">
        {(
          [
            { key: 'businesses', label: `Businesses (${memberships.length || 1})`, icon: Building2 },
            { key: 'profile', label: 'User Profile', icon: UserCheck },
            { key: 'team', label: `Team & RBAC (${members.length})`, icon: Users },
            { key: 'operations', label: 'Suppliers / Warehouses / Expenses', icon: Warehouse },
            { key: 'security', label: 'Backup, Migration & Security', icon: ShieldCheck },
          ] as const
        ).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`min-h-[36px] shrink-0 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              tab === key ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {notice && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-[#087C46]'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{notice.msg}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Pending Invitations Banner */}
      {pendingInvites.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2">
          <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
            <MailCheck className="w-4 h-4 text-amber-700" />
            Pending Business Invitations ({pendingInvites.length})
          </div>
          {pendingInvites.map((inv) => (
            <div
              key={inv.id}
              className="bg-white border border-amber-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div>
                <span className="font-bold text-slate-900">{inv.businessName}</span>
                <span className="text-slate-600 ml-2">
                  Role: <strong>{inv.customRoleName || inv.role}</strong> · Invited by{' '}
                  {inv.invitedByName || 'Owner'}
                </span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAcceptInvite(inv)}
                className="px-3 py-1.5 bg-[#087C46] text-white rounded-xl font-semibold cursor-pointer"
              >
                Accept &amp; Switch
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 1. MULTI-BUSINESS SWITCHER & CREATION */}
      {tab === 'businesses' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#17251D]">Multi-Business Workspaces</h3>
              <p className="text-xs text-slate-500">
                Each business is strictly isolated in Firestore with independent ledgers, stock, and team roles.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {can('manageBusiness') && (
                <label className="px-3 py-1.5 border border-emerald-200 bg-emerald-50 text-[#087C46] rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Upload Logo</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleLogoUpload(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
              <button
                type="button"
                onClick={() => setCreateBizOpen(true)}
                className="px-3.5 py-2 bg-[#087C46] hover:bg-[#066237] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Create New Business
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {memberships.length === 0 && business && (
              <div className="bg-white border-2 border-[#087C46] rounded-2xl shadow-sm p-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold text-slate-900">{business.businessName}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {business.currency} · {business.country || 'Pakistan'} · ID:{' '}
                    <span className="font-mono-num">{activeBusinessId.slice(0, 12)}</span>
                  </div>
                </div>
                <span className="px-2 py-1 rounded-xl text-[11px] font-bold bg-[#087C46] text-white">
                  Active (Owner)
                </span>
              </div>
            )}
            {memberships.map((m) => {
              const isActive = m.businessId === activeBusinessId;
              return (
                <div
                  key={m.businessId}
                  className={`bg-white rounded-2xl shadow-sm p-4 border flex items-center justify-between gap-3 ${
                    isActive ? 'border-2 border-[#087C46] bg-emerald-50/20' : 'border-slate-200'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 truncate">
                        {m.businessName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-xl text-[10px] font-bold ${getRoleBadgeClasses(
                          m.role
                        )}`}
                      >
                        {m.customRoleName || m.role}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      <span className="font-mono-num font-semibold text-[#087C46]">{m.currency}</span>
                      {m.country ? ` · ${m.country}` : ''} · ID:{' '}
                      <span className="font-mono-num">{m.businessId.slice(0, 14)}</span>
                    </div>
                  </div>
                  {isActive ? (
                    <span className="px-2.5 py-1 rounded-xl bg-emerald-100 text-[#087C46] text-xs font-bold shrink-0">
                      Active
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void switchBusiness(m.businessId)}
                      className="px-3 py-1.5 border border-[#087C46] text-[#087C46] hover:bg-[#087C46] hover:text-white rounded-xl text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      Switch
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. USER PROFILE */}
      {tab === 'profile' && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-4 text-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-3">
              {profAvatar ? (
                <img
                  src={profAvatar}
                  alt="User Avatar"
                  className="w-12 h-12 rounded-full object-cover border border-slate-200"
                />
              ) : (
                <div className="w-12 h-12 rounded-full bg-emerald-100 text-[#087C46] flex items-center justify-center font-bold text-base">
                  {(profName || user?.email || 'U').slice(0, 1).toUpperCase()}
                </div>
              )}
              <div>
                <div className="font-bold text-slate-900">
                  {userProfile?.displayName || user?.displayName || 'BOOK GENIUS User'}
                </div>
                <div className="text-xs text-slate-500">
                  UID: <span className="font-mono-num">{user?.uid}</span> · Status:{' '}
                  <span className="text-[#087C46] font-semibold">
                    {userProfile?.accountStatus || 'active'}
                  </span>
                </div>
              </div>
            </div>
            <label className="px-3 py-1.5 border border-emerald-200 bg-emerald-50 text-[#087C46] rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
              <ImagePlus className="w-3.5 h-3.5" />
              Upload Photo
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAvatarUpload(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={profName}
                onChange={(e) => setProfName(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Phone Number</label>
              <input
                type="text"
                value={profPhone}
                onChange={(e) => setProfPhone(e.target.value)}
                placeholder="+92 300 0000000"
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Verified Email</label>
              <input
                type="text"
                disabled
                value={user?.email || ''}
                className="w-full border border-slate-200 bg-slate-50 rounded-xl px-3 py-2 text-sm text-slate-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Active Role in Workspace</label>
              <div className="px-3 py-2 border border-slate-200 bg-slate-50 rounded-xl text-xs font-bold text-[#087C46]">
                {currentMember?.customRoleName || currentMember?.role || 'Owner'}
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 bg-[#087C46] text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              {busy ? 'Saving...' : 'Save User Profile'}
            </button>
          </div>
        </form>
      )}

      {/* 3. TEAM & RBAC ROLES */}
      {tab === 'team' && (
        <div className="space-y-4">
          {can('manageTeam') ? (
            <form
              onSubmit={handleInviteMember}
              className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <UserPlus className="w-4 h-4 text-[#087C46]" /> Invite Team Member (RBAC)
                </h3>
                <span className="text-[11px] text-slate-500">
                  Enforced by Firestore Rules &amp; Cloud Functions
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="staff@company.com"
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Member Name</label>
                  <input
                    type="text"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="e.g. Ali Raza"
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Role</label>
                  <select
                    value={inviteRole}
                    onChange={(e) => {
                      const next = e.target.value as BusinessRole;
                      setInviteRole(next);
                      setInvitePerms({ ...ROLE_PERMISSION_PRESETS[next] });
                    }}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-sm bg-white"
                  >
                    {BUSINESS_ROLES.filter((r) => r !== 'Owner').map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {inviteRole === 'Custom Role' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Custom Role Label
                  </label>
                  <input
                    type="text"
                    value={inviteCustomName}
                    onChange={(e) => setInviteCustomName(e.target.value)}
                    placeholder="e.g. Branch Auditor / Regional Cashier"
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs"
                  />
                </div>
              )}

              {/* Granular Permission Matrix */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11px] font-bold text-slate-600 uppercase mb-2">
                  Permissions ({Object.values(invitePerms).filter(Boolean).length} enabled)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-xs">
                  {ALL_PERMISSION_KEYS.map((key: PermissionKey) => (
                    <label key={key} className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                      <input
                        type="checkbox"
                        checked={invitePerms[key]}
                        onChange={(e) =>
                          setInvitePerms((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="accent-[#087C46]"
                      />
                      <span className="truncate">{PERMISSION_LABELS[key]}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 bg-[#087C46] text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  {busy ? 'Sending...' : 'Send Team Invitation'}
                </button>
              </div>
            </form>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-600">
              Team invitations &amp; role assignments require <strong>Owner</strong>, <strong>Admin</strong>, or <strong>Manage Team</strong> permission.
            </div>
          )}

          {/* Active Members Table */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
              Active Business Members ({members.length})
            </div>
            <div className="divide-y divide-slate-100">
              {members.map((m) => {
                const isSelf = m.uid === user?.uid;
                const canModifyThis =
                  can('manageTeam') && !isSelf && m.role !== 'Owner';
                return (
                  <div
                    key={m.uid}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{m.displayName}</span>
                        <span
                          className={`px-2 py-0.5 rounded-xl text-[10px] font-bold ${getRoleBadgeClasses(
                            m.role
                          )}`}
                        >
                          {m.customRoleName || m.role}
                        </span>
                        {m.status === 'suspended' && (
                          <span className="px-1.5 py-0.5 rounded-xl bg-red-100 text-red-700 text-[10px] font-bold">
                            Suspended
                          </span>
                        )}
                        {isSelf && <span className="text-[10px] text-slate-400">(You)</span>}
                      </div>
                      <div className="text-slate-500 mt-0.5">{m.email}</div>
                    </div>
                    {canModifyThis && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditMember(m)}
                          className="px-2.5 py-1 border border-slate-300 rounded-xl text-slate-700 hover:bg-slate-50 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Edit2 className="w-3 h-3" /> Edit Role
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveMember(m)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-xl cursor-pointer"
                          title="Remove Member"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Sent Invitations */}
          {activeSentInvites.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
                Sent Invitations ({activeSentInvites.length})
              </div>
              <div className="divide-y divide-slate-100">
                {activeSentInvites.map((inv) => (
                  <div key={inv.id} className="px-4 py-2 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-slate-800">{inv.inviteeEmail}</span>
                      <span className="text-slate-500 ml-2">
                        {inv.customRoleName || inv.role} ·{' '}
                        <strong className="uppercase">{inv.status}</strong>
                      </span>
                    </div>
                    {inv.status === 'pending' && can('manageTeam') && (
                      <button
                        type="button"
                        onClick={() => void revokeBusinessInvitation(inv.id)}
                        className="text-red-600 font-semibold hover:underline cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. SUPPLIERS / WAREHOUSES / EXPENSES / TAX PROFILES */}
      {tab === 'operations' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-2 flex gap-1.5 overflow-x-auto lg:flex-wrap">
            {(
              [
                ['suppliers', `Suppliers (${listedSuppliers.length})`, Truck],
                ['warehouses', `Warehouses (${warehouses.length})`, Warehouse],
                ['expenses', `Expenses (${expenses.length})`, Receipt],
                ['taxProfiles', `Tax Profiles (${taxProfiles.length})`, Package],
              ] as const
            ).map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => setOpsSubTab(k)}
                className={`min-h-[36px] shrink-0 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                  opsSubTab === k ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>

          {opsSubTab === 'suppliers' && (
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-4">
              {can('manageSuppliers') && (
                <form onSubmit={handleAddSupplier} className="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
                  <input
                    type="text"
                    required
                    value={supName}
                    onChange={(e) => setSupName(e.target.value)}
                    placeholder="Supplier Name *"
                    className="sm:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <input
                    type="text"
                    value={supPhone}
                    onChange={(e) => setSupPhone(e.target.value)}
                    placeholder="Phone"
                    className="border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <input
                    type="text"
                    value={supCity}
                    onChange={(e) => setSupCity(e.target.value)}
                    placeholder="City"
                    className="border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <NumericInput
                    min={0}
                    value={supOpening}
                    onValueChange={(raw) => setSupOpening(raw)}
                    placeholder="Opening Cr (0)"
                    className="border border-slate-300 rounded-xl px-2.5 py-2 font-mono-num"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="bg-[#087C46] text-white rounded-xl px-3 py-2 font-bold cursor-pointer"
                  >
                    + Add Supplier
                  </button>
                </form>
              )}
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
                {listedSuppliers.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    No dedicated supplier directory records yet.
                  </div>
                ) : (
                  listedSuppliers.map((s) => (
                    <div key={s.supplierId} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-bold text-slate-900">{s.supplierName}</span>
                        <span className="text-slate-500 ml-2">
                          {s.phone || 'No phone'} {s.city ? `· ${s.city}` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono-num font-semibold text-slate-700">
                          Opening: {formatCurrency(s.openingBalance, currency)}
                        </span>
                        {can('manageSuppliers') && (
                          <button
                            type="button"
                            onClick={() =>
                              void confirmAndDelete(async () => {
                                const account = accounts.find((a) => a.id === s.accountId);
                                if (account) await removeAccount(activeBusinessId, account);
                                else await deleteSupplierRecord(activeBusinessId, s.supplierId);
                              }, `Are you sure you want to delete "${s.supplierName}"?`)
                            }
                            className="text-red-600 p-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {opsSubTab === 'warehouses' && (
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-4">
              {can('manageInventory') && (
                <form onSubmit={handleAddWarehouse} className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
                  <input
                    type="text"
                    required
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder="Warehouse Name *"
                    className="sm:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <input
                    type="text"
                    value={whCode}
                    onChange={(e) => setWhCode(e.target.value)}
                    placeholder="Code (WH-02)"
                    className="border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <input
                    type="text"
                    value={whCity}
                    onChange={(e) => setWhCity(e.target.value)}
                    placeholder="City"
                    className="border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="bg-[#087C46] text-white rounded-xl px-3 py-2 font-bold cursor-pointer"
                  >
                    + Add Warehouse
                  </button>
                </form>
              )}
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
                {warehouses.map((w) => (
                  <div key={w.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-slate-900">{w.name}</span>
                      {w.code && <span className="font-mono-num text-slate-500 ml-2">({w.code})</span>}
                      {w.city && <span className="text-slate-500 ml-2">· {w.city}</span>}
                      {w.isDefault && (
                        <span className="ml-2 px-1.5 py-0.5 bg-emerald-50 text-[#087C46] rounded-xl text-[10px] font-bold">
                          Default
                        </span>
                      )}
                    </div>
                    {can('manageInventory') && !w.isDefault && (
                      <button
                        type="button"
                        onClick={() => void confirmAndDelete(() => deleteWarehouse(activeBusinessId, w.id))}
                        className="text-red-600 p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {opsSubTab === 'expenses' && (
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-4">
              {can('manageExpenses') && (
                <form onSubmit={handleRecordExpense} className="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
                  <select
                    value={expAccId || expenseAccounts[0]?.id || ''}
                    onChange={(e) => setExpAccId(e.target.value)}
                    className="sm:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2 bg-white"
                  >
                    {expenseAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={expPayAccId || cashBankAccounts[0]?.id || ''}
                    onChange={(e) => setExpPayAccId(e.target.value)}
                    className="border border-slate-300 rounded-xl px-2.5 py-2 bg-white"
                  >
                    {cashBankAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <NumericInput
                    required
                    min={0}
                    value={expAmount}
                    onValueChange={(raw) => setExpAmount(raw)}
                    placeholder="Amount"
                    className="border border-slate-300 rounded-xl px-2.5 py-2 font-mono-num"
                  />
                  <DateField value={expDate} onChange={setExpDate} className="border border-slate-300 rounded-xl px-2 py-2" />
                  <select
                    value={expStatus}
                    onChange={(e) => setExpStatus(e.target.value as 'paid' | 'pending')}
                    className="border border-slate-300 rounded-xl px-2 py-2 bg-white"
                  >
                    <option value="paid">Post &amp; Pay Now</option>
                    <option value="pending">Submit for Approval</option>
                  </select>
                  <input
                    type="text"
                    value={expVendor}
                    onChange={(e) => setExpVendor(e.target.value)}
                    placeholder="Vendor / Payee"
                    className="sm:col-span-2 border border-slate-300 rounded-xl px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    value={expDept}
                    onChange={(e) => setExpDept(e.target.value)}
                    placeholder="Department (e.g. Ops / Sales)"
                    className="border border-slate-300 rounded-xl px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    value={expEmployee}
                    onChange={(e) => setExpEmployee(e.target.value)}
                    placeholder="Employee / Claimant"
                    className="border border-slate-300 rounded-xl px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    value={expReceiptUrl}
                    onChange={(e) => setExpReceiptUrl(e.target.value)}
                    placeholder="Receipt Ref / URL"
                    className="sm:col-span-2 border border-slate-300 rounded-xl px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    value={expNotes}
                    onChange={(e) => setExpNotes(e.target.value)}
                    placeholder="Expense Notes"
                    className="sm:col-span-3 border border-slate-300 rounded-xl px-2.5 py-1.5"
                  />
                  <div className="sm:col-span-2 flex items-center gap-2">
                    <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 font-semibold">
                      <input
                        type="checkbox"
                        checked={expIsRecurring}
                        onChange={(e) => setExpIsRecurring(e.target.checked)}
                        className="accent-[#087C46]"
                      />
                      Recurring
                    </label>
                    {expIsRecurring && (
                      <select
                        value={expFrequency}
                        onChange={(e) => setExpFrequency(e.target.value as RecurringFrequency)}
                        className="border border-slate-300 rounded-xl px-2 py-1 bg-white"
                      >
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                        <option value="quarterly">Quarterly</option>
                        <option value="yearly">Yearly</option>
                      </select>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="bg-[#087C46] text-white rounded-xl px-3 py-2 font-bold cursor-pointer"
                  >
                    + Save Expense
                  </button>
                </form>
              )}

              <div className="flex flex-wrap gap-1.5 pt-1">
                {(['all', 'pending', 'approved', 'paid', 'rejected'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setExpStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold capitalize cursor-pointer ${
                      expStatusFilter === st
                        ? 'bg-[#087C46] text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
                {expenses.filter((ex) => expStatusFilter === 'all' || (ex.status || 'paid') === expStatusFilter).length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">No expenses found for this filter.</div>
                ) : (
                  expenses
                    .filter((ex) => expStatusFilter === 'all' || (ex.status || 'paid') === expStatusFilter)
                    .map((ex) => {
                      const st = ex.status || 'paid';
                      return (
                        <div key={ex.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-slate-900">{ex.category}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded-xl text-[10px] font-bold uppercase ${
                                  st === 'paid'
                                    ? 'bg-emerald-100 text-[#087C46]'
                                    : st === 'approved'
                                      ? 'bg-blue-100 text-blue-700'
                                      : st === 'rejected'
                                        ? 'bg-red-100 text-red-700'
                                        : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {st}
                              </span>
                              {ex.isRecurring && (
                                <span className="px-1.5 py-0.5 rounded-xl bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                  {ex.frequency || 'monthly'}
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500 mt-0.5">
                              {ex.voucherNumber ? `#${ex.voucherNumber} · ` : ''}
                              {formatDate(ex.date)} · Via {ex.paymentAccountName}
                              {ex.department ? ` · Dept: ${ex.department}` : ''}
                              {ex.employeeName ? ` · By: ${ex.employeeName}` : ''}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num font-bold text-red-600">
                              {formatCurrency(ex.amount, currency)}
                            </span>
                            {can('approveInvoices') && st === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleExpenseStatusChange(ex, 'approved')}
                                  className="px-2 py-1 bg-blue-50 border border-blue-200 text-blue-700 rounded-xl text-[11px] font-semibold cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleExpenseStatusChange(ex, 'rejected')}
                                  className="px-2 py-1 bg-red-50 border border-red-200 text-red-600 rounded-xl text-[11px] font-semibold cursor-pointer"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                            {(can('manageExpenses') || can('approveInvoices')) &&
                              (st === 'pending' || st === 'approved') && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleExpenseStatusChange(ex, 'paid')}
                                  className="px-2 py-1 bg-[#087C46] text-white rounded-xl text-[11px] font-semibold cursor-pointer"
                                >
                                  Pay &amp; Post
                                </button>
                              )}
                            {can('manageExpenses') && can('deleteInvoices') && (
                              <button
                                type="button"
                                onClick={() => void confirmAndDelete(() => deleteExpenseRecord(activeBusinessId, ex))}
                                className="text-red-600 p-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                )}
              </div>
            </div>
          )}

          {opsSubTab === 'taxProfiles' && (
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-4">
              {can('manageBusiness') && (
                <form onSubmit={handleAddTaxProfile} className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
                  <input
                    type="text"
                    required
                    value={tpName}
                    onChange={(e) => setTpName(e.target.value)}
                    placeholder="Profile Name (e.g. UAE VAT)"
                    className="sm:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <input
                    type="text"
                    value={tpCountry}
                    onChange={(e) => setTpCountry(e.target.value)}
                    placeholder="Country"
                    className="border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <input
                    type="text"
                    value={tpRegNo}
                    onChange={(e) => setTpRegNo(e.target.value)}
                    placeholder="TRN / NTN / VAT #"
                    className="border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="bg-[#087C46] text-white rounded-xl px-3 py-2 font-bold cursor-pointer"
                  >
                    + Add Tax Profile
                  </button>
                </form>
              )}
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
                {taxProfiles.map((tp) => (
                  <div key={tp.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-slate-900">{tp.profileName}</span>
                      <span className="text-slate-500 ml-2">
                        {tp.country} · {tp.taxSystem}{' '}
                        {tp.registrationNumber ? `· Reg: ${tp.registrationNumber}` : ''}
                      </span>
                    </div>
                    {can('manageBusiness') && (
                      <button
                        type="button"
                        onClick={() => void confirmAndDelete(() => deleteTaxProfile(activeBusinessId, tp.id))}
                        className="text-red-600 p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. BACKUP, MIGRATION & SECURITY */}
      {tab === 'security' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#17251D] flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-[#087C46]" /> Safe Data Backup &amp; Non-Destructive Migration
                </h3>
                <p className="text-xs text-slate-500">
                  All existing accounts, invoices, inventory, and ledgers are preserved untouched.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={migLoading}
                  onClick={() => void handleAnalyzeMigration()}
                  className="px-3 py-1.5 border border-slate-300 bg-white text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Check Migration Status
                </button>
                {can('exportBackup') && (
                  <button
                    type="button"
                    disabled={migLoading}
                    onClick={() => void handleDownloadBackup()}
                    className="px-3 py-1.5 bg-blue-600 text-white rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Full JSON Backup
                  </button>
                )}
                {can('manageBusiness') && can('exportBackup') && (
                  <label className="px-3 py-1.5 border border-emerald-300 bg-emerald-50 text-[#087C46] rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> Restore from JSON Backup
                    <input
                      type="file"
                      accept="application/json,.json"
                      disabled={migLoading}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleRestoreBackup(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
                {can('exportBackup') && (
                  <button
                    type="button"
                    disabled={migLoading}
                    onClick={() => void handleRunMigration()}
                    className="px-3 py-1.5 bg-[#087C46] text-white rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Run Safe Upgrade Migration
                  </button>
                )}
              </div>
            </div>

            {restoreSummary && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs space-y-1">
                <div className="font-bold text-[#087C46]">
                  Non-Destructive Restore Complete: {restoreSummary.restoredCount} restored,{' '}
                  {restoreSummary.skippedCount} existing skipped
                </div>
                {Object.keys(restoreSummary.countsByCollection).length > 0 && (
                  <div className="text-slate-600">
                    {Object.entries(restoreSummary.countsByCollection).map(([k, v], i) => (
                      <React.Fragment key={k}>
                        {i > 0 && ' · '}
                        <span>{`${restoreLabel(k, business?.language === 'ur')}: ${v}`}</span>
                      </React.Fragment>
                    ))}
                  </div>
                )}
                {restoreSummary.notRestored.length > 0 && (
                  <div className="text-amber-800" dir={business?.language === 'ur' ? 'rtl' : 'ltr'}>
                    <div className="font-bold">{business?.language === 'ur' ? 'بحال نہیں ہوئے' : 'Not restored'}</div>
                    {restoreSummary.notRestored.map((item) => (
                      <div key={`${item.name}-${item.reason}`}>{notRestoredLine(item, business?.language === 'ur')}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {migReport && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center gap-4">
                  <span>
                    Status:{' '}
                    <strong className={migReport.alreadyMigrated ? 'text-[#087C46]' : 'text-amber-700'}>
                      {migReport.alreadyMigrated
                        ? 'Schema v2 Multi-Business Ready'
                        : 'Pending Legacy Backfill'}
                    </strong>
                  </span>
                  <span>
                    Total Existing Records: <strong className="font-mono-num">{migReport.totalExistingRecords}</strong>
                  </span>
                  {migReport.lastBackupAt && (
                    <span>Last Backup: {migReport.lastBackupAt.slice(0, 16).replace('T', ' ')}</span>
                  )}
                </div>
                {Object.keys(migReport.recordsToBackfill).length > 0 && (
                  <div className="text-slate-600">
                    Collections pending <code className="font-mono">businessId</code> stamp:{' '}
                    {Object.entries(migReport.recordsToBackfill)
                      .map(([k, v]) => `${k} (${v})`)
                      .join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Security & App Check Card */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-2 text-xs">
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-[#087C46]" /> Firebase Security &amp; App Check Posture
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-600">
              <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                <div>Project ID: <strong className="font-mono-num">{appCheck.projectId}</strong></div>
                <div>Storage Bucket: <strong className="font-mono-num">{appCheck.storageBucket}</strong></div>
              </div>
              <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                <div>
                  App Check Status:{' '}
                  <strong className={appCheck.enabled ? 'text-[#087C46]' : 'text-amber-700'}>
                    {appCheck.enabled ? 'Active (reCAPTCHA v3)' : 'Optional Site Key Not Set'}
                  </strong>
                </div>
                <div>RBAC Isolation: <strong>Tenant-scoped Firestore &amp; Storage Rules</strong></div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CREATE BUSINESS MODAL */}
      {createBizOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <BackCloses close={() => setCreateBizOpen(false)} />
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm w-full max-w-md overflow-hidden shadow-xl">
            <PopupHeader title="Create New Business" onClose={() => setCreateBizOpen(false)} />
            <form onSubmit={handleCreateBusiness} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Business Name *</label>
                <input
                  type="text"
                  required
                  value={newBizName}
                  onChange={(e) => setNewBizName(e.target.value)}
                  placeholder="e.g. Al-Noor Trading LLC"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Country</label>
                  <select
                    value={newBizCountry}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewBizCountry(val);
                      const preset = COUNTRIES.find((c) => c.name === val);
                      if (preset) {
                        setNewBizCurrency(preset.currency);
                        setNewBizTz(preset.tz);
                      }
                    }}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 bg-white"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Currency</label>
                  <select
                    value={newBizCurrency}
                    onChange={(e) => setNewBizCurrency(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 bg-white font-mono-num"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={newBizCity}
                    onChange={(e) => setNewBizCity(e.target.value)}
                    placeholder="Dubai / Karachi / London"
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tax ID (NTN / VAT / EIN)</label>
                  <input
                    type="text"
                    value={newBizNtn}
                    onChange={(e) => setNewBizNtn(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Business Address</label>
                <input
                  type="text"
                  value={newBizAddress}
                  onChange={(e) => setNewBizAddress(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl px-2.5 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateBizOpen(false)}
                  className="px-3.5 py-2 border border-slate-300 rounded-xl font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 bg-[#087C46] text-white rounded-xl font-bold cursor-pointer"
                >
                  {busy ? 'Creating...' : 'Create Business'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT MEMBER ROLE MODAL */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <BackCloses close={() => setEditingMember(null)} />
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm w-full max-w-lg overflow-hidden shadow-xl">
            <PopupHeader title={`Edit Role — ${editingMember.displayName}`} onClose={() => setEditingMember(null)} />
            <form onSubmit={handleUpdateMember} className="p-4 space-y-3 text-xs max-h-[82vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Role</label>
                  <select
                    value={editRole}
                    onChange={(e) => {
                      const r = e.target.value as BusinessRole;
                      setEditRole(r);
                      setEditPerms({ ...ROLE_PERMISSION_PRESETS[r] });
                    }}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 bg-white"
                  >
                    {BUSINESS_ROLES.filter((r) => r !== 'Owner').map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as 'active' | 'suspended')}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
              </div>
              {editRole === 'Custom Role' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Custom Role Name</label>
                  <input
                    type="text"
                    value={editCustomName}
                    onChange={(e) => setEditCustomName(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5"
                  />
                </div>
              )}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {ALL_PERMISSION_KEYS.map((key) => (
                  <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editPerms[key]}
                      onChange={(e) =>
                        setEditPerms((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="accent-[#087C46]"
                    />
                    <span>{PERMISSION_LABELS[key]}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="px-3.5 py-2 border border-slate-300 rounded-xl font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 bg-[#087C46] text-white rounded-xl font-bold cursor-pointer"
                >
                  Save Role Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
