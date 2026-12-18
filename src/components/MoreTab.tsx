import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DateField } from './DateField';
import { confirmAndDelete, confirmDelete } from '../lib/confirmDelete';
import {
  Building2,
  CreditCard,
  ChevronLeft,
  ChevronRight,
  DatabaseBackup,
  Download,
  MessagesSquare,
  MessageSquare,
  Monitor,
  Package,
  Settings,
  FileText,
  Globe,
  Hash,
  History,
  ImagePlus,
  Lock,
  LogOut,
  Percent,
  Plus,
  Check,
  Fingerprint,
  ShieldCheck,
  Stamp,
  Trash2,
  Wallet,
  CalendarClock,
  Users,
  Boxes,
} from 'lucide-react';
import { SignInMethodsPanel } from './SignInMethodsPanel';
import { ImportDataPanel } from './ImportDataPanel';
import { HelpPanel } from './HelpPanel';
import { showTour, tourAgainLabel } from './AppTour';
import { PrivacyLink } from './PrivacyLink';
import { SubscriptionPanel } from './SubscriptionPanel';
import { isPlayApp } from '../lib/appMode';
import { useAccess } from '../lib/useAccess';
import { LANGUAGES, normalizeLanguage } from '../lib/languages';
import { AppLockSettings } from './AppLockSettings';
import { MiscSettings } from './MiscSettings';
import { InstallAppButton } from './InstallAppButton';
import { DropboxBackupPanel } from './DropboxBackupPanel';
import { ResetEntriesPanel } from './ResetEntriesPanel';
import { DeleteAccountPanel } from './DeleteAccountPanel';
import { StockInFixPanel } from './StockInFixPanel';
import { useBook } from '../context/BookContext';
import { downloadBackupFile } from '../lib/backupDownload';
import { TabHeader } from './TabHeader';
import { formatCurrency } from '../lib/accountingEngine';
import {
  BRANDING_PULLED,
  compressImageFileToDataUrl,
  getBusinessLogo,
  getBusinessStamp,
  getSignatoryName,
  setBusinessLogo,
  setBusinessStamp,
  setSignatoryName,
} from '../lib/brandingStorage';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import {
  DEFAULT_PREFIXES,
  DEFAULT_SEQUENCES,
  closeFinancialYear,
  deleteTaxRate,
  installTaxRatePresetBatch,
  saveTaxRate,
  updateBusinessProfile,
} from '../services/firestoreService';
import {
  ALL_NUMBERING_KEYS,
  ExchangeRateEntry,
  AppLanguage,
  NumberingDocKey,
  TaxRate,
  round2,
  todayISO,
} from '../types/accounting';
import { BudgetsPanel } from './BudgetsPanel';
import { InstallmentsPanel } from './InstallmentsPanel';
import { PayrollPanel } from './PayrollPanel';
import { PieceWorkPanel } from './PieceWorkPanel';
import { takeMoreSectionRequest } from '../lib/moreSectionRequest';
import { BusinessSecurityPanel, SecurityPanelSection } from './BusinessSecurityPanel';
import { pageInUrl, useSubPage } from '../lib/useSubPage';
import { NumericInput } from './NumericInput';

export type MoreSection =
  | 'menu'
  | 'settings'
  | 'business'
  | 'numbering'
  | 'workspace'
  | 'audit'
  | 'backup'
  | 'signin'
  | 'taxes'
  | 'desktop'
  | 'misc'
  | 'budgets'
  | 'installments'
  | 'payroll'
  | 'pieceWork'
  | 'subscription'
  | 'language'
  | 'lock'
  | 'help';

/** A section, or a tab inside one. */
type MorePage = MoreSection | `workspace:${Exclude<SecurityPanelSection, 'businesses'>}` | 'subscription:about';

/** Where the Back button of each page leads. */
const SECTION_PARENT: Record<MoreSection, MoreSection> = {
  menu: 'menu',
  settings: 'menu',
  taxes: 'menu',
  desktop: 'menu',
  help: 'menu',
  subscription: 'menu',
  language: 'menu',
  lock: 'settings',
  business: 'settings',
  numbering: 'settings',
  workspace: 'settings',
  audit: 'settings',
  backup: 'settings',
  signin: 'settings',
  misc: 'settings',
  budgets: 'settings',
  installments: 'menu',
  payroll: 'menu',
  pieceWork: 'menu',
};

type MoreRow = { label: string; icon: React.ReactNode; color: string; badge?: number; onClick: () => void };

const MoreList: React.FC<{ rows: MoreRow[] }> = ({ rows }) => (
  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
    {rows.map((item) => (
      <button
        key={item.label}
        type="button"
        onClick={item.onClick}
        className="w-full flex items-center gap-3.5 ps-3.5 text-start hover:bg-slate-50 cursor-pointer"
      >
        <span className={`w-11 h-11 rounded-2xl text-white flex items-center justify-center shrink-0 ${item.color}`}>
          {item.icon}
        </span>
        <span className="flex-1 min-w-0 min-h-[64px] pe-3 flex items-center justify-between gap-2 border-b border-slate-100">
          <span className="text-base font-semibold text-slate-900">{item.label}</span>
          <span className="flex items-center gap-2">
            {item.badge ? (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-900 text-[10px] font-bold">
                {item.badge}
              </span>
            ) : null}
            <ChevronRight className="w-5 h-5 text-slate-400 rtl:rotate-180" />
          </span>
        </span>
      </button>
    ))}
  </div>
);

const REGIONAL_TAX_PRESETS: Array<{
  region: string;
  items: Array<{ name: string; rate: number; taxType: TaxRate['taxType'] }>;
}> = [
  {
    region: 'Pakistan (FBR / Provincial)',
    items: [
      { name: 'FBR Standard GST (18%)', rate: 18, taxType: 'GST' },
      { name: 'FBR Reduced GST (5%)', rate: 5, taxType: 'GST' },
      { name: 'Federal Excise Duty (1%)', rate: 1, taxType: 'FED' },
      { name: 'Withholding Tax WHT (4%)', rate: 4, taxType: 'WHT' },
      { name: 'Provincial Services PST (16%)', rate: 16, taxType: 'PST' },
    ],
  },
  {
    region: 'UAE (FTA VAT)',
    items: [
      { name: 'UAE Standard VAT (5%)', rate: 5, taxType: 'VAT' },
      { name: 'UAE Zero-Rated VAT (0%)', rate: 0, taxType: 'Zero-Rated' },
    ],
  },
  {
    region: 'Saudi Arabia (ZATCA VAT)',
    items: [
      { name: 'KSA Standard VAT (15%)', rate: 15, taxType: 'VAT' },
      { name: 'KSA Zero-Rated VAT (0%)', rate: 0, taxType: 'Zero-Rated' },
    ],
  },
  {
    region: 'United Kingdom (HMRC VAT)',
    items: [
      { name: 'UK Standard VAT (20%)', rate: 20, taxType: 'VAT' },
      { name: 'UK Reduced VAT (5%)', rate: 5, taxType: 'VAT' },
    ],
  },
  {
    region: 'United States / Canada / Australia',
    items: [
      { name: 'US State Sales Tax (8.25%)', rate: 8.25, taxType: 'State' },
      { name: 'Canada Federal GST (5%)', rate: 5, taxType: 'GST' },
      { name: 'Canada Ontario HST (13%)', rate: 13, taxType: 'HST' },
      { name: 'Australia GST (10%)', rate: 10, taxType: 'GST' },
    ],
  },
  {
    region: 'Universal Zero-Rated & Exempt',
    items: [
      { name: 'Zero-Rated Supply (0%)', rate: 0, taxType: 'Zero-Rated' },
      { name: 'Tax Exempt (0%)', rate: 0, taxType: 'Exempt' },
    ],
  },
];

export const MoreTab: React.FC<{ initialSection?: MoreSection }> = ({ initialSection }) => {
  const { user, activeBusinessId, can, pendingInvites, business, accounts, journalEntries, taxRates, auditLogs, auditLogsLoaded, loadAuditLogs, logout, t, setActiveTab } =
    useBook();

  const moreAccess = useAccess(user);
  // The open page is part of the address (/more/settings/backup). A page may carry a tab, as in "workspace:team".
  const [requested] = useState(() => takeMoreSectionRequest() as MoreSection | null);
  const [page, setSection] = useSubPage<MorePage>('more', 'menu', {
    start: () => requested || (pageInUrl('more') as MorePage) || initialSection || (pendingInvites.length > 0 ? 'workspace' : 'menu'),
    // Pages whose row is hidden from this person are not opened by their address either.
    fallbackFor: (p) => {
      if (p === requested) return null;
      if ((p === 'payroll' || p === 'pieceWork') && !can('manageExpenses')) return 'menu';
      return p === 'audit' && !can('viewAuditLogs') ? 'settings' : null;
    },
  });
  const [section, sectionTab] = page.split(':') as [MoreSection, string | undefined];
  useEffect(() => {
    if (section === 'audit') loadAuditLogs();
  }, [section, loadAuditLogs]);

  // Business form state
  const [businessName, setBusinessName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [ntn, setNtn] = useState('');
  const [strn, setStrn] = useState('');
  const [currency, setCurrency] = useState('PKR');
  const [language, setLanguage] = useState<AppLanguage>('en');
  const [dateFormat, setDateFormat] = useState<'YYYY-MM-DD' | 'DD-MM-YYYY' | 'MM/DD/YYYY'>('DD-MM-YYYY');
  const [numberFormatLocale, setNumberFormatLocale] = useState('en-US');
  const [amountDecimals, setAmountDecimals] = useState<0 | 1 | 2>(2);
  const [currencySymbol, setCurrencySymbol] = useState('');
  const [stockMethod, setStockMethod] = useState<'weighted_avg' | 'fifo'>('weighted_avg');
  const [exchangeRates, setExchangeRates] = useState<ExchangeRateEntry[]>([]);
  const [newFxCurrency, setNewFxCurrency] = useState('USD');
  const [newFxRate, setNewFxRate] = useState('278');
  const [fyStart, setFyStart] = useState('');
  const [fyEnd, setFyEnd] = useState('');
  const [invoiceFooter, setInvoiceFooter] = useState('');
  const [logoPreview, setLogoPreview] = useState('');
  const [stampPreview, setStampPreview] = useState('');
  const [signatoryInput, setSignatoryInput] = useState('');
  const [savingBiz, setSavingBiz] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const [website, setWebsite] = useState('');
  const [country, setCountry] = useState('Pakistan');
  const [defaultTerms, setDefaultTerms] = useState('');
  const [bankDetails, setBankDetails] = useState('');
  const [enableYearPrefix, setEnableYearPrefix] = useState(false);

  // Financial Year Closing state
  const [closingDate, setClosingDate] = useState(todayISO());
  const [closingEquityId, setClosingEquityId] = useState('');
  const [closingBusy, setClosingBusy] = useState(false);

  // Numbering state
  const [prefixes, setPrefixes] = useState<Record<string, string>>({ ...DEFAULT_PREFIXES });
  const [sequences, setSequences] = useState<Record<string, number>>({ ...DEFAULT_SEQUENCES });

  // New Tax Rate form
  const [taxName, setTaxName] = useState('');
  const [taxRateVal, setTaxRateVal] = useState('');
  const [taxType, setTaxType] = useState<TaxRate['taxType']>('GST');
  const [taxBusy, setTaxBusy] = useState(false);

  const capitalAccounts = useMemo(
    () => accounts.filter((a) => a.category === 'Capital Accounts'),
    [accounts]
  );

  const estimatedClosingNetProfit = useMemo(() => {
    let credits = 0;
    let debits = 0;
    for (const acc of accounts) {
      if (acc.category !== 'Income Accounts' && acc.category !== 'Expense Accounts') continue;
      let signed = acc.openingType === 'Dr' ? acc.openingBalance : -acc.openingBalance;
      for (const e of journalEntries) {
        if (e.accountId === acc.id && e.date <= closingDate) {
          signed = round2(signed + (Number(e.debit) || 0) - (Number(e.credit) || 0));
        }
      }
      if (signed < 0) credits = round2(credits + Math.abs(signed));
      else debits = round2(debits + signed);
    }
    return round2(credits - debits);
  }, [accounts, journalEntries, closingDate]);

  // The business record also changes by itself (another device, a new voucher number). A field the person has
  // edited is left as typed; the others follow the record.
  const loadedForm = useRef<{ key: string; values: Record<string, unknown> } | null>(null);
  useEffect(() => {
    if (!business) return;
    const values = {
      businessName: business.businessName || '',
      ownerName: business.ownerName || '',
      phone: business.phone || '',
      address: business.address || '',
      city: business.city || '',
      ntn: business.ntn || '',
      strn: business.strn || '',
      currency: business.currency || 'PKR',
      language: business.language || 'en',
      dateFormat: business.dateFormat || 'DD-MM-YYYY',
      numberFormatLocale: business.numberFormatLocale || 'en-US',
      amountDecimals: (business.amountDecimals === 0 || business.amountDecimals === 1 ? business.amountDecimals : 2) as 0 | 1 | 2,
      currencySymbol: business.currencySymbol || '',
      stockMethod: (business.inventoryValuationMethod === 'fifo' ? 'fifo' : 'weighted_avg') as 'weighted_avg' | 'fifo',
      exchangeRates: business.exchangeRates || [],
      fyStart: business.financialYearStart || '',
      fyEnd: business.financialYearEnd || '',
      invoiceFooter: business.invoiceFooter || '',
      website: business.website || '',
      country: business.country || 'Pakistan',
      defaultTerms: business.defaultTerms || '',
      bankDetails: business.bankDetails || '',
      enableYearPrefix: Boolean(business.enableYearPrefix),
      signatory: activeBusinessId ? getSignatoryName(activeBusinessId, business.ownerName || '') : '',
      prefixes: { ...DEFAULT_PREFIXES, ...(business.prefixes || {}) } as Record<string, string>,
      sequences: { ...DEFAULT_SEQUENCES, ...(business.sequences || {}) } as Record<string, number>,
    };
    const key = `${activeBusinessId}|${business.businessId || ''}`;
    const before = loadedForm.current?.key === key ? (loadedForm.current.values as typeof values) : null;
    loadedForm.current = { key, values };
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const follow = <K extends keyof typeof values>(name: K, set: React.Dispatch<React.SetStateAction<(typeof values)[K]>>) =>
      set((typed) => (!before || same(typed, before[name]) ? values[name] : typed));
    // Numbering is followed one box at a time, so an edited prefix does not freeze the other counters.
    const followEach = <V,>(next: Record<string, V>, old: Record<string, V> | undefined, set: React.Dispatch<React.SetStateAction<Record<string, V>>>) =>
      set((typed) => {
        if (!old) return next;
        const merged = { ...next };
        for (const k of Object.keys(typed)) if (!same(typed[k], old[k])) merged[k] = typed[k];
        return merged;
      });
    follow('businessName', setBusinessName);
    follow('ownerName', setOwnerName);
    follow('phone', setPhone);
    follow('address', setAddress);
    follow('city', setCity);
    follow('ntn', setNtn);
    follow('strn', setStrn);
    follow('currency', setCurrency);
    follow('language', setLanguage);
    follow('dateFormat', setDateFormat);
    follow('numberFormatLocale', setNumberFormatLocale);
    follow('amountDecimals', setAmountDecimals);
    follow('currencySymbol', setCurrencySymbol);
    follow('stockMethod', setStockMethod);
    follow('exchangeRates', setExchangeRates);
    follow('fyStart', setFyStart);
    follow('fyEnd', setFyEnd);
    follow('invoiceFooter', setInvoiceFooter);
    follow('website', setWebsite);
    follow('country', setCountry);
    follow('defaultTerms', setDefaultTerms);
    follow('bankDetails', setBankDetails);
    follow('enableYearPrefix', setEnableYearPrefix);
    follow('signatory', setSignatoryInput);
    followEach(values.prefixes, before?.prefixes, setPrefixes);
    followEach(values.sequences, before?.sequences, setSequences);
    if (values.fyEnd && values.fyEnd <= todayISO() && values.fyEnd !== before?.fyEnd) setClosingDate(values.fyEnd);
    if (activeBusinessId) {
      setLogoPreview(getBusinessLogo(activeBusinessId));
      setStampPreview(getBusinessStamp(activeBusinessId));
    }
  }, [business, activeBusinessId]);

  // A logo, stamp or signatory name changed on another device has arrived.
  useEffect(() => {
    if (!activeBusinessId) return;
    const show = () => {
      setLogoPreview(getBusinessLogo(activeBusinessId));
      setStampPreview(getBusinessStamp(activeBusinessId));
      const loaded = loadedForm.current?.values as { signatory: string } | undefined;
      if (!loaded) return;
      const before = loaded.signatory;
      const name = getSignatoryName(activeBusinessId, business?.ownerName || '');
      loaded.signatory = name;
      setSignatoryInput((typed) => (typed === before ? name : typed));
    };
    window.addEventListener(BRANDING_PULLED, show);
    return () => window.removeEventListener(BRANDING_PULLED, show);
  }, [activeBusinessId, business?.ownerName]);

  // The Change Language page: pick, then Save.
  const [pickedLang, setPickedLang] = useState<AppLanguage>('en');
  const [langMsg, setLangMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [langBusy, setLangBusy] = useState(false);
  useEffect(() => {
    setPickedLang(normalizeLanguage(business?.language));
  }, [business?.language]);
  const saveLanguage = async () => {
    if (!activeBusinessId || !can('manageBusiness')) return;
    setLangBusy(true);
    setLangMsg(null);
    try {
      await updateBusinessProfile(activeBusinessId, { language: pickedLang });
      setLangMsg({ ok: true, text: 'Language saved.' });
    } catch (err) {
      setLangMsg({ ok: false, text: getFriendlyErrorMessage(err, 'Could not save the language. Check your internet and try again.') });
    } finally {
      setLangBusy(false);
    }
  };

  const showNotice = (msg: string) => {
    setErrorNotice(null);
    setSavedNotice(msg);
    setTimeout(() => setSavedNotice(null), 3500);
  };

  const handleSaveBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !can('manageBusiness')) return;
    setSavingBiz(true);
    setErrorNotice(null);
    try {
      // Only a name typed here is saved, so an untouched box never replaces a newer one from another device.
      const loadedSignatory = (loadedForm.current?.values as { signatory?: string } | undefined)?.signatory;
      if (signatoryInput !== loadedSignatory) setSignatoryName(activeBusinessId, signatoryInput.trim());
      await updateBusinessProfile(activeBusinessId, {
        businessName,
        ownerName,
        phone,
        website,
        address,
        city,
        country,
        ntn,
        strn,
        currency,
        language,
        dateFormat,
        numberFormatLocale,
        amountDecimals,
        currencySymbol: currencySymbol.trim(),
        inventoryValuationMethod: stockMethod,
        exchangeRates,
        financialYearStart: fyStart,
        financialYearEnd: fyEnd,
        invoiceFooter,
        defaultTerms,
        bankDetails,
      });
      showNotice('Business settings & localization preferences saved.');
    } catch (err) {
      setErrorNotice(getFriendlyErrorMessage(err, 'Failed to save business settings.'));
    } finally {
      setSavingBiz(false);
    }
  };

  const handleCloseFinancialYear = async () => {
    if (!activeBusinessId || !business || !can('manageBusiness')) return;
    const equityAcc =
      capitalAccounts.find((a) => a.id === closingEquityId) || capitalAccounts[0];
    if (!equityAcc) {
      setErrorNotice('Create a Capital / Retained Earnings account first to transfer Net Profit/Loss.');
      return;
    }
    if (!closingDate || closingDate > todayISO()) {
      setErrorNotice('The closing date cannot be in the future.');
      return;
    }
    const sure = await confirmDelete(
      `Close the books through ${closingDate}? Entries on or before this date can no longer be added, cancelled or deleted.`
    );
    if (!sure) return;
    setClosingBusy(true);
    setErrorNotice(null);
    try {
      const res = await closeFinancialYear(activeBusinessId, {
        closingDate,
        equityAccount: equityAcc,
        accounts,
        journalEntries,
        business,
      });
      showNotice(
        `Financial year closed through ${closingDate} (${res.closingVoucherNumber}).`
      );
    } catch (err) {
      setErrorNotice(getFriendlyErrorMessage(err, 'Failed to close financial year.'));
    } finally {
      setClosingBusy(false);
    }
  };

  const handleInstallTaxPreset = async (
    items: Array<{ name: string; rate: number; taxType: TaxRate['taxType'] }>,
    regionLabel: string
  ) => {
    if (!activeBusinessId || !can('manageBusiness')) return;
    setTaxBusy(true);
    setErrorNotice(null);
    try {
      const count = await installTaxRatePresetBatch(activeBusinessId, items, taxRates);
      showNotice(
        count > 0
          ? `Installed ${count} ${regionLabel} tax rate templates.`
          : `All ${regionLabel} tax rates already exist.`
      );
    } catch (err) {
      setErrorNotice(getFriendlyErrorMessage(err, 'Failed to install tax rate presets.'));
    } finally {
      setTaxBusy(false);
    }
  };

  const handleSaveNumbering = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !can('manageBusiness')) return;
    setSavingBiz(true);
    setErrorNotice(null);
    try {
      const normalizedSequences: Record<string, number> = {};
      for (const [k, v] of Object.entries(sequences)) {
        normalizedSequences[k] = Math.max(1, Math.floor(Number(v) || 1));
      }
      await updateBusinessProfile(activeBusinessId, {
        prefixes,
        sequences: normalizedSequences,
        enableYearPrefix,
      });
      setSequences(normalizedSequences);
      showNotice('Invoice numbering settings saved.');
    } catch (err) {
      setErrorNotice(getFriendlyErrorMessage(err, 'Failed to save numbering.'));
    } finally {
      setSavingBiz(false);
    }
  };

  const handleAddTax = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !taxName.trim() || !can('manageBusiness')) return;
    setErrorNotice(null);
    try {
      await saveTaxRate(activeBusinessId, {
        name: taxName.trim(),
        rate: Number(taxRateVal) || 0,
        taxType,
        isActive: true,
      });
      setTaxName('');
      setTaxRateVal('');
    } catch (err) {
      setErrorNotice(getFriendlyErrorMessage(err, 'Could not save the tax rate. Please try again.'));
    }
  };

  const toggleTaxRate = async (tr: TaxRate) => {
    if (!activeBusinessId || !can('manageBusiness')) return;
    setErrorNotice(null);
    try {
      await saveTaxRate(activeBusinessId, { id: tr.id, name: tr.name, rate: tr.rate, taxType: tr.taxType, isActive: !tr.isActive });
    } catch (err) {
      setErrorNotice(getFriendlyErrorMessage(err, 'Could not save the tax rate. Please try again.'));
    }
  };

  // One tap from the More menu: the same full copy as Backup & Data > Download backup.
  const [downloading, setDownloading] = useState(false);
  const downloadMyData = async () => {
    if (!user || !activeBusinessId || downloading) return;
    setDownloading(true);
    setErrorNotice(null);
    try {
      showNotice(`Backup downloaded: ${await downloadBackupFile(user, activeBusinessId, 'Downloaded backup')}`);
    } catch (err) {
      setErrorNotice(getFriendlyErrorMessage(err, 'Backup failed. Check your internet and try again.'));
    } finally {
      setDownloading(false);
    }
  };

  const ur = business?.language === 'ur';
  const sectionTitle: Record<MoreSection, string> = {
    menu: t.tabs.more,
    settings: ur ? 'سیٹنگز' : 'Settings',
    business: ur ? 'کاروبار کی سیٹنگز' : 'Business Settings',
    numbering: ur ? 'انوائس نمبرنگ' : 'Invoice Numbering',
    workspace: ur ? 'کاروبار، ٹیم اور سیکیورٹی' : 'Multi-Business, Team & Security',
    audit: ur ? 'تبدیلیوں کی تاریخ' : 'Audit History',
    backup: ur ? 'بیک اپ اور ڈیٹا' : 'Backup & Data',
    signin: ur ? 'سائن ان کے طریقے' : 'Sign-in Methods',
    taxes: ur ? 'ٹیکس' : 'Taxes',
    desktop: ur ? 'ڈیسک ٹاپ ورژن' : 'Desktop Version',
    misc: ur ? 'متفرق (پیغامات)' : 'Miscellaneous (Messages)',
    budgets: ur ? 'خرچ کی حدیں (بجٹ)' : 'Spending Limits (Budget)',
    installments: ur ? 'قسطیں' : 'Instalments (Qist)',
    payroll: ur ? 'عملے کی تنخواہ' : 'Staff Payroll',
    pieceWork: ur ? 'پیس ورک' : 'Piece Work',
    help: ur ? 'سوالات، مدد اور رازداری' : 'FAQ, Help & Privacy',
    subscription: isPlayApp() ? (ur ? 'سبسکرپشن' : 'Subscription') : ur ? 'سبسکرپشن خریدیں' : 'Buy Subscription',
    // Shown in a few scripts so a person who is stuck in another language can still find it.
    lock: ur ? 'ایپ لاک (پن)' : 'App Lock (PIN)',
    language: ur ? 'زبان تبدیل کریں' : 'Change Language · زبان · 语言 · भाषा',
  };
  const row = (id: MoreSection, icon: React.ReactNode, color: string, badge = 0): MoreRow => ({
    label: sectionTitle[id],
    icon,
    color,
    badge,
    onClick: () => setSection(id),
  });
  const menuRows: MoreRow[] = [
    {
      label: t.tabs.inventory,
      icon: <Package className="w-5 h-5" />,
      color: 'bg-[#6EDC82]',
      onClick: () => setActiveTab('inventory'),
    },
    row('installments', <CalendarClock className="w-5 h-5" />, 'bg-[#34C759]'),
    ...(can('manageExpenses') ? [row('payroll', <Users className="w-5 h-5" />, 'bg-[#5AC8FA]'), row('pieceWork', <Boxes className="w-5 h-5" />, 'bg-[#FF9500]')] : []),
    row('taxes', <Percent className="w-5 h-5" />, 'bg-[#007AFF]'),
    row('language', <Globe className="w-5 h-5" />, 'bg-[#5856D6]'),
    row('settings', <Settings className="w-5 h-5" />, 'bg-[#8E8E93]', pendingInvites.length),
    ...(can('exportBackup')
      ? [{
          label: downloading
            ? ur ? 'فائل تیار ہو رہی ہے...' : 'Preparing your file...'
            : ur ? 'سارا ڈیٹا ڈاؤن لوڈ کریں' : 'Download All My Data',
          icon: <Download className="w-5 h-5" />,
          color: 'bg-[#007AFF]',
          onClick: () => void downloadMyData(),
        }]
      : []),
    row('desktop', <Monitor className="w-5 h-5" />, 'bg-[#FF2D55]'),
    ...(isPlayApp() ? [] : [row('subscription', <CreditCard className="w-5 h-5" />, 'bg-[#FF9500]')]),
    row('help', <MessagesSquare className="w-5 h-5" />, 'bg-[#34931C]'),
    {
      label: ur ? 'لاگ آؤٹ' : 'Log out',
      icon: <LogOut className="w-5 h-5 rtl:rotate-180" />,
      color: 'bg-slate-500',
      onClick: () => void logout(),
    },
  ];
  const settingsRows: MoreRow[] = [
    row('business', <Building2 className="w-5 h-5" />, 'bg-[#087C46]'),
    row('misc', <MessageSquare className="w-5 h-5" />, 'bg-[#087C46]'),
    row('budgets', <Wallet className="w-5 h-5" />, 'bg-[#FF3B30]'),
    row('numbering', <Hash className="w-5 h-5" />, 'bg-[#FF9500]'),
    row('workspace', <ShieldCheck className="w-5 h-5" />, 'bg-[#5856D6]', pendingInvites.length),
    row('backup', <DatabaseBackup className="w-5 h-5" />, 'bg-[#007AFF]'),
    row('lock', <Fingerprint className="w-5 h-5" />, 'bg-[#34C759]'),
    row('signin', <Lock className="w-5 h-5" />, 'bg-[#8E8E93]'),
    ...(can('viewAuditLogs') ? [row('audit', <History className="w-5 h-5" />, 'bg-[#AF52DE]')] : []),
  ];

  return (
    <div className="space-y-3 max-w-3xl mx-auto">
      {/* Payroll and piece work draw their own header, with their totals in it. */}
      {section !== 'payroll' && section !== 'pieceWork' && section !== 'installments' && (
        <TabHeader
          title={sectionTitle[section]}
          onBack={section === 'menu' ? undefined : () => setSection(SECTION_PARENT[section])}
          hero={
            section === 'menu' ? (
              <button
                type="button"
                onClick={() => setSection('subscription')}
                data-testid="more-account-card"
                className="w-full rounded-2xl bg-white/10 hover:bg-white/20 px-3 py-3 flex flex-wrap items-center gap-3 text-start cursor-pointer"
              >
                <span className="w-11 h-11 rounded-2xl bg-white text-[#087C46] text-lg font-bold flex items-center justify-center shrink-0">
                  {Array.from(business?.businessName || 'H')[0]?.toUpperCase()}
                </span>
                <span className="flex-1 min-w-0">
                  <span dir="auto" className="block text-sm font-bold truncate">{business?.businessName}</span>
                  <span className="block text-[11px] text-emerald-100 truncate">{user?.email}</span>
                </span>
                <span
                  className={`shrink-0 text-[11px] font-semibold px-2 py-1 rounded-full ${
                    moreAccess.reason === 'trial' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-[#087C46]'
                  }`}
                >
                  {moreAccess.reason === 'trial'
                    ? `Free trial: ${moreAccess.daysLeft} day${moreAccess.daysLeft > 1 ? 's' : ''} left`
                    : moreAccess.reason === 'paid'
                      ? `Subscribed until ${moreAccess.paidUntil}`
                      : 'Full access'}
                </span>
              </button>
            ) : null
          }
        />
      )}
      {section === 'menu' && <MoreList rows={menuRows} />}

      {section === 'language' && (
        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100" data-testid="language-list">
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              data-no-translate
              disabled={!can('manageBusiness')}
              onClick={() => {
                setPickedLang(l.code);
                setLangMsg(null);
              }}
              className="w-full min-h-[52px] px-4 py-3 flex items-center gap-3 text-start hover:bg-slate-50 cursor-pointer disabled:cursor-default"
            >
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-slate-900">{l.native}</span>
                {l.native !== l.english && <span className="block text-xs text-slate-500">{l.english}</span>}
              </span>
              {pickedLang === l.code && <Check className="w-5 h-5 text-[#087C46]" />}
            </button>
          ))}
        </div>
      )}
      {section === 'language' && (
        <div className="space-y-2">
          {langMsg && (
            <div className={`rounded-2xl px-3 py-2 text-sm font-semibold ${langMsg.ok ? 'bg-emerald-50 text-[#087C46]' : 'bg-red-50 text-red-700'}`}>{langMsg.text}</div>
          )}
          <button
            type="button"
            data-testid="language-save"
            onClick={() => void saveLanguage()}
            disabled={langBusy || !can('manageBusiness') || pickedLang === normalizeLanguage(business?.language)}
            className="w-full min-h-[48px] rounded-2xl bg-[#087C46] text-white text-sm font-bold disabled:opacity-50 cursor-pointer disabled:cursor-default"
          >
            {langBusy ? 'Saving...' : 'Save Language'}
          </button>
        </div>
      )}
      {section === 'lock' && user && <AppLockSettings uid={user.uid} />}
      {section === 'settings' && <MoreList rows={settingsRows} />}
      {section === 'misc' && <MiscSettings />}
      {section === 'budgets' && <BudgetsPanel />}
      {section === 'installments' && <InstallmentsPanel title={sectionTitle.installments} onBack={() => setSection(SECTION_PARENT.installments)} />}
      {section === 'payroll' && <PayrollPanel title={sectionTitle.payroll} onBack={() => setSection(SECTION_PARENT.payroll)} />}
      {section === 'pieceWork' && <PieceWorkPanel title={sectionTitle.pieceWork} onBack={() => setSection(SECTION_PARENT.pieceWork)} />}
      {section === 'business' && (
        <MoreList rows={[row('misc', <MessageSquare className="w-5 h-5" />, 'bg-[#087C46]')]} />
      )}

      {section === 'desktop' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-sm text-slate-700">
          <p>
            {ur
              ? 'لیپ ٹاپ یا کمپیوٹر کے براؤزر میں یہی پتہ کھولیں اور اسی اکاؤنٹ سے سائن ان کریں۔ آپ کا سارا ریکارڈ وہاں بھی نظر آئے گا۔'
              : 'Open this address in the browser of your laptop or computer and sign in with the same account. All your records are there too.'}
          </p>
          <p className="font-mono text-xs bg-slate-100 rounded-xl p-2 break-all" dir="ltr">
            {window.location.origin}
          </p>
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard
                .writeText(window.location.origin)
                .then(() => showNotice(ur ? 'لنک کاپی ہو گیا۔' : 'Link copied.'))
                .catch(() => setErrorNotice('Clipboard permission is unavailable in this browser.'))
            }
            className="min-h-[40px] px-4 rounded-xl bg-[#087C46] text-white text-xs font-bold cursor-pointer"
          >
            {ur ? 'لنک کاپی کریں' : 'Copy link'}
          </button>
          <InstallAppButton />
        </div>
      )}

      {section === 'workspace' && (
        <BusinessSecurityPanel
          section={(sectionTab as SecurityPanelSection | undefined) || 'businesses'}
          onSection={(tab) => setSection(tab === 'businesses' ? 'workspace' : `workspace:${tab}`)}
        />
      )}

      {savedNotice && (
        <div className="bg-emerald-50 border border-emerald-200 text-[#087C46] text-xs font-semibold px-4 py-2 rounded-xl">
          {savedNotice}
        </div>
      )}
      {errorNotice && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-2 rounded-xl">
          {errorNotice}
        </div>
      )}

      {/* BUSINESS & PAKISTAN SETTINGS */}
      {section === 'business' && (
        <form
          onSubmit={handleSaveBusiness}
          className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 text-sm"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Business Name *
              </label>
              <input
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Owner / Proprietor
              </label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Karachi / Lahore / Islamabad"
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                NTN (National Tax Number)
              </label>
              <input
                type="text"
                value={ntn}
                onChange={(e) => setNtn(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                STRN (Sales Tax Reg #)
              </label>
              <input
                type="text"
                value={strn}
                onChange={(e) => setStrn(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="entry-field">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Business Address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Currency</label>
              <input
                type="text"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono-num"
              />
            </div>
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Globe className="w-3.5 h-3.5" /> Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(normalizeLanguage(e.target.value))}
                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-sm bg-white"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.native}{l.native === l.english ? '' : ` (${l.english})`}
                  </option>
                ))}
              </select>
            </div>
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Financial Year Start
              </label>
              <DateField value={fyStart} onChange={setFyStart} aria-label="Financial Year Start" className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs" />
            </div>
            <div className="entry-field">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Financial Year End
              </label>
              <DateField value={fyEnd} onChange={setFyEnd} aria-label="Financial Year End" className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <FileText className="w-3.5 h-3.5" /> Invoice Footer Note
              </label>
              <input
                type="text"
                value={invoiceFooter}
                onChange={(e) => setInvoiceFooter(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Website / Country
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://example.com"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="Pakistan / UAE / UK"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Default Terms &amp; Conditions
              </label>
              <textarea
                rows={2}
                value={defaultTerms}
                onChange={(e) => setDefaultTerms(e.target.value)}
                placeholder="Standard invoice payment & return terms..."
                className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Bank / Payment Instructions
              </label>
              <textarea
                rows={2}
                value={bankDetails}
                onChange={(e) => setBankDetails(e.target.value)}
                placeholder="Bank Name, Account Title, IBAN / Swift..."
                className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Date Format</label>
              <select
                value={dateFormat}
                onChange={(e) =>
                  setDateFormat(e.target.value as 'YYYY-MM-DD' | 'DD-MM-YYYY' | 'MM/DD/YYYY')
                }
                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
              >
                <option value="DD-MM-YYYY">DD-MM-YYYY (16-11-2026)</option>
                <option value="YYYY-MM-DD">YYYY-MM-DD (2026-11-16)</option>
                <option value="MM/DD/YYYY">MM/DD/YYYY (11/16/2026)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Number Locale</label>
              <select
                value={numberFormatLocale}
                onChange={(e) => setNumberFormatLocale(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
              >
                <option value="en-US">International (1,000,000.00)</option>
                <option value="en-PK">Pakistan / South Asia</option>
                <option value="en-GB">United Kingdom</option>
                <option value="en-AE">UAE / Gulf</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                FX Exchange Rates (1 Foreign Currency = X {currency})
              </label>
              <div className="flex flex-wrap gap-1.5 items-center">
                <input
                  type="text"
                  value={newFxCurrency}
                  onChange={(e) => setNewFxCurrency(e.target.value.toUpperCase())}
                  placeholder="USD"
                  maxLength={5}
                  className="w-16 border border-slate-300 rounded-xl px-2 py-1.5 text-xs font-mono-num uppercase"
                />
                <NumericInput
                  min={0}
                  value={newFxRate}
                  onValueChange={(raw) => setNewFxRate(raw)}
                  placeholder="Rate"
                  className="w-24 border border-slate-300 rounded-xl px-2 py-1.5 text-xs font-mono-num"
                />
                <button
                  type="button"
                  onClick={() => {
                    const code = newFxCurrency.trim().toUpperCase();
                    const r = Number(newFxRate) || 0;
                    if (!code || r <= 0) return;
                    setExchangeRates((prev) => [
                      ...prev.filter((x) => x.currency !== code),
                      { currency: code, rateToBase: r, updatedDate: todayISO() },
                    ]);
                  }}
                  className="px-2.5 py-1.5 bg-emerald-50 border border-emerald-300 text-[#087C46] rounded-xl text-xs font-semibold cursor-pointer"
                >
                  + Add FX Rate
                </button>
              </div>
              {exchangeRates.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {exchangeRates.map((fx) => (
                    <span
                      key={fx.currency}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xl bg-slate-100 text-[11px] font-mono-num text-slate-700"
                    >
                      1 {fx.currency} = {fx.rateToBase} {currency}
                      <button
                        type="button"
                        onClick={() =>
                          setExchangeRates((prev) =>
                            prev.filter((x) => x.currency !== fx.currency)
                          )
                        }
                        className="text-red-500 hover:text-red-700 font-bold cursor-pointer ml-1"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* How amounts read, and how the stock is valued */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label htmlFor="amount-decimals" className="block text-xs font-semibold text-slate-700 mb-1">
                Decimal Places (Amount)
              </label>
              <select
                id="amount-decimals"
                value={amountDecimals}
                onChange={(e) => setAmountDecimals(Number(e.target.value) as 0 | 1 | 2)}
                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
              >
                <option value={2}>2 (1,234.50)</option>
                <option value={1}>1 (1,234.5)</option>
                <option value={0}>0 (1,235)</option>
              </select>
              <p className="text-[11px] text-slate-500 mt-1">Only changes how amounts read. Your books keep 2 decimals.</p>
            </div>
            <div>
              <label htmlFor="currency-symbol" className="block text-xs font-semibold text-slate-700 mb-1">
                Currency Symbol
              </label>
              <input
                id="currency-symbol"
                type="text"
                value={currencySymbol}
                maxLength={6}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                placeholder={currency}
                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
              />
              <p className="text-[11px] text-slate-500 mt-1">Shown instead of the currency code, for example Rs. Empty = the code.</p>
            </div>
            <div>
              <label htmlFor="stock-method" className="block text-xs font-semibold text-slate-700 mb-1">
                Inventory Valuation Method
              </label>
              <select
                id="stock-method"
                value={stockMethod}
                onChange={(e) => setStockMethod(e.target.value as 'weighted_avg' | 'fifo')}
                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
              >
                <option value="weighted_avg">AVCO (Average Cost)</option>
                <option value="fifo">FIFO (First-In First-Out)</option>
              </select>
              <p className="text-[11px] text-slate-500 mt-1">Values the stock on the Balance Sheet, Dashboard and stock reports.</p>
            </div>
          </div>

          {/* Invoice Logo, Stamp & Authorized Signatory */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Business Logo
              </label>
              <div className="flex items-center gap-2.5">
                {logoPreview ? (
                  <img
                    src={logoPreview}
                    alt="Business Logo"
                    className="w-12 h-12 rounded-xl border border-slate-200 object-contain bg-white"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl border border-dashed border-slate-300 flex items-center justify-center text-[10px] text-slate-400">
                    No Logo
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5">
                  <label className="px-2.5 py-1.5 bg-emerald-50 text-[#087C46] border border-emerald-200 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5" /> Upload
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file || !activeBusinessId) return;
                        try {
                          const dataUrl = await compressImageFileToDataUrl(file, 160);
                          setBusinessLogo(activeBusinessId, dataUrl);
                          setLogoPreview(dataUrl);
                        } catch {
                          // ignore invalid image
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {logoPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!activeBusinessId) return;
                        setBusinessLogo(activeBusinessId, '');
                        setLogoPreview('');
                      }}
                      className="px-2 py-1.5 text-red-600 border border-red-200 rounded-xl text-xs font-semibold cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Company Seal / Stamp
              </label>
              <div className="flex items-center gap-2.5">
                {stampPreview ? (
                  <img
                    src={stampPreview}
                    alt="Business Stamp"
                    className="w-12 h-12 rounded-xl border border-slate-200 object-contain bg-white"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl border border-dashed border-slate-300 flex items-center justify-center text-[10px] text-slate-400">
                    No Stamp
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5">
                  <label className="px-2.5 py-1.5 bg-emerald-50 text-[#087C46] border border-emerald-200 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer">
                    <Stamp className="w-3.5 h-3.5" /> Upload
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file || !activeBusinessId) return;
                        try {
                          const dataUrl = await compressImageFileToDataUrl(file, 160);
                          setBusinessStamp(activeBusinessId, dataUrl);
                          setStampPreview(dataUrl);
                        } catch {
                          // ignore invalid image
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {stampPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!activeBusinessId) return;
                        setBusinessStamp(activeBusinessId, '');
                        setStampPreview('');
                      }}
                      className="px-2 py-1.5 text-red-600 border border-red-200 rounded-xl text-xs font-semibold cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Authorized Signatory Name
              </label>
              <input
                type="text"
                value={signatoryInput}
                onChange={(e) => setSignatoryInput(e.target.value)}
                placeholder="e.g. Proprietor / Accounts Manager"
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-200">
            <div className="text-xs text-slate-500">Signed in as {user?.email}</div>
            <button
              type="submit"
              disabled={savingBiz}
              className="px-4 py-2 bg-[#087C46] text-white text-xs font-semibold rounded-xl cursor-pointer"
            >
              {savingBiz ? 'Saving...' : 'Save Business Settings'}
            </button>
          </div>
        </form>
      )}

      {/* FINANCIAL YEAR CLOSING & PERIOD LOCK CARD */}
      {section === 'business' && can('manageBusiness') && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-[#087C46]" /> Financial Year Closing &amp; Period Lock
              </h3>
              <p className="text-slate-500">
                Closes Income &amp; Expense accounts into Retained Earnings / Owner Equity and locks entries on or before the closing date.
              </p>
            </div>
            {business?.closedThroughDate && (
              <span className="px-2.5 py-1 rounded-xl bg-amber-100 text-amber-800 font-bold">
                Books Locked Through: {business.closedThroughDate}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Closing Date</label>
              <DateField max={todayISO()} value={closingDate} onChange={setClosingDate} aria-label="Closing Date" className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Equity / Retained Earnings Account
              </label>
              <select
                value={closingEquityId || capitalAccounts[0]?.id || ''}
                onChange={(e) => setClosingEquityId(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-2.5 py-1.5 bg-white"
              >
                {capitalAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
              <div className="text-[10px] text-slate-500">Estimated Net Profit / (Loss)</div>
              <div
                className={`font-mono-num font-bold ${
                  estimatedClosingNetProfit >= 0 ? 'text-[#087C46]' : 'text-red-600'
                }`}
              >
                {formatCurrency(estimatedClosingNetProfit, currency)}
              </div>
            </div>
            <button
              type="button"
              disabled={closingBusy}
              onClick={handleCloseFinancialYear}
              className="px-3.5 py-2 bg-[#087C46] hover:bg-[#066237] text-white rounded-xl font-bold cursor-pointer"
            >
              {closingBusy ? 'Closing...' : 'Close Year & Lock Period'}
            </button>
          </div>
        </div>
      )}

      {/* CONFIGURABLE GST & TAXES */}
      {section === 'taxes' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Configurable GST &amp; Tax Rates</h3>
            <p className="text-xs text-slate-500">
              Define your own GST, PST, WHT, or custom tax rates. Nothing is hardcoded.
            </p>
          </div>

          <form onSubmit={handleAddTax} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              required
              value={taxName}
              onChange={(e) => setTaxName(e.target.value)}
              placeholder="Tax Name (e.g., Standard GST)"
              className="sm:col-span-5 border border-slate-300 rounded-xl px-3 py-2 text-sm"
            />
            <NumericInput
              required
              min={0}
              max={100}
              value={taxRateVal}
              onValueChange={(raw) => setTaxRateVal(raw)}
              placeholder="Rate %"
              className="sm:col-span-3 border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono-num"
            />
            <select
              value={taxType}
              onChange={(e) => setTaxType(e.target.value as TaxRate['taxType'])}
              className="sm:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2 text-sm bg-white"
            >
              <option value="GST">GST</option>
              <option value="VAT">VAT</option>
              <option value="HST">HST</option>
              <option value="PST">PST</option>
              <option value="FED">FED</option>
              <option value="WHT">WHT</option>
              <option value="State">State</option>
              <option value="Zero-Rated">Zero-Rated</option>
              <option value="Exempt">Exempt</option>
              <option value="Other">Other</option>
            </select>
            <button
              type="submit"
              className="sm:col-span-2 bg-[#087C46] text-white text-xs font-semibold rounded-xl px-3 py-2 flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add
            </button>
          </form>

          {/* Regional International Tax Presets */}
          {can('manageBusiness') && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
              <div className="text-xs font-bold text-slate-800">
                Regional Tax Templates (One-Click Install)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {REGIONAL_TAX_PRESETS.map((preset) => (
                  <button
                    key={preset.region}
                    type="button"
                    disabled={taxBusy}
                    onClick={() => void handleInstallTaxPreset(preset.items, preset.region)}
                    className="px-2.5 py-1.5 bg-white border border-emerald-300 text-[#087C46] hover:bg-emerald-50 rounded-xl text-[11px] font-semibold cursor-pointer"
                  >
                    + {preset.region}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                Disclaimer: Regional tax presets are convenience templates only. Please verify current statutory rates (FBR, FTA, ZATCA, HMRC, US State, CRA, ATO) with your local tax advisor before filing.
              </p>
            </div>
          )}

          {taxRates.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No tax rates configured yet. Add one above or install a regional preset to apply on invoices.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
              {taxRates.map((tr) => (
                <div key={tr.id} className="px-3.5 py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-semibold text-slate-900">{tr.name}</span>
                    <span className="text-xs text-slate-500 ml-2">
                      {tr.taxType} · {tr.rate}%
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => void toggleTaxRate(tr)}
                      className={`text-xs font-semibold px-2 py-1 rounded-xl cursor-pointer ${
                        tr.isActive
                          ? 'bg-emerald-50 text-[#087C46]'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {tr.isActive ? 'Active' : 'Disabled'}
                    </button>
                    {can('manageBusiness') && (
                      <button
                        onClick={() => activeBusinessId && void confirmAndDelete(() => deleteTaxRate(activeBusinessId, tr.id))}
                        className="text-red-600 p-1 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CUSTOM INVOICE NUMBERING */}
      {section === 'numbering' && (
        <form
          onSubmit={handleSaveNumbering}
          className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Custom Invoice &amp; Document Numbering</h3>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={enableYearPrefix}
                onChange={(e) => setEnableYearPrefix(e.target.checked)}
                className="accent-[#087C46]"
              />
              Include Financial Year Tag (e.g. INV-2026-0001)
            </label>
          </div>
          <div className="grid lg:grid-cols-2 lg:gap-x-3 border border-slate-200 rounded-xl">
            {ALL_NUMBERING_KEYS.map((key: NumberingDocKey) => {
              const labelMap: Record<string, string> = {
                ...t.vouchers,
                proforma: 'Proforma Invoice',
                quotation: 'Quotation',
                estimate: 'Estimate',
                delivery_challan: 'Delivery Challan',
                sales_order: 'Sales Order',
                purchase_order: 'Purchase Order',
                recurring: 'Recurring Rule',
              };
              return (
                <div key={key} className="px-3 py-2 grid grid-cols-12 gap-2 items-center text-xs border-b border-slate-100">
                  <div className="col-span-5 font-semibold text-slate-800">{labelMap[key] || key}</div>
                  <div className="col-span-4">
                    <input
                      type="text"
                      value={prefixes[key] || ''}
                      onChange={(e) => setPrefixes({ ...prefixes, [key]: e.target.value })}
                      className="w-full border border-slate-300 rounded-xl px-2 py-1 font-mono-num"
                      placeholder="Prefix"
                    />
                  </div>
                  <div className="col-span-3">
                    <NumericInput
                      allowDecimal={false}
                      min={1}
                      value={sequences[key] ?? 1}
                      onChangeNumber={(num) =>
                        setSequences({ ...sequences, [key]: num >= 1 ? Math.floor(num) : 0 })
                      }
                      placeholder="1"
                      className="w-full border border-slate-300 rounded-xl px-2 py-1 font-mono-num"
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 bg-[#087C46] text-white text-xs font-semibold rounded-xl cursor-pointer"
            >
              Save Numbering
            </button>
          </div>
        </form>
      )}

      {/* AUDIT HISTORY */}
      {section === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {!auditLogsLoaded ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading...</div>
          ) : auditLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No audit logs recorded yet.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {auditLogs.map((log) => (
                <div key={log.id} className="px-4 py-2.5 text-xs flex items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-slate-800">{log.action}</span>
                    <span className="text-slate-600 ml-2">{log.summary}</span>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">{log.entityType}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'help' && (
        <>
          <button type="button" data-testid="tour-again" data-no-translate onClick={showTour} className="w-full min-h-[48px] mb-2 rounded-2xl border border-[#087C46] bg-white text-[#087C46] text-sm font-bold cursor-pointer">
            {tourAgainLabel(business?.language)}
          </button>
          <PrivacyLink language={business?.language} className="mb-2" />
          <HelpPanel />
        </>
      )}
      {section === 'subscription' && (
        <SubscriptionPanel
          tab={sectionTab === 'about' ? 'about' : 'buy'}
          onTab={(tab) => setSection(tab === 'about' ? 'subscription:about' : 'subscription')}
          onOpenTerms={() => setSection('help')}
        />
      )}

      {section === 'backup' && (
        <>
          <DropboxBackupPanel />
          <ImportDataPanel />
        </>
      )}

      {section === 'signin' && <SignInMethodsPanel />}

      {section === 'backup' && <StockInFixPanel />}
      {section === 'backup' && <ResetEntriesPanel />}
      {section === 'backup' && <DeleteAccountPanel />}
    </div>
  );
};
