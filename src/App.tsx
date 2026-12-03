import React, { useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  Globe,
  LayoutDashboard,
  MoreHorizontal,
  Plus,
  Users,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { VerifyEmailScreen } from './components/VerifyEmailScreen';
import { DashboardTab } from './components/DashboardTab';
import { AccountsTab } from './components/AccountsTab';
import { TransactionsTab } from './components/TransactionsTab';
import { InventoryTab } from './components/InventoryTab';
import { ReportsTab } from './components/ReportsTab';
import { MoreTab } from './components/MoreTab';
import { VoucherFormModal } from './components/VoucherForms';
import { CommercialDocModal } from './components/CommercialDocModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BookProvider, useBook } from './context/BookContext';
import { updateBusinessProfile } from './services/firestoreService';
import { MainTab } from './types/accounting';

const BookWorkspace: React.FC = () => {
  const {
    user,
    authLoading,
    emailPending,
    dataLoading,
    errorMsg,
    clearError,
    activeBusinessId,
    memberships,
    switchBusiness,
    currentMember,
    can,
    pendingInvites,
    business,
    activeTab,
    setActiveTab,
    openVoucherModal,
    t,
  } = useBook();

  const [accountCategoryPreset, setAccountCategoryPreset] = useState<string>('All');
  const [autoOpenAddAccount, setAutoOpenAddAccount] = useState<boolean>(false);
  const [transactionFilterPreset, setTransactionFilterPreset] = useState<{
    status?: string;
    type?: string;
  }>({});

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F5F8F6] flex items-center justify-center text-sm text-[#17251D]">
        Loading HISABPRO GLOBAL...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  if (emailPending) {
    return <VerifyEmailScreen />;
  }

  const isUrdu = business?.language === 'ur';

  const toggleLanguage = async () => {
    if (!user || !business || !activeBusinessId || !can('manageBusiness')) return;
    await updateBusinessProfile(activeBusinessId, {
      language: isUrdu ? 'en' : 'ur',
    });
  };

  const navItems: Array<{ key: MainTab; label: string; icon: React.ReactNode }> = [
    { key: 'dashboard', label: t.tabs.dashboard, icon: <LayoutDashboard className="w-[18px] h-[18px]" /> },
    { key: 'accounts', label: t.tabs.accounts, icon: <Users className="w-[18px] h-[18px]" /> },
    { key: 'transactions', label: t.tabs.transactions, icon: <ArrowLeftRight className="w-[18px] h-[18px]" /> },
    { key: 'inventory', label: t.tabs.inventory, icon: <Boxes className="w-[18px] h-[18px]" /> },
    { key: 'reports', label: t.tabs.reports, icon: <BarChart3 className="w-[18px] h-[18px]" /> },
    { key: 'more', label: t.tabs.more, icon: <MoreHorizontal className="w-[18px] h-[18px]" /> },
  ];

  const activeTitle = navItems.find((n) => n.key === activeTab)?.label || t.appName;
  const activeRoleLabel = currentMember?.customRoleName || currentMember?.role || 'Owner';

  return (
    <div dir={isUrdu ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F5F8F6] text-[#17251D] flex flex-col">
      {/* Classic Book Keeper Green Top App Bar (48px, within 15% mobile sticky cap) */}
      <header className="sticky top-0 z-30 h-12 bg-[#087C46] text-white px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 shadow-sm no-print">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="w-5 h-5 shrink-0 text-emerald-100" />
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
          {pendingInvites.length > 0 && (
            <button
              onClick={() => setActiveTab('more')}
              className="min-h-[34px] px-2 py-1 bg-amber-400 text-slate-900 rounded text-[11px] font-bold whitespace-nowrap cursor-pointer"
              title="Pending Team Invitations"
            >
              {pendingInvites.length} Invite
            </button>
          )}
          {can('manageBusiness') && (
            <button
              onClick={toggleLanguage}
              className="min-h-[34px] px-2.5 py-1 text-[11px] font-semibold bg-white/10 hover:bg-white/20 rounded flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
              title="Switch English / Urdu"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{isUrdu ? 'EN' : 'اردو'}</span>
            </button>
          )}
          {can('createInvoices') && (
            <button
              onClick={() => openVoucherModal('sales')}
              className="min-h-[34px] px-3 py-1 bg-white text-[#087C46] hover:bg-emerald-50 rounded text-xs font-bold flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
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
        <aside className="hidden lg:flex flex-col w-56 shrink-0 bg-white border-r border-slate-200 py-3 px-2.5 justify-between no-print">
          <div className="space-y-1">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setActiveTab(item.key)}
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
              Setting up your private HISABPRO GLOBAL ledger...
            </div>
          ) : (
            <>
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
                  key={accountCategoryPreset}
                  initialCategory={accountCategoryPreset}
                  autoOpenCreate={autoOpenAddAccount}
                  onAutoOpenConsumed={() => setAutoOpenAddAccount(false)}
                />
              )}
              {activeTab === 'transactions' && (
                <TransactionsTab
                  key={`${transactionFilterPreset.status || ''}_${transactionFilterPreset.type || ''}`}
                  initialFilter={transactionFilterPreset}
                />
              )}
              {activeTab === 'inventory' && <InventoryTab />}
              {activeTab === 'reports' && <ReportsTab />}
              {activeTab === 'more' && <MoreTab />}
            </>
          )}
        </main>
      </div>

      {/* Fixed 6-Tab Bottom Navigation (Mobile & Tablet, 56px height + safe area) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-[calc(3.5rem+env(safe-area-inset-bottom,0px))] pb-safe bg-white border-t border-slate-200 grid grid-cols-6 items-center no-print shadow-[0_-1px_4px_rgba(0,0,0,0.04)]">
        {navItems.map((item) => {
          const active = activeTab === item.key;
          return (
            <button
              key={item.key}
              onClick={() => setActiveTab(item.key)}
              className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
                active ? 'text-[#087C46] font-bold' : 'text-slate-500 hover:text-[#17251D]'
              }`}
            >
              {active && (
                <span className="absolute top-0 left-2 right-2 h-0.5 bg-[#00A86B] rounded-b" />
              )}
              {item.icon}
              <span className="text-[9.5px] tracking-tight leading-tight truncate max-w-full whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Global Voucher / Invoice Creation Modal */}
      <VoucherFormModal />
      <CommercialDocModal />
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
