import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  Calendar,
  ChevronRight,
  CircleDollarSign,
  FileSpreadsheet,
  FileText,
  Landmark,
  Package,
  Plus,
  Receipt,
  ShoppingBag,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  Truck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { formatCurrency, formatNumber, generateFinancialReports } from '../lib/accountingEngine';
import { MainTab, round2, todayISO, Voucher, VoucherType } from '../types/accounting';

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
    dateFilter,
    setDateFilter,
    setActiveTab,
    openVoucherModal,
    can,
    t,
  } = useBook();

  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);
  const [chartWindow, setChartWindow] = useState<'weekly' | 'monthly'>('weekly');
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
    const filteredPosted = filteredVouchers.filter(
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
      dateFrom: dateFilter.from || undefined,
      dateTo: dateFilter.to || undefined,
    });

    const totalIncome = round2(
      accountsWithBalances
        .filter((a) => a.category === 'Income Accounts')
        .reduce((s, a) => s + a.displayBalance, 0)
    );
    const totalExpenses = round2(
      accountsWithBalances
        .filter((a) => a.category === 'Expense Accounts')
        .reduce((s, a) => s + a.displayBalance, 0)
    );

    const inventoryValue = round2(
      products.reduce((s, p) => s + Math.max(0, p.currentStock) * p.purchaseRate, 0)
    );
    const lowStockCount = products.filter((p) => p.currentStock <= p.minStock).length;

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
    dateFilter,
    today,
  ]);

  // Real Daily / Weekly / Monthly performance strip from real database vouchers
  const periodPerformance = useMemo(() => {
    const calcWindow = (fromDate: string, toDate: string) => {
      const slice = vouchers.filter(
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
      const spend = round2(
        slice
          .filter((v) => v.voucherType === 'purchase' || v.voucherType === 'payment')
          .reduce((s, v) => s + v.grandTotal, 0)
      );
      const collected = round2(
        slice
          .filter((v) => v.voucherType === 'sales' || v.voucherType === 'receipt')
          .reduce((s, v) => s + (v.voucherType === 'receipt' ? v.grandTotal : v.paidAmount), 0)
      );
      return { sales, spend, collected, count: slice.length };
    };

    return {
      daily: calcWindow(today, today),
      weekly: calcWindow(weekStart, today),
      monthly: calcWindow(`${monthPrefix}-01`, today),
    };
  }, [vouchers, today, weekStart, monthPrefix]);

  // Real Sales & Expense Chart Series from real vouchers & journalEntries
  const chartSeries = useMemo(() => {
    const expenseAccountIds = new Set(
      accounts.filter((a) => a.category === 'Expense Accounts').map((a) => a.id)
    );

    if (chartWindow === 'weekly') {
      const buckets: Array<{ label: string; sales: number; expense: number }> = [];
      for (let i = 6; i >= 0; i--) {
        const d = addDaysISO(today, -i);
        const daySales = round2(
          vouchers
            .filter((v) => v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft && v.date === d && v.voucherType === 'sales')
            .reduce((s, v) => s + v.grandTotal, 0) -
            vouchers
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
        vouchers
          .filter((v) => v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft && v.date.startsWith(ym) && v.voucherType === 'sales')
          .reduce((s, v) => s + v.grandTotal, 0) -
          vouchers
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

  const quickActions: Array<{ label: string; short: string; type: VoucherType; color: string }> = [
    { label: t.vouchers.sales, short: 'Sales', type: 'sales', color: 'text-[#087C46]' },
    { label: t.vouchers.purchase, short: 'Purchase', type: 'purchase', color: 'text-orange-600' },
    { label: t.vouchers.receipt, short: 'Receipt', type: 'receipt', color: 'text-blue-600' },
    { label: t.vouchers.payment, short: 'Payment', type: 'payment', color: 'text-red-600' },
    { label: t.vouchers.contra, short: 'Contra', type: 'contra', color: 'text-teal-700' },
    { label: t.vouchers.journal, short: 'Journal', type: 'journal', color: 'text-slate-700' },
  ];

  const todayPurchases = round2(
    vouchers
      .filter((v) => v.date === today && v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft)
      .reduce(
        (sum, v) =>
          sum +
          (v.voucherType === 'purchase'
            ? v.grandTotal
            : v.voucherType === 'purchase_return' || v.voucherType === 'debit_note'
              ? -v.grandTotal
              : 0),
        0
      )
  );

  const short = (label: string) => label.replace(/ Voucher$/, '');
  const menuItems = [
    { key: 'sales', label: short(t.vouchers.sales), icon: <ShoppingCart className="w-5 h-5" />, tone: 'bg-[#087C46]', allowed: can('createInvoices'), onClick: () => openVoucherModal('sales') },
    { key: 'purchase', label: short(t.vouchers.purchase), icon: <ShoppingBag className="w-5 h-5" />, tone: 'bg-orange-500', allowed: can('createInvoices') || can('manageSuppliers'), onClick: () => openVoucherModal('purchase') },
    { key: 'receipt', label: short(t.vouchers.receipt), icon: <CircleDollarSign className="w-5 h-5" />, tone: 'bg-blue-500', allowed: can('recordPayments'), onClick: () => openVoucherModal('receipt') },
    { key: 'payment', label: short(t.vouchers.payment), icon: <Wallet className="w-5 h-5" />, tone: 'bg-red-500', allowed: can('recordPayments'), onClick: () => openVoucherModal('payment') },
    { key: 'expense', label: isUrdu ? 'اخراجات' : 'Expense', icon: <Banknote className="w-5 h-5" />, tone: 'bg-rose-500', allowed: can('recordPayments') || can('manageExpenses'), onClick: () => openVoucherModal('payment', { mode: 'expense' }) },
    { key: 'journal', label: short(t.vouchers.journal), icon: <FileSpreadsheet className="w-5 h-5" />, tone: 'bg-slate-600', allowed: can('postJournals'), onClick: () => openVoucherModal('journal') },
    { key: 'contra', label: short(t.vouchers.contra), icon: <ArrowLeftRight className="w-5 h-5" />, tone: 'bg-teal-600', allowed: can('postJournals'), onClick: () => openVoucherModal('contra') },
    { key: 'accounts', label: t.tabs.accounts, icon: <BookOpen className="w-5 h-5" />, tone: 'bg-indigo-500', allowed: true, onClick: () => navigateAccounts('All') },
    { key: 'add', label: t.dashboard.fabAddAccount, icon: <UserPlus className="w-5 h-5" />, tone: 'bg-purple-500', allowed: can('manageAccounts'), onClick: () => onOpenAddAccount() },
    { key: 'items', label: t.tabs.inventory, icon: <Package className="w-5 h-5" />, tone: 'bg-amber-500', allowed: true, onClick: () => setActiveTab('inventory') },
    { key: 'transactions', label: t.tabs.transactions, icon: <Receipt className="w-5 h-5" />, tone: 'bg-cyan-600', allowed: true, onClick: () => navigateTransactions({}) },
    { key: 'reports', label: t.tabs.reports, icon: <BarChart3 className="w-5 h-5" />, tone: 'bg-emerald-600', allowed: true, onClick: () => setActiveTab('reports') },
  ].filter((item) => item.allowed);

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
  ].filter((item) => item.allowed);

  return (
    <div className="space-y-4 pb-16">
      {/* Business Selector & Date Range Filter Strip */}
      <div className="bg-white border border-slate-200 rounded-md p-2.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
        <div className="flex items-center gap-2 flex-wrap min-w-0 w-full sm:w-auto">
          <button
            onClick={() => setActiveTab('more')}
            className="min-h-[34px] px-2.5 py-1 bg-[#F5F8F6] hover:bg-emerald-50 border border-slate-200 rounded hidden sm:flex items-center gap-2 text-xs cursor-pointer transition-colors"
            title="Manage Business Profile & Settings"
          >
            <Building2 className="w-3.5 h-3.5 text-[#087C46] shrink-0" />
            <span className="font-bold text-[#17251D] truncate max-w-[160px]">
              {business?.businessName || 'My Business'}
            </span>
            <span className="text-slate-400">·</span>
            <span className="font-mono-num font-semibold text-[#087C46]">{currency}</span>
          </button>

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
                className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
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
            <input
              type="date"
              value={dateFilter.from}
              onChange={(e) => setDateFilter({ ...dateFilter, from: e.target.value })}
              className="border border-slate-300 rounded px-2 py-1 text-[#17251D]"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={dateFilter.to}
              onChange={(e) => setDateFilter({ ...dateFilter, to: e.target.value })}
              className="border border-slate-300 rounded px-2 py-1 text-[#17251D]"
            />
          </div>
        )}

        <div className="relative ml-auto hidden sm:block">
          <button
            onClick={() => setQuickMenuOpen((v) => !v)}
            className="min-h-[36px] px-3 py-1.5 bg-[#087C46] hover:bg-[#066237] text-white text-xs font-semibold rounded flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            {t.dashboard.quickAdd}
          </button>

          {quickMenuOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setQuickMenuOpen(false)} />
              <div className="absolute right-0 mt-1 w-48 bg-white border border-slate-200 rounded-md shadow-lg z-40 py-1">
                {quickActions.map((qa) => (
                  <button
                    key={qa.type}
                    onClick={() => {
                      setQuickMenuOpen(false);
                      openVoucherModal(qa.type);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-medium text-[#17251D] hover:bg-[#F5F8F6] flex items-center justify-between cursor-pointer"
                  >
                    <span>{qa.label}</span>
                    <Plus className={`w-3.5 h-3.5 ${qa.color}`} />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* MONEY SUMMARY: what is available and what happened today */}
      <section className="rounded-2xl bg-gradient-to-br from-[#087C46] to-[#055c34] text-white p-4 sm:p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-emerald-100">{isUrdu ? 'دستیاب رقم (نقد + بینک)' : 'Available money (cash + bank)'}</p>
            <p className="text-3xl sm:text-4xl font-extrabold font-mono-num tabular-nums mt-1 break-words">
              {formatCurrency(round2(metrics.cashTotal + metrics.bankTotal), currency)}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 w-full sm:w-auto">
            <button
              onClick={() => navigateTransactions({ type: 'sales' })}
              className="bg-white/10 hover:bg-white/20 rounded-xl px-3 py-2 text-left cursor-pointer sm:min-w-[170px]"
            >
              <span className="block text-[11px] text-emerald-100">{isUrdu ? 'آج کی فروخت' : "Today's sales"}</span>
              <span className="block text-base font-bold font-mono-num tabular-nums">
                {formatCurrency(periodPerformance.daily.sales, currency)}
              </span>
            </button>
            <button
              onClick={() => navigateTransactions({ type: 'purchase' })}
              className="bg-white/10 hover:bg-white/20 rounded-xl px-3 py-2 text-left cursor-pointer sm:min-w-[170px]"
            >
              <span className="block text-[11px] text-emerald-100">{isUrdu ? 'آج کی خریداری' : "Today's purchases"}</span>
              <span className="block text-base font-bold font-mono-num tabular-nums">{formatCurrency(todayPurchases, currency)}</span>
            </button>
          </div>
        </div>
      </section>

      {/* BALANCES */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {[
          { category: 'Cash-in-hand', label: t.dashboard.cashInHand, value: metrics.cashTotal, icon: <Banknote className="w-5 h-5" />, tone: 'bg-rose-50 text-rose-600' },
          { category: 'Bank Accounts', label: t.dashboard.bankAccounts, value: metrics.bankTotal, icon: <Landmark className="w-5 h-5" />, tone: 'bg-blue-50 text-blue-600' },
          { category: 'Customers', label: t.dashboard.customers, value: metrics.customerTotal, icon: <Users className="w-5 h-5" />, tone: 'bg-purple-50 text-purple-600' },
          { category: 'Suppliers', label: t.dashboard.suppliers, value: metrics.supplierTotal, icon: <Truck className="w-5 h-5" />, tone: 'bg-amber-50 text-amber-600' },
        ].map((card) => (
          <button
            key={card.category}
            onClick={() => navigateAccounts(card.category)}
            className="bg-white border border-slate-200 hover:border-[#087C46]/60 hover:shadow-sm rounded-2xl p-3 sm:p-4 text-left transition-all cursor-pointer min-w-0"
          >
            <span className="flex items-center justify-between">
              <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${card.tone}`}>{card.icon}</span>
              <ChevronRight className="w-4 h-4 text-slate-300" />
            </span>
            <span className="block text-xs text-slate-500 mt-2.5 truncate">{card.label}</span>
            <span className="block text-[15px] sm:text-lg font-extrabold font-mono-num tabular-nums text-[#17251D] truncate">
              {formatCurrency(card.value, currency)}
            </span>
          </button>
        ))}
      </section>

      {/* APP MENU: one tap to every common task */}
      <section className="bg-white border border-slate-200 rounded-2xl p-2 sm:p-3">
        <div className="grid grid-cols-4 sm:grid-cols-6 gap-1">
          {menuItems.map((item) => (
            <button
              key={item.key}
              onClick={item.onClick}
              className="min-h-[84px] rounded-xl flex flex-col items-center justify-center gap-1.5 px-1 py-2 hover:bg-[#F5F8F6] active:scale-95 transition cursor-pointer min-w-0"
            >
              <span className={`w-11 h-11 rounded-2xl flex items-center justify-center text-white shadow-sm ${item.tone}`}>{item.icon}</span>
              <span className="text-[11px] sm:text-xs font-semibold text-[#17251D] text-center leading-tight w-full truncate">
                {item.label}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* MONEY TO CHASE */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
        {[
          { status: 'overdue', count: metrics.overdueCount, amount: metrics.overdueAmount, label: t.dashboard.overdueInvoices, empty: 'No overdue invoices', hint: 'Past due date · Tap to review', color: 'text-red-600', tone: 'bg-red-50 text-red-600' },
          { status: 'unpaid', count: metrics.unpaidCount, amount: metrics.unpaidAmount, label: t.dashboard.unpaidInvoices, empty: 'All invoices paid', hint: 'Remaining balance · Tap to view', color: 'text-amber-600', tone: 'bg-amber-50 text-amber-600' },
        ].map((row) => (
          <button
            key={row.status}
            onClick={() => navigateTransactions({ status: row.status, type: 'sales' })}
            className="bg-white border border-slate-200 hover:border-[#087C46]/60 rounded-2xl p-3 flex items-center justify-between gap-3 text-left cursor-pointer min-w-0"
          >
            <span className="flex items-center gap-3 min-w-0">
              <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${row.tone}`}>
                <FileText className="w-5 h-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[#17251D] truncate">
                  <span className={`font-mono-num font-bold mr-1 ${row.color}`}>{row.count}</span>
                  {row.label}
                </span>
                <span className="block text-[11px] text-slate-500 truncate">{row.count > 0 ? row.hint : row.empty}</span>
              </span>
            </span>
            <span className={`text-sm font-bold font-mono-num tabular-nums shrink-0 ${row.amount > 0 ? row.color : 'text-slate-700'}`}>
              {formatCurrency(row.amount, currency)}
            </span>
          </button>
        ))}
      </section>

      {/* Empty Business Onboarding Prompt */}
      {vouchers.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#17251D]">{t.dashboard.emptyStateTitle}</h2>
            <p className="text-xs text-slate-600 mt-0.5">{t.dashboard.emptyStateDesc}</p>
          </div>
          <button
            onClick={() => openVoucherModal('sales')}
            className="min-h-[40px] px-4 py-2 bg-[#087C46] hover:bg-[#066237] text-white text-xs font-semibold rounded whitespace-nowrap shrink-0 cursor-pointer"
          >
            + {t.dashboard.createFirstSale}
          </button>
        </div>
      )}

      {/* Daily / Weekly / Monthly Performance Strip (100% real Firestore voucher aggregates) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {(
          [
            ['Daily Summary (Today)', periodPerformance.daily],
            ['Weekly Performance (7 Days)', periodPerformance.weekly],
            ['Monthly Performance', periodPerformance.monthly],
          ] as const
        ).map(([title, stat]) => (
          <div key={title} className="bg-white border border-slate-200 rounded-md px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
              <span>{title}</span>
              <span>{stat.count} txns</span>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div>
                <div className="text-[10px] text-slate-500">Sales</div>
                <div className="text-sm font-bold font-mono-num text-[#087C46]">
                  {formatCurrency(stat.sales, currency)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-500">Outflow / Purchases</div>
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
          <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="bg-[#F5F8F6] border-b border-slate-200 px-3.5 py-2 flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wide text-slate-700">
                {t.dashboard.inventory}
              </h3>
              <button
                onClick={() => setActiveTab('inventory')}
                className="text-xs font-semibold text-[#087C46] hover:underline cursor-pointer"
              >
                Open Inventory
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
                    <div className="text-[11px] text-slate-500">{metrics.productCount} items tracked</div>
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
                    <div className="text-[11px] text-slate-500">Items at or below minimum stock</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-sm font-semibold font-mono-num ${
                      metrics.lowStockCount > 0 ? 'text-red-600' : 'text-[#087C46]'
                    }`}
                  >
                    {metrics.lowStockCount} alerts
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN: BUSINESS SUMMARY */}
        <div className="space-y-4">
          <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="bg-[#F5F8F6] border-b border-slate-200 px-3.5 py-2 flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wide text-slate-700">
                {t.dashboard.additional}
              </h3>
              <button
                onClick={() => setActiveTab('reports')}
                className="text-xs font-semibold text-[#087C46] hover:underline cursor-pointer"
              >
                Financial Reports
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
                  <Receipt className="w-3.5 h-3.5 text-[#00A86B]" />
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
      <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="bg-[#F5F8F6] border-b border-slate-200 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#087C46]" />
            <h3 className="text-xs font-bold tracking-wide text-slate-700">
              SALES VS. EXPENSES
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-3 text-[11px] text-slate-600 mr-2">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#087C46] inline-block" /> Sales
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-orange-500 inline-block" /> Expenses
              </span>
            </div>
            <div className="flex items-center bg-slate-200/70 p-0.5 rounded text-[11px] font-semibold">
              <button
                onClick={() => setChartWindow('weekly')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  chartWindow === 'weekly' ? 'bg-white text-[#087C46] shadow-xs' : 'text-slate-600'
                }`}
              >
                7 Days
              </button>
              <button
                onClick={() => setChartWindow('monthly')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  chartWindow === 'monthly' ? 'bg-white text-[#087C46] shadow-xs' : 'text-slate-600'
                }`}
              >
                6 Months
              </button>
            </div>
          </div>
        </div>

        <div className="p-3.5">
          {!hasChartActivity ? (
            <div className="py-6 text-center text-xs text-slate-500">
              No sales or expense postings recorded for this {chartWindow === 'weekly' ? '7-day' : '6-month'} window yet.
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
      <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="bg-[#F5F8F6] border-b border-slate-200 px-3.5 py-2 flex items-center justify-between">
          <h3 className="text-xs font-bold tracking-wide text-slate-700">
            {t.dashboard.recentTransactions}
          </h3>
          <button
            onClick={() => navigateTransactions({})}
            className="text-xs font-semibold text-[#087C46] hover:underline cursor-pointer"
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
              <button
                key={v.id}
                onClick={() => navigateTransactions({})}
                className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between hover:bg-[#F5F8F6] text-left cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#17251D] truncate">
                    {v.partyName || v.primaryAccountName || t.vouchers[v.voucherType]}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatDate(v.date)} · #{v.voucherNumber} · {t.vouchers[v.voucherType]}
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
            ))}
          </div>
        )}
      </section>

      {/* 4. EXPANDABLE FLOATING ACTION BUTTON (FAB) */}
      {fabActions.length > 0 && (
        <>
          <AnimatePresence>
            {fabOpen && (
              <motion.div
                key="fab-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setFabOpen(false)}
                aria-hidden="true"
                className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px] no-print"
              />
            )}
          </AnimatePresence>

          <div
            className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6 z-50 flex flex-col gap-2.5 no-print ${
              isUrdu ? 'left-4 lg:left-6 items-start' : 'right-4 lg:right-6 items-end'
            }`}
          >
            <AnimatePresence>
              {fabOpen && (
                <motion.div
                  key="fab-menu"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 12 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  role="menu"
                  aria-label="Quick accounting actions"
                  className={`flex flex-col gap-2.5 mb-1 ${isUrdu ? 'items-start' : 'items-end'}`}
                >
                  {fabActions.map((action, idx) => (
                    <motion.button
                      key={action.key}
                      type="button"
                      role="menuitem"
                      initial={{ opacity: 0, y: 10, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.96 }}
                      transition={{
                        duration: 0.16,
                        delay: (fabActions.length - 1 - idx) * 0.025,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      onClick={() => {
                        setFabOpen(false);
                        action.onClick();
                      }}
                      className={`group flex items-center gap-3 cursor-pointer focus:outline-none ${
                        isUrdu ? 'flex-row-reverse' : 'flex-row'
                      }`}
                    >
                      <span className="bg-white text-[#17251D] text-xs sm:text-sm font-semibold px-3.5 py-2 rounded-md shadow-md border border-slate-200/90 whitespace-nowrap group-hover:bg-[#F5F8F6] transition-colors">
                        {action.label}
                      </span>
                      <span
                        className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center shadow-lg ring-2 ring-white/90 shrink-0 transition-transform duration-150 group-hover:scale-105 group-active:scale-95 ${action.bgClass}`}
                      >
                        {action.icon}
                      </span>
                    </motion.button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            <button
              type="button"
              onClick={() => setFabOpen((prev) => !prev)}
              aria-expanded={fabOpen}
              aria-label={fabOpen ? 'Close quick actions menu' : 'Open quick actions menu'}
              className={`w-14 h-14 rounded-full flex items-center justify-center shadow-xl ring-2 ring-white/80 transition-all duration-200 cursor-pointer active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087C46] ${
                fabOpen
                  ? 'bg-rose-500 hover:bg-rose-600 text-white'
                  : 'bg-[#087C46] hover:bg-[#066237] text-white'
              }`}
            >
              <motion.span
                animate={{ rotate: fabOpen ? 90 : 0 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="flex items-center justify-center"
              >
                {fabOpen ? <X className="w-6 h-6" /> : <Plus className="w-7 h-7" />}
              </motion.span>
            </button>
          </div>
        </>
      )}
    </div>
  );
};
