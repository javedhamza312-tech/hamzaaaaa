import { AccountLink } from './AccountLink';
import { BackCloses } from '../lib/useBackToClose';
import { DateField } from './DateField';
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BarChart3,
  Boxes,
  Calendar,
  ChevronRight,
  Edit2,
  CircleDollarSign,
  Factory,
  FileSpreadsheet,
  FileText,
  Landmark,
  Plus,
  Receipt,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { HeroStat } from './TabHeader';
import { voucherLabel } from '../lib/manufacturing';
import { computeBudgetLines } from '../lib/budgets';
import { computeProgress, planReceipts } from '../lib/installments';
import { requestMoreSection } from '../lib/moreSectionRequest';
import {
  computeAccountBalances,
  computeInventoryValuation,
  formatCurrency,
  formatNumber,
  generateFinancialReports,
  isService,
  periodAmount,
  withoutYearClose,
} from '../lib/accountingEngine';
import { MainTab, round2, todayISO, Voucher, VoucherType } from '../types/accounting';

// Loaded when first opened, so the dashboard stays light.
const DueClientsModal = React.lazy(() => import('./DueClientsModal').then((m) => ({ default: m.DueClientsModal })));
import { canCorrectVoucher, correctVoucher } from '../lib/correctVoucher';
import { isManufacturing } from '../lib/manufacturing';
import { dueClients } from '../lib/dueClients';
import { GettingStarted } from './GettingStarted';
import { splitLines } from '../lib/expenseLines';
import { reportVouchers } from '../lib/settlement';
import { setVoucherPaidMark } from '../services/firestoreService';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
const ManufacturingJournal = React.lazy(() => import('./ManufacturingJournal'));

interface DashboardTabProps {
  onSelectAccountCategory: (cat: string) => void;
  onSelectTransactionFilter: (filter: { status?: string; type?: string }) => void;
  onOpenAddAccount: () => void;
}

function addDaysISO(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getInvoiceRemaining(v: Voucher): number {
  if (v.status === 'paid' || v.status === 'cancelled' || v.status === 'draft' || v.isDraft) {
    return 0;
  }
  const rem =
    typeof v.remainingAmount === 'number'
      ? v.remainingAmount
      : round2(Math.max(0, (Number(v.grandTotal) || 0) - (Number(v.paidAmount) || 0)));
  return rem > 0.001 ? round2(rem) : 0;
}

export const DashboardTab: React.FC<DashboardTabProps> = ({
  onSelectAccountCategory,
  onSelectTransactionFilter,
  onOpenAddAccount,
}) => {
  const formatDate = useFormatDate();
  const {
    business,
    accounts,
    accountsWithBalances,
    vouchers,
    journalEntries,
    products,
    taxRates,
    stockMovements,
    dateFilter,
    setDateFilter,
    setActiveTab,
    openVoucherModal,
    openAccount,
    activeBusinessId,
    can,
    t,
    inventoryValuationMethod,
    budgetSettings,
    installmentPlans,
  } = useBook();

  const [fabOpen, setFabOpen] = useState(false);
  /** Which Invoices number was tapped: its customers are listed. */
  const [dueView, setDueView] = useState<'overdue' | 'unpaid' | null>(null);
  const [manufacturingOpen, setManufacturingOpen] = useState(false);
  const [manufacturingReplaces, setManufacturingReplaces] = useState<Voucher | undefined>(undefined);
  const canManufacture = can('manageInventory') && (can('postJournals') || can('createInvoices'));
  const [chartWindow, setChartWindow] = useState<'weekly' | 'monthly'>('weekly');
  // Laptops have room for the summary straight away; phones open it with the button.
  const [showSummary, setShowSummary] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  const currency = business?.currency || 'PKR';
  const isUrdu = business?.language === 'ur';
  const today = todayISO();

  useEffect(() => {
    if (!fabOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFabOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fabOpen]);
  const weekStart = useMemo(() => addDaysISO(today, -6), [today]);
  const monthPrefix = today.slice(0, 7);
  // Customers with instalments that are past their date and still unpaid.
  const overdueInstallments = useMemo(() => {
    const rows = installmentPlans
      .filter((p) => p.status === 'active')
      .map((p) => ({ plan: p, progress: computeProgress(p, planReceipts(p, vouchers, installmentPlans).map((v) => v.grandTotal), today) }))
      .filter((r) => r.progress.overdueCount > 0);
    return { rows, amount: rows.reduce((sum, r) => sum + r.progress.overdueAmount, 0) };
  }, [installmentPlans, vouchers, today]);
  // Expense accounts that reached 80% of their monthly limit, or passed it.
  const budgetAlerts = useMemo(
    () =>
      computeBudgetLines({ accounts, journalEntries, limits: budgetSettings.limits, month: monthPrefix }).filter((l) => l.level !== 'ok'),
    [accounts, journalEntries, budgetSettings.limits, monthPrefix]
  );

  const setPreset = (preset: 'all' | 'today' | 'week' | 'month' | 'fy' | 'custom') => {
    if (preset === 'all') {
      setDateFilter({ preset: 'all', from: '', to: '' });
    } else if (preset === 'today') {
      setDateFilter({ preset: 'today', from: today, to: today });
    } else if (preset === 'week') {
      setDateFilter({ preset: 'week', from: weekStart, to: today });
    } else if (preset === 'month') {
      setDateFilter({ preset: 'month', from: `${monthPrefix}-01`, to: today });
    } else if (preset === 'fy') {
      setDateFilter({
        preset: 'fy',
        from: business?.financialYearStart || `${today.slice(0, 4)}-07-01`,
        to: business?.financialYearEnd || `${Number(today.slice(0, 4)) + 1}-06-30`,
      });
    } else {
      setDateFilter({
        preset: 'custom',
        from: dateFilter.from || today,
        to: dateFilter.to || today,
      });
    }
  };

  const filteredVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (dateFilter.from && v.date < dateFilter.from) return false;
      if (dateFilter.to && v.date > dateFilter.to) return false;
      return true;
    });
  }, [vouchers, dateFilter]);

  const metrics = useMemo(() => {
    const sumCat = (cat: string) =>
      round2(
        accountsWithBalances
          .filter((a) => a.category === cat)
          .reduce((s, a) => s + a.displayBalance, 0)
      );

    const cashTotal = sumCat('Cash-in-hand');
    const bankTotal = sumCat('Bank Accounts');
    const customerTotal = sumCat('Customers');
    const supplierTotal = sumCat('Suppliers');

    const postedOnly = vouchers.filter((v) => v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft);
    const filteredPosted = reportVouchers(filteredVouchers, vouchers).filter(
      (v) => v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft
    );

    const unpaidSales = postedOnly.filter(
      (v) => v.voucherType === 'sales' && getInvoiceRemaining(v) > 0.001
    );
    const overdueSales = unpaidSales.filter((v) => typeof v.dueDate === 'string' && v.dueDate !== '' && v.dueDate < today);

    const totalSales = round2(
      filteredPosted
        .filter((v) => v.voucherType === 'sales')
        .reduce((s, v) => s + v.grandTotal, 0) -
        filteredPosted
          .filter((v) => v.voucherType === 'sales_return' || v.voucherType === 'credit_note')
          .reduce((s, v) => s + v.grandTotal, 0)
    );

    const totalPurchases = round2(
      filteredPosted
        .filter((v) => v.voucherType === 'purchase')
        .reduce((s, v) => s + v.grandTotal, 0) -
        filteredPosted
          .filter((v) => v.voucherType === 'purchase_return' || v.voucherType === 'debit_note')
          .reduce((s, v) => s + v.grandTotal, 0)
    );

    const fin = generateFinancialReports({
      accounts,
      journalEntries,
      vouchers,
      products,
      taxRates,
      stockMovements,
      dateFrom: dateFilter.from || undefined,
      dateTo: dateFilter.to || undefined,
      valuationMethod: inventoryValuationMethod,
    });

    // Income and expenses of the chosen period, like the profit beside them.
    const periodBalances = computeAccountBalances(
      accounts,
      withoutYearClose(journalEntries),
      dateFilter.from || undefined,
      dateFilter.to || undefined
    );
    const periodTotal = (cat: string) =>
      round2(
        periodBalances
          .filter((a) => a.category === cat)
          .reduce((s, a) => s + periodAmount(a, dateFilter.from || undefined), 0)
      );
    const totalIncome = periodTotal('Income Accounts');
    const totalExpenses = periodTotal('Expense Accounts');

    // The same stock value the Balance Sheet and the Inventory report use.
    const inventoryValue = computeInventoryValuation(
      products.filter((p) => !isService(p)),
      stockMovements,
      inventoryValuationMethod,
      vouchers
    ).totalSelectedValue;
    const lowStockCount = products.filter((p) => !isService(p) && p.currentStock <= p.minStock).length;

    return {
      cashTotal,
      bankTotal,
      customerTotal,
      supplierTotal,
      overdueCount: overdueSales.length,
      overdueAmount: round2(overdueSales.reduce((s, v) => s + getInvoiceRemaining(v), 0)),
      unpaidCount: unpaidSales.length,
      unpaidAmount: round2(unpaidSales.reduce((s, v) => s + getInvoiceRemaining(v), 0)),
      inventoryValue,
      lowStockCount,
      productCount: products.length,
      totalSales,
      totalPurchases,
      income: totalIncome,
      expenses: totalExpenses,
      grossProfit: fin.grossProfit,
      profit: fin.netProfit,
    };
  }, [
    accountsWithBalances,
    vouchers,
    filteredVouchers,
    accounts,
    journalEntries,
    products,
    taxRates,
    stockMovements,
    inventoryValuationMethod,
    dateFilter,
    today,
  ]);

  // Real Daily / Weekly / Monthly performance strip from real database vouchers
  const periodPerformance = useMemo(() => {
    const seen = reportVouchers(vouchers);
    const originals = new Map(vouchers.map((v) => [v.id, v.voucherType]));
    const calcWindow = (fromDate: string, toDate: string) => {
      const slice = seen.filter(
        (v) =>
          v.status !== 'draft' &&
          v.status !== 'cancelled' &&
          !v.isDraft &&
          v.date >= fromDate &&
          v.date <= toDate
      );
      const sales = round2(
        slice.filter((v) => v.voucherType === 'sales').reduce((s, v) => s + v.grandTotal, 0) -
          slice
            .filter((v) => v.voucherType === 'sales_return' || v.voucherType === 'credit_note')
            .reduce((s, v) => s + v.grandTotal, 0)
      );
      // Purchases (less returns) plus expenses paid. A payment to a supplier only settles a
      // purchase that is already counted, so it is left out to avoid counting it twice.
      const supplierIds = new Set(accounts.filter((a) => a.category === 'Suppliers').map((a) => a.id));
      const spend = round2(
        slice
          .filter((v) => v.voucherType === 'purchase')
          .reduce((s, v) => s + v.grandTotal, 0) -
          slice
            .filter((v) => v.voucherType === 'purchase_return' || v.voucherType === 'debit_note')
            .reduce((s, v) => s + v.grandTotal, 0) +
          slice
            .filter((v) => v.voucherType === 'payment' && !supplierIds.has(v.partyAccountId || ''))
            .reduce((s, v) => {
              // In an expense with several items, an item paid to a supplier is not new spending.
              const lines = splitLines(v);
              return s + (lines.length ? lines.reduce((t, l) => t + (supplierIds.has(l.accountId) ? 0 : l.debit), 0) : v.grandTotal);
            }, 0)
      );
      const collected = round2(
        slice
          .filter((v) => v.voucherType === 'sales' || v.voucherType === 'receipt')
          .reduce((s, v) => s + (v.voucherType === 'receipt' ? v.grandTotal : v.paidAmount), 0) -
          // Cash given back on a cash sale was not collected after all.
          slice
            .filter((v) => v.voucherType === 'sales_return' && originals.get(v.id) === 'payment')
            .reduce((s, v) => s + v.grandTotal, 0)
      );
      return { sales, spend, collected, count: slice.length };
    };

    return {
      daily: calcWindow(today, today),
      weekly: calcWindow(weekStart, today),
      monthly: calcWindow(`${monthPrefix}-01`, today),
    };
  }, [vouchers, accounts, today, weekStart, monthPrefix]);

  // Real Sales & Expense Chart Series from real vouchers & journalEntries
  const chartSeries = useMemo(() => {
    const seen = reportVouchers(vouchers);
    const expenseAccountIds = new Set(
      accounts.filter((a) => a.category === 'Expense Accounts').map((a) => a.id)
    );

    if (chartWindow === 'weekly') {
      const buckets: Array<{ label: string; sales: number; expense: number }> = [];
      for (let i = 6; i >= 0; i--) {
        const d = addDaysISO(today, -i);
        const daySales = round2(
          seen
            .filter((v) => v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft && v.date === d && v.voucherType === 'sales')
            .reduce((s, v) => s + v.grandTotal, 0) -
            seen
              .filter((v) => v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft && v.date === d && (v.voucherType === 'sales_return' || v.voucherType === 'credit_note'))
              .reduce((s, v) => s + v.grandTotal, 0)
        );
        const dayExp = round2(
          journalEntries
            .filter((j) => j.date === d && expenseAccountIds.has(j.accountId))
            .reduce((s, j) => s + (j.debit - j.credit), 0)
        );
        buckets.push({
          label: d.slice(5),
          sales: Math.max(0, daySales),
          expense: Math.max(0, dayExp),
        });
      }
      return buckets;
    }

    // Last 6 months real aggregates
    const [baseY, baseM] = today.split('-').map(Number);
    const buckets: Array<{ label: string; sales: number; expense: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(baseY, (baseM || 1) - 1 - i, 1);
      const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const label = dt.toLocaleString('en-US', { month: 'short' });
      const mSales = round2(
        seen
          .filter((v) => v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft && v.date.startsWith(ym) && v.voucherType === 'sales')
          .reduce((s, v) => s + v.grandTotal, 0) -
          seen
            .filter((v) => v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft && v.date.startsWith(ym) && (v.voucherType === 'sales_return' || v.voucherType === 'credit_note'))
            .reduce((s, v) => s + v.grandTotal, 0)
      );
      const mExp = round2(
        journalEntries
          .filter((j) => j.date.startsWith(ym) && expenseAccountIds.has(j.accountId))
          .reduce((s, j) => s + (j.debit - j.credit), 0)
      );
      buckets.push({
        label,
        sales: Math.max(0, mSales),
        expense: Math.max(0, mExp),
      });
    }
    return buckets;
  }, [chartWindow, vouchers, journalEntries, accounts, today]);

  const maxChartValue = useMemo(() => {
    const peak = Math.max(...chartSeries.map((b) => Math.max(b.sales, b.expense)), 0);
    return peak > 0 ? peak : 1;
  }, [chartSeries]);

  const hasChartActivity = useMemo(
    () => chartSeries.some((b) => b.sales > 0 || b.expense > 0),
    [chartSeries]
  );

  const navigateAccounts = (cat: string) => {
    onSelectAccountCategory(cat);
    setActiveTab('accounts' as MainTab);
  };

  const navigateTransactions = (filter: { status?: string; type?: string }) => {
    onSelectTransactionFilter(filter);
    setActiveTab('transactions' as MainTab);
  };

  const fabActions: Array<{
    key: string;
    label: string;
    icon: React.ReactNode;
    bgClass: string;
    allowed: boolean;
    onClick: () => void;
  }> = [
    {
      key: 'create_invoice',
      label: t.dashboard.fabCreateInvoice,
      icon: <FileText className="w-5 h-5" />,
      bgClass: 'bg-blue-500 hover:bg-blue-600 text-white',
      allowed: can('createInvoices'),
      onClick: () => openVoucherModal('sales'),
    },
    {
      key: 'create_expense',
      label: t.dashboard.fabCreateExpense,
      icon: <Banknote className="w-5 h-5" />,
      bgClass: 'bg-rose-500 hover:bg-rose-600 text-white',
      allowed: can('recordPayments') || can('manageExpenses'),
      onClick: () => openVoucherModal('payment', { mode: 'expense' }),
    },
    {
      key: 'create_purchase',
      label: t.dashboard.fabCreatePurchase,
      icon: <FileSpreadsheet className="w-5 h-5" />,
      bgClass: 'bg-amber-500 hover:bg-amber-600 text-white',
      allowed: can('createInvoices') || can('manageSuppliers'),
      onClick: () => openVoucherModal('purchase'),
    },
    {
      key: 'manufacturing',
      label: isUrdu ? 'مینوفیکچرنگ جرنل' : 'Manufacturing Journal',
      icon: <Factory className="w-5 h-5" />,
      bgClass: 'bg-teal-600 hover:bg-teal-700 text-white',
      allowed: canManufacture,
      onClick: () => setManufacturingOpen(true),
    },
    {
      key: 'receipt_customer',
      label: t.dashboard.fabReceiptFromCustomer,
      icon: <CircleDollarSign className="w-5 h-5" />,
      bgClass: 'bg-emerald-500 hover:bg-emerald-600 text-white',
      allowed: can('recordPayments'),
      onClick: () => openVoucherModal('receipt', { mode: 'customer_receipt' }),
    },
    {
      key: 'payment_supplier',
      label: t.dashboard.fabPaymentToSupplier,
      icon: <Wallet className="w-5 h-5" />,
      bgClass: 'bg-red-600 hover:bg-red-700 text-white',
      allowed: can('recordPayments'),
      onClick: () => openVoucherModal('payment', { mode: 'supplier_payment' }),
    },
    {
      key: 'add_account',
      label: t.dashboard.fabAddAccount,
      icon: <UserPlus className="w-5 h-5" />,
      bgClass: 'bg-purple-500 hover:bg-purple-600 text-white',
      allowed: can('manageAccounts'),
      onClick: () => onOpenAddAccount(),
    },
    {
      key: 'journal',
      label: t.vouchers.journal,
      icon: <FileText className="w-5 h-5" />,
      bgClass: 'bg-slate-600 hover:bg-slate-700 text-white',
      allowed: can('postJournals'),
      onClick: () => openVoucherModal('journal'),
    },
    {
      key: 'contra',
      label: t.vouchers.contra,
      icon: <Landmark className="w-5 h-5" />,
      bgClass: 'bg-cyan-700 hover:bg-cyan-800 text-white',
      allowed: can('recordPayments'),
      onClick: () => openVoucherModal('contra'),
    },
  ].filter((item) => item.allowed);

  return (
    <div className="space-y-4 pb-16">
      {/* AT A GLANCE: sales, profit and stock for the dates chosen below */}
      <div className="app-hero rounded-t-xl rounded-b-3xl bg-gradient-to-br from-[#064E2E] to-[#087C46] text-white p-3 sm:p-4 space-y-3">
        <div className="min-w-0 px-1">
          <h2 dir="auto" className="app-hero-name text-xl font-bold truncate">{business?.businessName || t.tabs.dashboard}</h2>
          <div className="app-hero-title text-xs text-emerald-100">{t.tabs.dashboard} · {formatDate(today)}</div>
        </div>
        <div className="grid grid-cols-3 gap-2" data-testid="glance">
          <HeroStat label={t.dashboard.totalSales} value={formatCurrency(metrics.totalSales, currency)} onClick={() => navigateTransactions({})} />
          <HeroStat label={t.dashboard.profit} value={formatCurrency(metrics.profit, currency)} onClick={() => setActiveTab('reports')} />
          <HeroStat label={t.dashboard.inventoryValue} value={formatCurrency(metrics.inventoryValue, currency)} onClick={() => setActiveTab('inventory')} />
        </div>
      </div>
      <GettingStarted />
      {overdueInstallments.rows.length > 0 && (
        <button
          type="button"
          onClick={() => {
            requestMoreSection('installments');
            setActiveTab('more');
          }}
          data-testid="installment-alert"
          className="w-full text-start bg-red-50 border border-red-300 rounded-2xl px-3.5 py-3 flex items-start gap-3 cursor-pointer hover:bg-red-100"
        >
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <span className="min-w-0 text-sm text-slate-800">
            <span className="block font-semibold">{isUrdu ? 'قسطیں تاخیر سے ہیں' : 'Instalments overdue'}</span>
            <span className="block truncate">
              {overdueInstallments.rows.length} {isUrdu ? 'گاہک' : overdueInstallments.rows.length === 1 ? 'customer' : 'customers'} · {formatCurrency(overdueInstallments.amount, currency)}
            </span>
          </span>
        </button>
      )}
      {budgetAlerts.length > 0 && (
        <button
          type="button"
          onClick={() => {
            requestMoreSection('budgets');
            setActiveTab('more');
          }}
          data-testid="budget-alert"
          className="w-full text-start bg-amber-50 border border-amber-300 rounded-2xl px-3.5 py-3 flex items-start gap-3 cursor-pointer hover:bg-amber-100"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <span className="min-w-0 text-sm text-slate-800">
            <span className="block font-semibold">{isUrdu ? 'خرچ کی حد کا انتباہ' : 'Spending limit warning'}</span>
            {budgetAlerts.slice(0, 3).map((l) => (
              <span key={l.accountId} className={`block truncate ${l.level === 'over' ? 'text-red-700 font-medium' : ''}`}>
                {l.name}: {formatCurrency(l.spent, currency)} / {formatCurrency(l.limit, currency)} ({Math.round(l.ratio * 100)}%)
                {l.level === 'over' ? (isUrdu ? ' — حد پار' : ' — over the limit') : ''}
              </span>
            ))}
            {budgetAlerts.length > 3 && (
              <span className="block text-slate-600">{isUrdu ? `اور ${budgetAlerts.length - 3} مزید` : `and ${budgetAlerts.length - 3} more`}</span>
            )}
          </span>
        </button>
      )}
      {/* BALANCES: one full-width row each on phones and tablets, four boxes on laptops */}
      <section className="app-list grid grid-cols-1 lg:grid-cols-4 gap-2">
        {[
          { category: 'Cash-in-hand', label: t.dashboard.cashInHand, value: metrics.cashTotal, icon: <Banknote className="w-6 h-6" />, tone: 'text-amber-500', tint: 'bg-amber-50', edge: 'border-s-amber-500' },
          { category: 'Bank Accounts', label: t.dashboard.bankAccounts, value: metrics.bankTotal, icon: <Landmark className="w-6 h-6" />, tone: 'text-violet-600', tint: 'bg-violet-50', edge: 'border-s-violet-600' },
          { category: 'Customers', label: t.dashboard.customers, value: metrics.customerTotal, icon: <ArrowDownLeft className="w-6 h-6" />, tone: 'text-green-600', tint: 'bg-green-50', edge: 'border-s-green-600' },
          { category: 'Suppliers', label: t.dashboard.suppliers, value: metrics.supplierTotal, icon: <ArrowUpRight className="w-6 h-6" />, tone: 'text-red-600', tint: 'bg-red-50', edge: 'border-s-red-600' },
        ].map((card) => (
          <button
            key={card.category}
            onClick={() => navigateAccounts(card.category)}
            className={`min-w-0 min-h-[64px] lg:min-h-0 bg-white rounded-2xl shadow-sm border border-slate-200 border-s-4 lg:border-s ${card.edge} lg:border-s-slate-200 px-3 py-2.5 lg:py-3 flex items-center gap-3 lg:gap-2.5 text-start cursor-pointer hover:shadow transition active:scale-[0.98] active:bg-slate-50 lg:active:scale-100 lg:active:bg-white`}
          >
            <span
              className={`shrink-0 w-11 h-11 rounded-2xl flex items-center justify-center ${card.tint} ${card.tone}`}
            >
              {card.icon}
            </span>
            <span className="min-w-0 flex-1 flex flex-wrap items-center justify-between gap-x-3 lg:block">
              <span className="block text-base lg:text-sm text-slate-800 truncate">{card.label}</span>
              <span className="block text-base lg:text-sm font-bold lg:font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                {formatCurrency(card.value, currency)}
              </span>
            </span>
            <ChevronRight className="w-5 h-5 text-slate-400 shrink-0 lg:hidden rtl:rotate-180" />
          </button>
        ))}
      </section>

      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:gap-2">
      {/* INVOICES */}
      <section className="bg-white rounded-2xl shadow-sm border border-slate-200 px-3 pt-2 pb-3">
        <h2 className="text-base text-slate-900">{isUrdu ? 'انوائس' : 'Invoices'}</h2>
        <div className="h-1 bg-red-500 rounded-full my-2" />
        <div className="grid grid-cols-2 text-center divide-x divide-slate-200">
          {[
            { status: 'overdue', count: metrics.overdueCount, amount: metrics.overdueAmount, label: t.dashboard.overdueInvoices, color: 'text-red-600' },
            { status: 'unpaid', count: metrics.unpaidCount, amount: metrics.unpaidAmount, label: t.dashboard.unpaidInvoices, color: 'text-amber-600' },
          ].map((item) => (
            <button
              key={item.status}
              onClick={() => setDueView(item.status as 'overdue' | 'unpaid')}
              data-testid={`due-${item.status}`}
              className="min-w-0 py-1 cursor-pointer hover:bg-slate-50"
            >
              <span className={`block text-base font-bold tabular-nums truncate ${item.color}`}>
                {formatCurrency(item.amount, currency)}
              </span>
              <span className="block text-sm text-slate-800 truncate">
                {item.count} {item.label}
              </span>
            </button>
          ))}
        </div>
      </section>

      <button
        onClick={() => setShowSummary((open) => !open)}
        aria-expanded={showSummary}
        className="w-full min-h-[44px] lg:min-h-[36px] lg:order-last lg:col-span-2 bg-[#087C46] hover:bg-[#066237] text-white text-base lg:text-sm rounded-2xl shadow-sm cursor-pointer"
      >
        {isUrdu ? 'کاروبار کا خلاصہ' : 'Business Summary'}
      </button>

      {/* SHORTCUT TILES */}
      <section className="grid grid-cols-3 gap-2">
        {[
          { key: 'transactions', label: t.dashboard.viewAllTransactions, icon: <Receipt className="w-7 h-7 text-indigo-500" />, onClick: () => navigateTransactions({}) },
          { key: 'reports', label: isUrdu ? 'تمام رپورٹس' : 'All Reports', icon: <BarChart3 className="w-7 h-7 text-cyan-500" />, onClick: () => setActiveTab('reports') },
          { key: 'inventory', label: isUrdu ? 'اسٹاک آئٹمز' : 'Inventory Items', icon: <ShoppingCart className="w-7 h-7 text-orange-500" />, onClick: () => setActiveTab('inventory') },
        ].map((tile) => (
          <button
            key={tile.key}
            onClick={tile.onClick}
            className="min-h-[104px] bg-white rounded-2xl shadow-sm border border-slate-200 px-1.5 py-2 flex flex-col items-center justify-center gap-1.5 cursor-pointer hover:shadow min-w-0"
          >
            <span className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center">{tile.icon}</span>
            <span className="text-[13px] leading-tight text-slate-800 text-center">{tile.label}</span>
          </button>
        ))}
      </section>
      </div>

      {showSummary && (
      <>
      {/* Business Selector & Date Range Filter Strip */}
      <div className="bg-white border border-slate-200 rounded-2xl p-2.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
        <div className="flex items-center gap-2 flex-wrap min-w-0 w-full sm:w-auto">
          <div className="flex items-center gap-1 overflow-x-auto sm:flex-wrap w-full sm:w-auto">
            <Calendar className="w-3.5 h-3.5 text-[#087C46] mx-1 shrink-0 hidden sm:inline" />
            {(
              [
                ['all', t.dashboard.allDates],
                ['today', t.dashboard.today],
                ['week', t.dashboard.thisWeek],
                ['month', t.dashboard.thisMonth],
                ['fy', t.dashboard.fiscalYear],
                ['custom', t.dashboard.customRange],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setPreset(key)}
                className={`min-h-[32px] px-3 py-1 text-xs font-medium rounded-full whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  dateFilter.preset === key
                    ? 'bg-[#087C46] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {dateFilter.preset === 'custom' && (
          <div className="flex items-center gap-2 text-xs">
            <DateField
              value={dateFilter.from}
              onChange={(iso) => setDateFilter({ ...dateFilter, from: iso })}
              aria-label="From date"
              className="border border-slate-300 rounded px-2 py-1 text-[#17251D]"
            />
            <span className="text-slate-400">to</span>
            <DateField
              value={dateFilter.to}
              onChange={(iso) => setDateFilter({ ...dateFilter, to: iso })}
              aria-label="To date"
              className="border border-slate-300 rounded px-2 py-1 text-[#17251D]"
            />
          </div>
        )}

      </div>

      {/* Daily / Weekly / Monthly Performance Strip (100% real Firestore voucher aggregates) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {(
          [
            [isUrdu ? 'آج کا خلاصہ' : 'Daily Summary (Today)', periodPerformance.daily],
            [isUrdu ? 'سات دن کی کارکردگی' : 'Weekly Performance (7 Days)', periodPerformance.weekly],
            [isUrdu ? 'ماہانہ کارکردگی' : 'Monthly Performance', periodPerformance.monthly],
          ] as const
        ).map(([title, stat]) => (
          <div key={title} className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
              <span>{title}</span>
              <span>{stat.count} {isUrdu ? 'اندراج' : 'txns'}</span>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div>
                <div className="text-[10px] text-slate-500">{isUrdu ? 'فروخت' : 'Sales'}</div>
                <div className="text-sm font-bold font-mono-num text-[#087C46]">
                  {formatCurrency(stat.sales, currency)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-500">{isUrdu ? 'ادائیگی / خریداری' : 'Outflow / Purchases'}</div>
                <div className="text-xs font-semibold font-mono-num text-[#17251D]">
                  {formatCurrency(stat.spend, currency)}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Main 2-column Detail Grid on Desktop: Inventory Alerts + Business Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* LEFT COLUMN: INVENTORY VALUE & LOW STOCK ALERTS */}
        <div className="space-y-4">
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="bg-[#F5F8F6] border-b border-slate-200 px-3.5 py-2 flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wide text-slate-700">
                {t.dashboard.inventory}
              </h3>
              <button
                onClick={() => setActiveTab('inventory')}
                className="text-xs font-semibold text-[#087C46] hover:underline cursor-pointer pointer-coarse:min-h-[40px] pointer-coarse:px-2"
              >
                {isUrdu ? 'انوینٹری کھولیں' : 'Open Inventory'}
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              <button
                onClick={() => setActiveTab('inventory')}
                className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between hover:bg-[#F5F8F6] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <Boxes className="w-4 h-4" />
                  </span>
                  <div className="text-left">
                    <div className="text-sm font-medium text-[#17251D]">{t.dashboard.inventoryValue}</div>
                    <div className="text-[11px] text-slate-500">{metrics.productCount} {isUrdu ? 'آئٹمز' : 'items tracked'}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-semibold font-mono-num text-[#17251D]">
                    {formatCurrency(metrics.inventoryValue, currency)}
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>

              <button
                onClick={() => setActiveTab('inventory')}
                className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between hover:bg-[#F5F8F6] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                  <div className="text-left">
                    <div className="text-sm font-medium text-[#17251D]">{t.dashboard.lowStockAlerts}</div>
                    <div className="text-[11px] text-slate-500">{isUrdu ? 'کم از کم حد پر یا اس سے کم آئٹمز' : 'Items at or below minimum stock'}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-sm font-semibold font-mono-num ${
                      metrics.lowStockCount > 0 ? 'text-red-600' : 'text-[#087C46]'
                    }`}
                  >
                    {metrics.lowStockCount} {isUrdu ? 'الرٹس' : 'alerts'}
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN: BUSINESS SUMMARY */}
        <div className="space-y-4">
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="bg-[#F5F8F6] border-b border-slate-200 px-3.5 py-2 flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wide text-slate-700">
                {t.dashboard.additional}
              </h3>
              <button
                onClick={() => setActiveTab('reports')}
                className="text-xs font-semibold text-[#087C46] hover:underline cursor-pointer pointer-coarse:min-h-[40px] pointer-coarse:px-2"
              >
                {isUrdu ? 'مالی رپورٹس' : 'Financial Reports'}
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              <div className="px-3.5 py-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 flex items-center gap-2">
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#087C46]" />
                  {t.dashboard.totalSales}
                </span>
                <span className="text-xs font-semibold font-mono-num text-[#17251D]">
                  {formatCurrency(metrics.totalSales, currency)}
                </span>
              </div>
              <div className="px-3.5 py-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 flex items-center gap-2">
                  <ArrowDownLeft className="w-3.5 h-3.5 text-orange-600" />
                  {t.dashboard.totalPurchases}
                </span>
                <span className="text-xs font-semibold font-mono-num text-[#17251D]">
                  {formatCurrency(metrics.totalPurchases, currency)}
                </span>
              </div>
              <div className="px-3.5 py-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 flex items-center gap-2">
                  <TrendingUp className="w-3.5 h-3.5 text-blue-600" />
                  {t.dashboard.income}
                </span>
                <span className="text-xs font-semibold font-mono-num text-[#17251D]">
                  {formatCurrency(metrics.income, currency)}
                </span>
              </div>
              <div className="px-3.5 py-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 flex items-center gap-2">
                  <TrendingDown className="w-3.5 h-3.5 text-red-600" />
                  {t.dashboard.expenses}
                </span>
                <span className="text-xs font-semibold font-mono-num text-[#17251D]">
                  {formatCurrency(metrics.expenses, currency)}
                </span>
              </div>
              <div className="px-3.5 py-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 flex items-center gap-2">
                  <Receipt className="w-3.5 h-3.5 text-[#087C46]" />
                  {t.dashboard.grossProfit}
                </span>
                <span
                  className={`text-xs font-bold font-mono-num ${
                    metrics.grossProfit >= 0 ? 'text-[#087C46]' : 'text-red-600'
                  }`}
                >
                  {formatCurrency(metrics.grossProfit, currency)}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between bg-emerald-50/50">
                <span className="text-xs font-bold text-[#17251D]">{t.dashboard.profit}</span>
                <span
                  className={`text-sm font-bold font-mono-num ${
                    metrics.profit >= 0 ? 'text-[#087C46]' : 'text-red-600'
                  }`}
                >
                  {formatCurrency(metrics.profit, currency)}
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* SALES & EXPENSES CHART (100% Real Data Bar Comparison) */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="bg-[#F5F8F6] border-b border-slate-200 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#087C46]" />
            <h3 className="text-xs font-bold tracking-wide text-slate-700">
              {isUrdu ? 'فروخت بمقابلہ اخراجات' : 'SALES VS. EXPENSES'}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-3 text-[11px] text-slate-600 mr-2">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#087C46] inline-block" /> {isUrdu ? 'فروخت' : 'Sales'}
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-orange-500 inline-block" /> {isUrdu ? 'اخراجات' : 'Expenses'}
              </span>
            </div>
            <div className="flex items-center bg-slate-200/70 p-0.5 rounded text-[11px] font-semibold">
              <button
                onClick={() => setChartWindow('weekly')}
                className={`px-2 py-0.5 rounded cursor-pointer pointer-coarse:min-h-[36px] pointer-coarse:px-3 ${
                  chartWindow === 'weekly' ? 'bg-white text-[#087C46] shadow-xs' : 'text-slate-600'
                }`}
              >
                {isUrdu ? '7 دن' : '7 Days'}
              </button>
              <button
                onClick={() => setChartWindow('monthly')}
                className={`px-2 py-0.5 rounded cursor-pointer pointer-coarse:min-h-[36px] pointer-coarse:px-3 ${
                  chartWindow === 'monthly' ? 'bg-white text-[#087C46] shadow-xs' : 'text-slate-600'
                }`}
              >
                {isUrdu ? '6 مہینے' : '6 Months'}
              </button>
            </div>
          </div>
        </div>

        <div className="p-3.5">
          {!hasChartActivity ? (
            <div className="py-6 text-center text-xs text-slate-500">
              {isUrdu
                ? 'اس مدت میں ابھی کوئی فروخت یا خرچہ درج نہیں۔'
                : `No sales or expense postings recorded for this ${chartWindow === 'weekly' ? '7-day' : '6-month'} window yet.`}
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-2 items-end h-32 pt-2" style={{ gridTemplateColumns: `repeat(${chartSeries.length}, minmax(0, 1fr))` }}>
              {chartSeries.map((pt) => {
                const salesH = Math.max(pt.sales > 0 ? 6 : 2, Math.round((pt.sales / maxChartValue) * 100));
                const expH = Math.max(pt.expense > 0 ? 6 : 2, Math.round((pt.expense / maxChartValue) * 100));
                return (
                  <div key={pt.label} className="flex flex-col items-center h-full justify-end gap-1">
                    <div className="w-full flex items-end justify-center gap-1 flex-1">
                      <div
                        title={`Sales: ${formatNumber(pt.sales)}`}
                        className="w-3 sm:w-4 bg-[#087C46] rounded-t transition-all"
                        style={{ height: `${salesH}%` }}
                      />
                      <div
                        title={`Expenses: ${formatNumber(pt.expense)}`}
                        className="w-3 sm:w-4 bg-orange-500 rounded-t transition-all"
                        style={{ height: `${expH}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-mono-num text-slate-500 whitespace-nowrap">
                      {pt.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* RECENT TRANSACTIONS */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="bg-[#F5F8F6] border-b border-slate-200 px-3.5 py-2 flex items-center justify-between">
          <h3 className="text-xs font-bold tracking-wide text-slate-700">
            {t.dashboard.recentTransactions}
          </h3>
          <button
            onClick={() => navigateTransactions({})}
            className="text-xs font-semibold text-[#087C46] hover:underline cursor-pointer pointer-coarse:min-h-[40px] pointer-coarse:px-2"
          >
            {t.dashboard.viewAllTransactions}
          </button>
        </div>
        {filteredVouchers.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-slate-500">
            {t.common.noRecords}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredVouchers.slice(0, 8).map((v) => (
              <div key={v.id} className="flex items-stretch">
              <button
                onClick={() => navigateTransactions({})}
                className="flex-1 min-w-0 min-h-[52px] px-3.5 py-2.5 flex items-center justify-between hover:bg-[#F5F8F6] text-left cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#17251D] truncate">
                    <AccountLink
                      id={v.partyAccountId || v.primaryAccountId}
                      name={v.partyName || v.primaryAccountName || voucherLabel(v, t.vouchers)}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatDate(v.date)} · #{v.voucherNumber} · {voucherLabel(v, t.vouchers)}
                  </div>
                </div>
                <div className="text-right shrink-0 ml-3">
                  <div className="text-sm font-semibold font-mono-num text-[#17251D]">
                    {formatCurrency(v.grandTotal, currency)}
                  </div>
                  {(v.voucherType === 'sales' || v.voucherType === 'purchase') && (
                    <div
                      className={`text-[10px] font-semibold uppercase ${
                        v.status === 'paid'
                          ? 'text-[#087C46]'
                          : v.status === 'partial'
                          ? 'text-orange-600'
                          : 'text-red-600'
                      }`}
                    >
                      {v.status}
                    </div>
                  )}
                </div>
              </button>
              {(can('createInvoices') || can('postJournals')) &&
                v.status !== 'cancelled' && v.status !== 'draft' && !v.isDraft &&
                (isManufacturing(v) ? can('manageInventory') : canCorrectVoucher(v)) && (
                  <button
                    type="button"
                    title="Edit"
                    aria-label="Edit entry"
                    onClick={() => {
                      if (isManufacturing(v)) {
                        setManufacturingReplaces(v);
                        setManufacturingOpen(true);
                      } else void correctVoucher(activeBusinessId || '', v, openVoucherModal);
                    }}
                    className="w-11 shrink-0 flex items-center justify-center text-slate-500 hover:bg-[#F5F8F6] cursor-pointer"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      </>
      )}

      {/* 4. EXPANDABLE FLOATING ACTION BUTTON (FAB) */}
      {fabActions.length > 0 && (
        <>
          {fabOpen && <BackCloses close={() => setFabOpen(false)} />}
          {fabOpen && (
            <div
              onClick={() => setFabOpen(false)}
              aria-hidden="true"
              className="fixed inset-0 !m-0 z-40 bg-slate-900/40 backdrop-blur-[1px] no-print fab-fade"
            />
          )}

          <div
            data-tour="add"
            className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6 z-50 flex flex-col gap-2.5 no-print ${
              isUrdu ? 'left-4 lg:left-2 items-start' : 'right-4 lg:right-2 items-end'
            }`}
          >
            {fabOpen && (
              <div
                  role="menu"
                  aria-label="Quick accounting actions"
                  className={`flex flex-col gap-2.5 mb-1 p-1 overflow-y-auto overscroll-contain max-h-[calc(100dvh-13rem)] lg:max-h-[calc(100dvh-9rem)] [@media(max-height:700px)]:gap-1.5 ${isUrdu ? 'items-start' : 'items-end'}`}
                >
                  {fabActions.map((action, idx) => (
                    <button
                      key={action.key}
                      type="button"
                      role="menuitem"
                      style={{ animationDelay: `${(fabActions.length - 1 - idx) * 25}ms` }}
                      onClick={() => {
                        setFabOpen(false);
                        action.onClick();
                      }}
                      className={`fab-item group flex items-center gap-3 cursor-pointer focus:outline-none ${
                        isUrdu ? 'flex-row-reverse' : 'flex-row'
                      }`}
                    >
                      <span className="bg-white text-[#17251D] text-xs sm:text-sm font-semibold px-3.5 py-2 rounded-2xl shadow-md border border-slate-200/90 whitespace-nowrap group-hover:bg-[#F5F8F6] transition-colors">
                        {action.label}
                      </span>
                      <span
                        className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center shadow-lg ring-2 ring-white/90 shrink-0 transition-transform duration-150 group-hover:scale-105 group-active:scale-95 ${action.bgClass}`}
                      >
                        {action.icon}
                      </span>
                    </button>
                  ))}
                </div>
            )}

            <button
              type="button"
              onClick={() => setFabOpen((prev) => !prev)}
              aria-expanded={fabOpen}
              aria-label={fabOpen ? 'Close quick actions menu' : 'Open quick actions menu'}
              className={`app-fab w-14 h-14 rounded-full flex items-center justify-center shadow-xl ring-2 ring-white/80 transition-all duration-200 cursor-pointer active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087C46] ${
                fabOpen
                  ? 'bg-rose-500 hover:bg-rose-600 text-white'
                  : 'bg-[#D9433B] hover:bg-[#c0372f] text-white'
              }`}
            >
              <span
                style={{ transform: `rotate(${fabOpen ? 90 : 0}deg)`, transition: 'transform 0.18s' }}
                className="flex items-center justify-center"
              >
                {fabOpen ? <X className="w-6 h-6" /> : <Plus className="w-7 h-7" />}
              </span>
            </button>
          </div>
        </>
      )}

      {dueView && (
        <Suspense fallback={null}>
        <DueClientsModal
          kind={dueView}
          rows={dueClients(vouchers, dueView, today)}
          currency={currency}
          isUrdu={isUrdu}
          formatDate={formatDate}
          onClose={() => setDueView(null)}
          onMarkPaid={
            can('recordPayments') && activeBusinessId
              ? (row) => void Promise.all(row.vouchers.map((v) => setVoucherPaidMark(activeBusinessId, v, true))).catch((e) => window.alert(getFriendlyErrorMessage(e)))
              : undefined
          }
          onOpenClient={(accountId) => {
            setDueView(null);
            openAccount(accountId);
          }}
          onViewInvoices={() => {
            const kind = dueView;
            setDueView(null);
            navigateTransactions({ status: kind, type: 'sales' });
          }}
        />
        </Suspense>
      )}

      {manufacturingOpen && (
        <Suspense fallback={null}>
          <ManufacturingJournal
            replaces={manufacturingReplaces}
            onClose={(saved) => {
              setManufacturingOpen(false);
              setManufacturingReplaces(undefined);
              // Show the saved journal in the list.
              if (saved) navigateTransactions({ type: 'manufacturing' });
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
