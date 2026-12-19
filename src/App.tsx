import React, { Suspense, useEffect, useRef, useState } from 'react';
import { isPlayApp } from './lib/appMode';
import { VoiceButton } from './components/VoiceButton';
import { AppTour } from './components/AppTour';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  BookOpen,
  Boxes,
  Building2,
  FileText,
  Globe,
  Moon,
  Sun,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Plus,
  Users,
  Wallet,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { VerifyEmailScreen } from './components/VerifyEmailScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BookProvider, useBook } from './context/BookContext';
import { updateBusinessProfile } from './services/firestoreService';
import { backupDue, getLastBackupAt, getReminderEvery, isBackupReminderSnoozed, markBackupDone, snoozeBackupReminder } from './lib/backupReminder';
import { downloadBackupFile } from './lib/backupDownload';
import { isRtlLanguage, normalizeLanguage } from './lib/languages';
import { loadWords } from './lib/loadLanguage';
import { AppLockGate } from './components/AppLockGate';
import { afterOwnBacks } from './lib/useBackToClose';
import { openSectionRoot, syncTabUrl, tabFromPath } from './lib/routing';
import { useOnline } from './lib/useOnline';
import { getFriendlyErrorMessage } from './lib/errorUtils';
import { completeDropboxConnect, DROPBOX_APP_KEY, getDropboxConnection, getLastDropboxBackup, uploadBackupToDropbox, dropboxBackupExistsToday } from './lib/dropbox';
import { preloadExportLibs } from './lib/exportLibs';
import { MainTab } from './types/accounting';

// Screens other than the dashboard are downloaded separately, so the app opens sooner.
// The PDF and Excel libraries travel with them instead of blocking the first screen.
const screenFiles = {
  dashboard: () => import('./components/DashboardTab'),
  accounts: () => import('./components/AccountsTab'),
  transactions: () => import('./components/TransactionsTab'),
  inventory: () => import('./components/InventoryTab'),
  reports: () => import('./components/ReportsTab'),
  more: () => import('./components/MoreTab'),
  voucher: () => import('./components/VoucherForms'),
  commercial: () => import('./components/CommercialDocModal'),
};
// Opened straight on another section (refresh, bookmark): fetch that screen now, not after the data is ready.
const openedOn = typeof window === 'undefined' ? null : tabFromPath(window.location.pathname);
if (openedOn && openedOn !== 'dashboard') void screenFiles[openedOn]().catch(() => undefined);
const DashboardTab = React.lazy(() => screenFiles.dashboard().then((m) => ({ default: m.DashboardTab })));
const AccountsTab = React.lazy(() => screenFiles.accounts().then((m) => ({ default: m.AccountsTab })));
const TransactionsTab = React.lazy(() => screenFiles.transactions().then((m) => ({ default: m.TransactionsTab })));
const InventoryTab = React.lazy(() => screenFiles.inventory().then((m) => ({ default: m.InventoryTab })));
const ReportsTab = React.lazy(() => screenFiles.reports().then((m) => ({ default: m.ReportsTab })));
const MoreTab = React.lazy(() => screenFiles.more().then((m) => ({ default: m.MoreTab })));
const TrialExpiredScreen = React.lazy(() => import('./components/TrialExpiredScreen'));
import { useAccess } from './lib/useAccess';
import { useDeviceLimit } from './lib/deviceLimit';
import DeviceLimitScreen from './components/DeviceLimitScreen';
import { useNewVersionAvailable } from './lib/newVersion';
const AccountScreen = React.lazy(() => import('./components/AccountScreen').then((m) => ({ default: m.AccountScreen })));
const SendMessagePrompt = React.lazy(() => import('./components/SendMessagePrompt').then((m) => ({ default: m.SendMessagePrompt })));
const VoucherFormModal = React.lazy(() => screenFiles.voucher().then((m) => ({ default: m.VoucherFormModal })));
const CommercialDocModal = React.lazy(() => screenFiles.commercial().then((m) => ({ default: m.CommercialDocModal })));

const screenLoading = <div className="p-8 text-center text-sm text-slate-500">Loading...</div>;
const modalLoading = (
  <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center text-sm text-white">Loading...</div>
);

const BookWorkspace: React.FC = () => {
  const {
    user,
    authLoading,
    emailPending,
    dataLoading,
    errorMsg,
    clearError,
    signInWithGoogle,
    signInWithFacebook,
    signInWithApple,
    signingIn,
    activeBusinessId,
    logout,
    memberships,
    switchBusiness,
    currentMember,
    can,
    pendingInvites,
    business,
    activeTab,
    setActiveTab,
    openAccount,
    openVoucherModal,
    activeVoucherModal,
    activeAccountId,
    pendingMessage,
    activeCommercialModal,
    t,
  } = useBook();

  const [unlockedUid, setUnlockedUid] = useState('');

  // In Urdu mode every fixed English label on every screen is shown in Urdu.
  const appLanguage = normalizeLanguage(business?.language);
  useEffect(() => {
    if (appLanguage === 'en') return;
    // The word lists are only downloaded for the language in use. If one is missing the app just stays in English.
    let stop: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      const words = appLanguage === 'ur' ? undefined : await loadWords(appLanguage);
      if (appLanguage !== 'ur' && !words) return;
      const m = await import('./lib/autoTranslate');
      if (!cancelled) stop = m.startAutoTranslate(document.body, words ?? undefined);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [appLanguage]);
  useEffect(() => {
    document.documentElement.lang = appLanguage;
  }, [appLanguage]);
  const [accountCategoryPreset, setAccountCategoryPreset] = useState<string>('All');
  const [autoOpenAddAccount, setAutoOpenAddAccount] = useState<boolean>(false);
  const [transactionFilterPreset, setTransactionFilterPreset] = useState<{
    status?: string;
    type?: string;
  }>({});
  // Remounts a list when its shortcut is tapped again after the user changed filters inside it.
  const [navNonce, setNavNonce] = useState(0);

  // Once the dashboard is up, fetch the other screens quietly so tapping them is instant (and works offline).
  const ready = Boolean(user) && !emailPending && !dataLoading;
  useEffect(() => {
    if (!ready) return;
    // One file at a time, each when the phone is idle, so reading the files never freezes a tap or a scroll.
    let cancelled = false;
    const whenIdle = () =>
      new Promise<void>((resolve) => {
        const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
        if (ric) ric(() => resolve(), { timeout: 4000 });
        else window.setTimeout(resolve, 300);
      });
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const load of Object.values(screenFiles)) {
          if (cancelled) return;
          await whenIdle();
          await load().catch(() => undefined);
        }
        if (cancelled) return;
        await whenIdle();
        preloadExportLibs();
      })();
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ready]);

  // Remember that this device has signed in, so the next visit can start downloading the dashboard early.
  useEffect(() => {
    if (!user) return;
    try {
      localStorage.setItem('hp-returning', '1');
    } catch {
      // Private browsing.
    }
  }, [user]);

  /** The Accounts page is showing the open account beside its list (wide screens). */
  const [accountInline, setAccountInline] = useState(false);

  // Coming back from Dropbox's permission page.
  // An open account screen sits over the page, so changing section closes it.
  useEffect(() => {
    openAccount(null);
  }, [activeTab]);

  const [darkMode, setDarkMode] = useState(() => document.documentElement.classList.contains('dark'));
  const toggleDarkMode = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('hp-theme', next ? 'dark' : 'light');
    } catch {
      // Private browsing: the choice lasts until the page is closed.
    }
  };

  const [dropboxLinked, setDropboxLinked] = useState(false);
  useEffect(() => {
    if (!user || emailPending) return;
    completeDropboxConnect(user.uid)
      .then((result) => {
        if (!result) return;
        setDropboxLinked(result === 'connected');
        setActiveTab('more');
      })
      .catch((err) => window.alert(err instanceof Error ? err.message : 'Could not connect Dropbox.'));
  }, [user, emailPending]);

  // Once a day, while the app is open, copy the business to the connected Dropbox.
  const newVersion = useNewVersionAvailable();
  const online = useOnline();
  // Every section has its own address; the phone's and browser's back button go to the previous one.
  useEffect(() => {
    if (user) afterOwnBacks(() => syncTabUrl(activeTab));
  }, [activeTab, user]);
  useEffect(() => {
    const onPop = () => setActiveTab(tabFromPath(window.location.pathname) ?? 'dashboard');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [setActiveTab]);
  const access = useAccess(user, Boolean(user) && unlockedUid === user?.uid);
  // Only a paid (not trial, not PIN) account is limited to the number of devices it paid for.
  const deviceCheck = useDeviceLimit(user?.uid || '', Boolean(user) && access.reason === 'paid', access.devices);
  const autoBackupRef = useRef('');
  const [, setReminderTick] = useState(0);
  const [reminderBusy, setReminderBusy] = useState(false);
  /** Something the app tried to save by itself or from the top bar and could not. */
  const [failureNotice, setFailureNotice] = useState<{ en: string; ur: string; detail: string } | null>(null);
  const reportFailure = (en: string, ur: string, err: unknown) => {
    console.warn(en, err);
    setFailureNotice({ en, ur, detail: getFriendlyErrorMessage(err, '') });
  };
  const mayBackup = ready && Boolean(activeBusinessId) && can('exportBackup');
  useEffect(() => {
    if (!mayBackup || !user || !DROPBOX_APP_KEY || !navigator.onLine) return;
    const key = `${user.uid}_${activeBusinessId}`;
    const last = getLastDropboxBackup(user.uid, activeBusinessId);
    const doneToday = last && new Date(last.at).toDateString() === new Date().toDateString();
    if (!getDropboxConnection(user.uid)?.auto || doneToday || autoBackupRef.current === key) return;
    const timer = window.setTimeout(() => {
      autoBackupRef.current = key;
      void (async () => {
        // The other device (same Dropbox) may already have saved today's file.
        if (await dropboxBackupExistsToday(user.uid, activeBusinessId).catch(() => false)) {
          markBackupDone(user.uid, activeBusinessId);
          return;
        }
        const { exportFullBusinessBackupJson } = await import('./services/migrationService');
        const { jsonString, fileName } = await exportFullBusinessBackupJson(user, activeBusinessId, 'Automatic Dropbox backup');
        await uploadBackupToDropbox(user.uid, activeBusinessId, fileName, jsonString);
        markBackupDone(user.uid, activeBusinessId);
      })().catch((err) =>
        reportFailure(
          'The automatic Dropbox backup did not work. Back up from More > Settings > Backup & Data.',
          'ڈراپ باکس پر خودکار بیک اپ نہیں ہو سکا۔ مزید > سیٹنگز > بیک اپ اور ڈیٹا سے بیک اپ لیں۔',
          err
        )
      );
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [mayBackup, user, activeBusinessId, dropboxLinked]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F5F8F6] flex items-center justify-center text-sm text-[#17251D]">
        Loading BOOK GENIUS...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen signInWithGoogle={signInWithGoogle} signInWithFacebook={signInWithFacebook} signInWithApple={signInWithApple} signingIn={signingIn} errorMsg={errorMsg} clearError={clearError} />;
  }

  if (emailPending) {
    return <VerifyEmailScreen />;
  }

  if (!access.allowed) {
    // Wait for the paid record before saying "expired", so a customer who has paid is not turned away for a moment.
    if (!access.loaded) {
      return (
        <div className="min-h-screen bg-[#F5F8F6] flex items-center justify-center text-sm text-[#17251D]">
          Loading BOOK GENIUS...
        </div>
      );
    }
    return (
      <Suspense fallback={screenLoading}>
        <TrialExpiredScreen uid={user.uid} endedOn={access.paidUntil} onUnlocked={() => setUnlockedUid(user.uid)} />
      </Suspense>
    );
  }

  if (deviceCheck === 'full') return <DeviceLimitScreen uid={user.uid} devices={access.devices} />;

  const isUrdu = business?.language === 'ur';

  const toggleLanguage = async () => {
    if (!user || !business || !activeBusinessId || !can('manageBusiness')) return;
    setFailureNotice(null);
    try {
      await updateBusinessProfile(activeBusinessId, {
        language: appLanguage === 'en' ? 'ur' : 'en',
      });
    } catch (err) {
      reportFailure('The language could not be changed.', 'زبان تبدیل نہیں ہو سکی۔', err);
    }
  };

  const navItems: Array<{ key: MainTab; label: string; icon: React.ReactNode }> = [
    { key: 'dashboard', label: t.tabs.dashboard, icon: <LayoutDashboard className="w-[18px] h-[18px]" /> },
    { key: 'accounts', label: t.tabs.accounts, icon: <Users className="w-[18px] h-[18px]" /> },
    { key: 'transactions', label: t.tabs.transactions, icon: <ArrowLeftRight className="w-[18px] h-[18px]" /> },
    { key: 'inventory', label: t.tabs.inventory, icon: <Boxes className="w-[18px] h-[18px]" /> },
    { key: 'reports', label: t.tabs.reports, icon: <BarChart3 className="w-[18px] h-[18px]" /> },
    { key: 'more', label: t.tabs.more, icon: <MoreHorizontal className="w-[18px] h-[18px]" /> },
  ];

  const openAccounts = (category: string) => {
    openSectionRoot('accounts');
    setAccountCategoryPreset(category);
    setNavNonce((n) => n + 1);
    setActiveTab('accounts');
  };
  const openTransactions = (filter: { status?: string; type?: string }) => {
    openSectionRoot('transactions');
    setTransactionFilterPreset(filter);
    setNavNonce((n) => n + 1);
    setActiveTab('transactions');
  };

  const onExpenses = activeTab === 'accounts' && accountCategoryPreset === 'Expense Accounts';
  // The five places of the Book Keeper phone app. Inventory is reached from More.
  const phoneNav = [
    { key: 'dashboard', label: t.tabs.dashboard, icon: <LayoutDashboard className="w-5 h-5" />, active: activeTab === 'dashboard', onClick: () => setActiveTab('dashboard') },
    { key: 'accounts', label: t.tabs.accounts, icon: <Users className="w-5 h-5" />, active: activeTab === 'accounts', onClick: () => openAccounts('All') },
    { key: 'transactions', label: t.tabs.transactions, icon: <ArrowLeftRight className="w-5 h-5" />, active: activeTab === 'transactions', onClick: () => openTransactions({}) },
    { key: 'reports', label: t.tabs.reports, icon: <BarChart3 className="w-5 h-5" />, active: activeTab === 'reports', onClick: () => { openSectionRoot('reports'); setNavNonce((n) => n + 1); setActiveTab('reports'); } },
    {
      key: 'more',
      label: t.tabs.more,
      icon: <MoreHorizontal className="w-5 h-5" />,
      active: activeTab === 'more' || activeTab === 'inventory',
      onClick: () => {
        openSectionRoot('more');
        setNavNonce((n) => n + 1);
        setActiveTab('more');
      },
    },
  ];

  const activeTitle = navItems.find((n) => n.key === activeTab)?.label || t.appName;
  const activeRoleLabel = currentMember?.customRoleName || currentMember?.role || 'Owner';

  return (
    <div dir={isRtlLanguage(appLanguage) ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F5F8F6] text-[#17251D] flex flex-col">
      {user && <AppLockGate uid={user.uid} onForgot={() => void logout()} />}
      {!online && (
        <div className="bg-amber-50 text-amber-900 text-xs text-center py-1.5 px-2 no-print" role="status" data-testid="offline-banner">
          {isUrdu
            ? 'آپ آف لائن ہیں۔ محفوظ شدہ ریکارڈ دیکھ سکتے ہیں۔ انوائس، ادائیگی، واؤچر اور اسٹاک کی درستگی انٹرنیٹ آنے تک محفوظ نہیں ہوگی۔ نئے اکاؤنٹ اور آئٹم اس فون پر رکھے جاتے ہیں اور بعد میں بھیج دیے جاتے ہیں۔'
            : 'You are offline. You can see your saved records. Invoices, payments, vouchers and stock adjustments cannot be saved until the internet is back. New accounts and items are kept on this phone and sent later.'}
        </div>
      )}
      {failureNotice && (
        <div className="bg-red-50 text-red-700 text-xs text-center py-1.5 px-2 no-print flex items-center justify-center gap-3" role="alert">
          <span>
            {isUrdu ? failureNotice.ur : failureNotice.en}
            {failureNotice.detail ? ` (${failureNotice.detail})` : ''}
          </span>
          <button type="button" onClick={() => setFailureNotice(null)} className="font-bold underline shrink-0 cursor-pointer">
            Dismiss
          </button>
        </div>
      )}
      {newVersion && (
        <div className="bg-emerald-50 text-emerald-800 text-xs text-center py-1.5 no-print flex items-center justify-center gap-3" role="status">
          <span>A new version is available.</span>
          <button onClick={() => window.location.reload()} className="font-bold underline cursor-pointer">Refresh</button>
        </div>
      )}
      {mayBackup && user && !isBackupReminderSnoozed(user.uid, activeBusinessId) && (() => {
        const due = backupDue(getReminderEvery(user.uid, activeBusinessId), getLastBackupAt(user.uid, activeBusinessId));
        if (!due.due) return null;
        return (
          <div className="bg-sky-50 text-sky-900 text-xs text-center py-1.5 px-2 no-print flex items-center justify-center gap-3 flex-wrap" role="status">
            <span>
              {due.daysAgo === null
                ? 'Backup reminder: no backup has been saved from this device yet.'
                : `Backup reminder: your last backup was ${due.daysAgo} day${due.daysAgo === 1 ? '' : 's'} ago.`}
            </span>
            <button
              type="button"
              disabled={reminderBusy}
              onClick={() => {
                setReminderBusy(true);
                setFailureNotice(null);
                downloadBackupFile(user, activeBusinessId, 'Reminder backup')
                  .catch((err) => reportFailure('The backup was not saved. Please try again.', 'بیک اپ محفوظ نہیں ہوا۔ دوبارہ کوشش کریں۔', err))
                  .finally(() => {
                    setReminderBusy(false);
                    setReminderTick((n) => n + 1);
                  });
              }}
              className="font-bold underline cursor-pointer disabled:opacity-50"
            >
              {reminderBusy ? 'Saving...' : 'Back up now'}
            </button>
            <button
              type="button"
              onClick={() => {
                snoozeBackupReminder(user.uid, activeBusinessId);
                setReminderTick((n) => n + 1);
              }}
              className="underline cursor-pointer"
            >
              Later
            </button>
          </div>
        );
      })()}
      {access.reason === 'trial' && access.daysLeft <= 7 && (
        <div className="bg-amber-50 text-amber-800 text-xs text-center py-1 no-print" role="status">
          {`Free trial: ${access.daysLeft} day${access.daysLeft > 1 ? 's' : ''} left`}
        </div>
      )}
      {access.reason === 'paid' && access.daysLeft <= 7 && (
        <div className="bg-amber-50 text-amber-800 text-xs text-center py-1 no-print" role="status">
          {`Subscription: ${access.daysLeft} day${access.daysLeft > 1 ? 's' : ''} left.${isPlayApp() ? '' : ' Renew from More > Buy Subscription.'}`}
        </div>
      )}
      {/* Classic Book Keeper Green Top App Bar (48px, within 15% mobile sticky cap) */}
      <header className="sticky top-0 z-30 h-14 lg:h-12 bg-[#087C46] text-white px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 shadow-sm no-print">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setActiveTab('more')}
            aria-label="Menu"
            className="lg:hidden min-h-[40px] min-w-[36px] flex items-center justify-center cursor-pointer"
          >
            <Menu className="w-6 h-6" />
          </button>
          <BookOpen className="hidden lg:block w-5 h-5 shrink-0 text-emerald-100" />
          {memberships.length > 1 ? (
            <select
              aria-label="Switch Active Business"
              value={activeBusinessId}
              onChange={(e) => void switchBusiness(e.target.value)}
              className="bg-white/10 hover:bg-white/20 text-white font-bold text-xs sm:text-sm rounded px-2 py-1 max-w-[175px] sm:max-w-[240px] truncate border border-white/20 cursor-pointer focus:outline-none"
            >
              {memberships.map((m) => (
                <option key={m.businessId} value={m.businessId} className="text-slate-900 bg-white">
                  {m.businessName} ({m.currency})
                </option>
              ))}
            </select>
          ) : (
            <span className="font-bold text-sm sm:text-base tracking-tight whitespace-nowrap truncate">
              {business?.businessName || t.appName}
            </span>
          )}
          <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-semibold text-emerald-50 shrink-0">
            {activeRoleLabel}
          </span>
        </div>

        <div className="hidden md:flex items-center gap-2 text-xs text-emerald-100 font-medium whitespace-nowrap">
          <span>{activeTitle}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-num">{business?.currency || 'PKR'}</span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleDarkMode}
            aria-label={darkMode ? 'Light mode' : 'Dark mode'}
            title={darkMode ? 'Light mode' : 'Dark mode'}
            className="w-9 h-9 rounded flex items-center justify-center hover:bg-white/15 cursor-pointer"
          >
            {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
          {pendingInvites.length > 0 && (
            <button
              onClick={() => setActiveTab('more')}
              className="min-h-[34px] px-2 py-1 bg-amber-400 text-slate-900 rounded text-[11px] font-bold whitespace-nowrap cursor-pointer"
              title="Pending Team Invitations"
            >
              {pendingInvites.length} Invite
            </button>
          )}
          <button
            onClick={() => openTransactions({ status: 'overdue', type: 'sales' })}
            aria-label="Overdue invoices"
            title="Overdue invoices"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded hover:bg-white/10 cursor-pointer"
          >
            <Bell className="w-5 h-5 text-amber-300" />
          </button>
          {can('manageBusiness') && (
            <button
              onClick={toggleLanguage}
              className="min-h-[34px] px-2.5 py-1 text-[11px] font-semibold bg-white/10 hover:bg-white/20 rounded flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
              title="Switch English / Urdu"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{appLanguage !== 'en' ? 'EN' : 'اردو'}</span>
            </button>
          )}
          {can('createInvoices') && (
            <button
              onClick={() => openVoucherModal('sales')}
              className="min-h-[34px] px-3 py-1 bg-white text-[#087C46] hover:bg-emerald-50 rounded text-xs font-bold hidden sm:flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t.vouchers.sales.split(' ')[0]}</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content Layout: Desktop Left Sidebar + Fluid Content | Mobile Full-Width + Bottom 6 Tabs */}
      <div className="flex-1 flex max-w-7xl w-full mx-auto">
        {/* Desktop Sidebar (mirrors the 6 permanent tabs cleanly for wide viewports) */}
        <aside className="hidden lg:flex flex-col w-56 shrink-0 bg-white border-r border-slate-200 py-3 px-2.5 justify-between sticky top-12 self-start h-[calc(100vh-3rem)] overflow-y-auto no-print">
          <div className="space-y-1">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  data-tour={`side-${item.key}`}
                  onClick={() => {
                    openAccount(null);
                    openSectionRoot(item.key);
                    setNavNonce((n) => n + 1);
                    setActiveTab(item.key);
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded text-left text-xs font-semibold flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#087C46] text-white shadow-xs'
                      : 'text-[#17251D] hover:bg-[#F5F8F6]'
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {business && (
            <button
              onClick={() => setActiveTab('more')}
              className="mt-4 p-2.5 rounded border border-slate-200 bg-[#F5F8F6] hover:bg-emerald-50/60 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-[#17251D] truncate">
                <Building2 className="w-3.5 h-3.5 text-[#087C46] shrink-0" />
                <span className="truncate">{business.businessName}</span>
              </div>
              <div className="text-[11px] text-slate-600 mt-1 flex items-center gap-1.5">
                <span className="font-mono-num font-semibold text-[#087C46]">{business.currency}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{activeRoleLabel}</span>
              </div>
            </button>
          )}
        </aside>

        {/* Main Scrollable Viewport */}
        <main className="flex-1 p-3 sm:p-4 pb-20 lg:pb-6 min-w-0">
          {errorMsg && (
            <div className="mb-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded p-3 flex items-center justify-between gap-2">
              <span className="leading-relaxed">{errorMsg}</span>
              <button onClick={clearError} className="font-bold underline shrink-0 cursor-pointer">
                Dismiss
              </button>
            </div>
          )}

          {dataLoading ? (
            <div className="bg-white border border-slate-200 rounded-md p-8 text-center text-sm text-slate-500">
              Setting up your private BOOK GENIUS ledger...
            </div>
          ) : (
            <Suspense fallback={screenLoading}>
              {activeTab === 'dashboard' && (
                <DashboardTab
                  onSelectAccountCategory={(cat) => setAccountCategoryPreset(cat)}
                  onSelectTransactionFilter={(f) => setTransactionFilterPreset(f)}
                  onOpenAddAccount={() => {
                    setAccountCategoryPreset('All');
                    setAutoOpenAddAccount(true);
                    setActiveTab('accounts');
                  }}
                />
              )}
              {activeTab === 'accounts' && (
                <AccountsTab
                  onInline={setAccountInline}
                  key={`${accountCategoryPreset}_${navNonce}`}
                  initialCategory={accountCategoryPreset}
                  autoOpenCreate={autoOpenAddAccount}
                  onAutoOpenConsumed={() => setAutoOpenAddAccount(false)}
                />
              )}
              {activeTab === 'transactions' && (
                <TransactionsTab
                  key={`${transactionFilterPreset.status || ''}_${transactionFilterPreset.type || ''}_${navNonce}`}
                  initialFilter={transactionFilterPreset}
                />
              )}
              {activeTab === 'inventory' && <InventoryTab key={navNonce} />}
              {activeTab === 'reports' && <ReportsTab key={navNonce} />}
              {activeTab === 'more' && <MoreTab key={navNonce} initialSection={dropboxLinked ? 'backup' : undefined} />}
            </Suspense>
          )}
        </main>
      </div>

      {onExpenses && (can('recordPayments') || can('manageExpenses')) && (
        <button
          onClick={() => openVoucherModal('payment', { mode: 'expense' })}
          className="lg:hidden fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-30 h-12 px-4 rounded-full bg-[#D9433B] text-white text-sm font-bold shadow-xl flex items-center gap-1.5 cursor-pointer no-print"
        >
          <Plus className="w-5 h-5" />
          {isUrdu ? 'اخراجات' : 'Add Expense'}
        </button>
      )}

      {/* Speak to open a screen or an empty form. Nothing is ever saved by voice. */}
      <VoiceButton
        isUrdu={isUrdu}
        openAccounts={openAccounts}
        openTransactions={openTransactions}
        addAccount={() => {
          openSectionRoot('accounts');
          setAccountCategoryPreset('All');
          setAutoOpenAddAccount(true);
          setActiveTab('accounts');
        }}
      />

      <AppTour />

      {/* Bottom navigation on phones and tablets */}
      <nav className="app-bottom-nav lg:hidden fixed bottom-0 left-0 right-0 z-30 h-[calc(3.5rem+env(safe-area-inset-bottom,0px))] pb-safe bg-white border-t border-slate-200 grid grid-cols-5 items-center no-print shadow-[0_-1px_4px_rgba(0,0,0,0.04)]">
        {phoneNav.map((item) => (
          <button
            key={item.key}
            data-tour={`nav-${item.key}`}
            onClick={item.onClick}
            aria-current={item.active ? 'page' : undefined}
            className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-0.5 cursor-pointer ${
              item.active ? 'text-[#087C46] font-bold' : 'text-slate-500'
            }`}
          >
            {item.icon}
            <span className="text-[10.5px] leading-tight truncate max-w-full">{item.label}</span>
          </button>
        ))}
      </nav>

      <Suspense fallback={modalLoading}>
        {activeAccountId && !(accountInline && activeTab === 'accounts') && (
          <AccountScreen key={activeAccountId} accountId={activeAccountId} />
        )}
      </Suspense>

      {/* Global Voucher / Invoice Creation Modal */}
      <Suspense fallback={modalLoading}>
        {activeVoucherModal && <VoucherFormModal />}
        {activeCommercialModal && <CommercialDocModal />}
        {pendingMessage && <SendMessagePrompt pending={pendingMessage} />}
      </Suspense>
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <BookProvider>
        <BookWorkspace />
      </BookProvider>
    </ErrorBoundary>
  );
}
