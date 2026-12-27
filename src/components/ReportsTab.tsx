import { BalanceSheetView } from './BalanceSheetView';
import { DateField } from './DateField';
import { buildBalanceSheet } from '../lib/balanceSheet';
import { buildRegister, registerTable } from '../lib/registers';
import { RegisterView } from './RegisterView';
import React, { Suspense, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Boxes,
  Calendar,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Layers,
  PieChart,
  Receipt,
  Scale,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useBook, useFormatDate } from '../context/BookContext';
import { useSubPage } from '../lib/useSubPage';
import { TabHeader } from './TabHeader';
import { ReportTable, SummaryCards, StatementView, type ReportLayout } from './ReportViews';
import { buildCashFlow, buildProfitAndLoss, buildTradingAccount, statementRows, type Statement } from '../lib/statements';
import { summarizeProduction, voucherLabel } from '../lib/manufacturing';
import { buildSalesTaxRegister } from '../lib/salesTax';
import {
  ReportPeriodPreset,
  buildAccountLedger,
  computeInventoryValuation,
  computeReportPeriod,
  formatCurrency,
  formatNumber,
  generateAgingReport,
  generateCashFlowStatement,
  generateExpenseAnalytics,
  generateLedgerExpenseAnalytics,
  generateFinancialReports,
  generateProductAndCustomerAnalytics,
  isService,
  previousPeriod,
} from '../lib/accountingEngine';
import { payrollReport, pieceReport } from '../lib/workReports';
import { exportReportCSV, exportReportExcel, exportReportPDF } from '../lib/exportUtils';
import { productsAsOf } from '../lib/stockAsOf';
import { round2, todayISO } from '../types/accounting';
import { SearchSelect } from './SearchSelect';

type ReportKey =
  | 'trial_balance'
  | 'profit_loss'
  | 'balance_sheet'
  | 'cash_flow'
  | 'expense_report'
  | 'aging_report'
  | 'product_profitability'
  | 'party_analytics'
  | 'inventory_valuation'
  | 'tax_report'
  | 'sales_tax_register'
  | 'trading_account'
  | 'day_book'
  | 'cash_book'
  | 'bank_book'
  | 'account_ledger'
  | 'sales_report'
  | 'purchase_report'
  | 'production_report'
  | 'payroll_report'
  | 'piece_report'
  | 'data_check';

const REPORT_MENU: Array<{
  key: ReportKey;
  title: string;
  desc: string;
  icon: React.ReactNode;
  color: string;
}> = [
  { key: 'trial_balance', title: '1. Trial Balance', desc: 'All Debit & Credit account totals', icon: <Scale className="w-4 h-4" />, color: 'bg-blue-50 text-blue-700' },
  { key: 'profit_loss', title: '2. Profit & Loss Statement', desc: 'Gross Profit, Income, Expenses & Net Profit', icon: <TrendingUp className="w-4 h-4" />, color: 'bg-emerald-50 text-emerald-700' },
  { key: 'balance_sheet', title: '3. Balance Sheet', desc: 'Assets, Liabilities & Owner Capital', icon: <Scale className="w-4 h-4" />, color: 'bg-red-50 text-red-600' },
  { key: 'cash_flow', title: '4. Cash Flow Statement', desc: 'Operating, Investing & Financing Cash Flows', icon: <Activity className="w-4 h-4" />, color: 'bg-teal-50 text-teal-700' },
  { key: 'expense_report', title: '5. Expense Analytics', desc: 'Breakdown by Category, Department & Month', icon: <PieChart className="w-4 h-4" />, color: 'bg-orange-50 text-orange-700' },
  { key: 'aging_report', title: '6. AR / AP Aging Report', desc: '0-30, 31-60, 61-90 & 90+ Days Overdue', icon: <Clock className="w-4 h-4" />, color: 'bg-red-50 text-red-700' },
  { key: 'product_profitability', title: '7. Product Profitability', desc: 'Best sellers, revenue, COGS & margin %', icon: <BarChart3 className="w-4 h-4" />, color: 'bg-emerald-50 text-[#087C46]' },
  { key: 'party_analytics', title: '8. Top Customers & Suppliers', desc: 'Customer profitability, volume & payables', icon: <Users className="w-4 h-4" />, color: 'bg-blue-50 text-blue-600' },
  { key: 'inventory_valuation', title: '9. Inventory Valuation (FIFO / Avg)', desc: 'Weighted Avg vs FIFO cost comparison', icon: <Layers className="w-4 h-4" />, color: 'bg-teal-50 text-[#087C46]' },
  { key: 'tax_report', title: '10. Tax Return Prep Summary', desc: 'Output Tax vs Input Tax & Exempt breakdown', icon: <Receipt className="w-4 h-4" />, color: 'bg-red-50 text-red-600' },
  { key: 'sales_tax_register', title: 'Sales Tax Register', desc: 'Invoice-wise output & input tax with NTN (for your return)', icon: <Receipt className="w-4 h-4" />, color: 'bg-emerald-50 text-[#087C46]' },
  { key: 'trading_account', title: 'Trading Account', desc: 'Opening/Closing stock & Gross Profit', icon: <Boxes className="w-4 h-4" />, color: 'bg-orange-50 text-orange-700' },
  { key: 'day_book', title: 'Day Book', desc: 'All daily vouchers & postings', icon: <Calendar className="w-4 h-4" />, color: 'bg-emerald-50 text-[#087C46]' },
  { key: 'cash_book', title: 'Cash Book', desc: 'Cash-in-hand receipts & payments', icon: <Wallet className="w-4 h-4" />, color: 'bg-orange-50 text-orange-600' },
  { key: 'bank_book', title: 'Bank Book', desc: 'Bank account deposits & withdrawals', icon: <Landmark className="w-4 h-4" />, color: 'bg-blue-50 text-blue-600' },
  { key: 'account_ledger', title: 'Account Ledger', desc: 'Detailed running balance per account', icon: <BookOpen className="w-4 h-4" />, color: 'bg-emerald-50 text-[#087C46]' },
  { key: 'sales_report', title: 'Sales Register', desc: 'Sales invoices & returns summary', icon: <Receipt className="w-4 h-4" />, color: 'bg-emerald-50 text-[#087C46]' },
  { key: 'production_report', title: 'Production Report', desc: 'Goods made, materials used & cost per unit', icon: <Boxes className="w-4 h-4" />, color: 'bg-teal-50 text-teal-700' },
  { key: 'payroll_report', title: 'Staff Payroll Report', desc: 'Salary, money given, advances & what is left, per staff and month', icon: <Users className="w-4 h-4" />, color: 'bg-blue-50 text-blue-600' },
  { key: 'piece_report', title: 'Piece Work Report', desc: 'Pieces, amount, paid & left for each week', icon: <Boxes className="w-4 h-4" />, color: 'bg-orange-50 text-orange-700' },
  { key: 'purchase_report', title: 'Purchase Register', desc: 'Purchase bills & supplier summary', icon: <ShoppingBag className="w-4 h-4" />, color: 'bg-orange-50 text-orange-600' },
  { key: 'data_check', title: 'Data check', desc: 'Entries that may be wrong. Nothing is changed.', icon: <Scale className="w-4 h-4" />, color: 'bg-orange-50 text-orange-700' },
];

const REPORT_GROUPS: Array<{ title: string; keys: ReportKey[] }> = [
  { title: 'Invoice / Purchase Reports', keys: ['sales_report', 'purchase_report', 'production_report', 'day_book', 'product_profitability', 'sales_tax_register', 'tax_report'] },
  { title: 'Party / Payment Reports', keys: ['aging_report', 'party_analytics', 'account_ledger', 'cash_book', 'bank_book'] },
  { title: 'Staff & Factory Reports', keys: ['payroll_report', 'piece_report'] },
  { title: 'Accounting Reports', keys: ['trial_balance', 'profit_loss', 'balance_sheet', 'trading_account', 'cash_flow', 'expense_report', 'inventory_valuation', 'data_check'] },
];

const DataCheckPage = React.lazy(() => import('./DataCheckPage'));

const computePreviousPeriod = (dateFrom: string, dateTo: string) => previousPeriod(dateFrom, dateTo, todayISO());

export const ReportsTab: React.FC = () => {
  const showDate = useFormatDate();
  const { business, accounts, journalEntries, vouchers, products, taxRates, expenses, stockMovements, t, inventoryValuationMethod, employees, salarySlips, salaryPayments, pieceRecords, can, payments } =
    useBook();
  // The open report is part of the address (/reports/trial-balance).
  const [reportPage, setReportPage] = useSubPage<ReportKey | 'list'>('reports', 'list', {
    fallbackFor: (p) => ((p === 'payroll_report' || p === 'piece_report') && !can('manageExpenses') ? 'list' : null),
  });
  const activeReport = reportPage === 'list' ? null : reportPage;
  const setActiveReport = (key: ReportKey | null) => setReportPage(key ?? 'list');
  const [reportSearch, setReportSearch] = useState('');
  /** Phones: the date choices stay folded so the report itself is on screen. */
  const [showFilters, setShowFilters] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [comparePrev, setComparePrev] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [agingSide, setAgingSide] = useState<'receivable' | 'payable'>('receivable');
  const [partySide, setPartySide] = useState<'customers' | 'suppliers'>('customers');
  const [expenseGroupBy, setExpenseGroupBy] = useState<'category' | 'department'>('category');

  const currency = business?.currency || 'PKR';

  const fin = useMemo(
    () =>
      generateFinancialReports({
        accounts,
        journalEntries,
        vouchers,
        products,
        taxRates,
        stockMovements,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        valuationMethod: inventoryValuationMethod,
      }),
    [accounts, journalEntries, vouchers, products, taxRates, stockMovements, dateFrom, dateTo, inventoryValuationMethod]
  );

  const isBalanceSheet = activeReport === 'balance_sheet';
  const balanceSheet = useMemo(
    () =>
      isBalanceSheet
        ? buildBalanceSheet({
            accounts,
            journalEntries,
            vouchers,
            products,
            taxRates,
            stockMovements,
            asOf: dateTo || undefined,
            valuationMethod: inventoryValuationMethod,
          })
        : null,
    [isBalanceSheet, accounts, journalEntries, vouchers, products, taxRates, stockMovements, dateTo, inventoryValuationMethod]
  );

  const cashFlow = useMemo(
    () =>
      generateCashFlowStatement({
        accounts,
        journalEntries,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      }),
    [accounts, journalEntries, dateFrom, dateTo]
  );

  const expenseStats = useMemo(
    () =>
      generateExpenseAnalytics({
        expenses,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      }),
    [expenses, dateFrom, dateTo]
  );

  // Spending as the ledger has it, however the expense was entered.
  const ledgerExpenses = useMemo(
    () =>
      generateLedgerExpenseAnalytics({
        accounts,
        journalEntries,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      }),
    [accounts, journalEntries, dateFrom, dateTo]
  );

  const aging = useMemo(
    () =>
      generateAgingReport({
        vouchers,
        side: agingSide,
        asOfDate: dateTo || todayISO(),
        atDate: Boolean(dateTo),
      }),
    [vouchers, agingSide, dateTo]
  );

  const analytics = useMemo(
    () =>
      generateProductAndCustomerAnalytics({
        vouchers,
        products,
        journalEntries,
        accounts,
        payments,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      }),
    [vouchers, products, journalEntries, accounts, payments, dateFrom, dateTo]
  );

  const invValuation = useMemo(() => {
    const stock = products.filter((p) => !isService(p));
    const atEnd = dateTo ? productsAsOf(stock, stockMovements, dateTo) : { products: stock, movements: stockMovements };
    return computeInventoryValuation(atEnd.products, atEnd.movements, inventoryValuationMethod, vouchers);
  }, [products, stockMovements, inventoryValuationMethod, vouchers, dateTo]);

  // Period comparison computation
  const periodComparison = useMemo(() => {
    if (!comparePrev || !activeReport) return null;
    const { prevFrom, prevTo } = computePreviousPeriod(dateFrom, dateTo);
    const curStart = dateFrom || `${(dateTo || todayISO()).slice(0, 7)}-01`;
    const curEnd = dateTo || todayISO();

    const curFin = generateFinancialReports({
      accounts,
      journalEntries,
      vouchers,
      products,
      taxRates,
      stockMovements,
      dateFrom: curStart,
      dateTo: curEnd,
      valuationMethod: inventoryValuationMethod,
    });
    const prevFin = generateFinancialReports({
      accounts,
      journalEntries,
      vouchers,
      products,
      taxRates,
      stockMovements,
      dateFrom: prevFrom,
      dateTo: prevTo,
      valuationMethod: inventoryValuationMethod,
    });

    const metric = (label: string, current: number, previous: number) => {
      const pct = previous !== 0 ? round2(((current - previous) / Math.abs(previous)) * 100) : current !== 0 ? 100 : 0;
      return { label, current, previous, pct, curRange: `${curStart} to ${curEnd}`, prevRange: `${prevFrom} to ${prevTo}` };
    };

    if (activeReport === 'expense_report') {
      const curExp = generateLedgerExpenseAnalytics({ accounts, journalEntries, dateFrom: curStart, dateTo: curEnd }).totalAmount;
      const prevExp = generateLedgerExpenseAnalytics({ accounts, journalEntries, dateFrom: prevFrom, dateTo: prevTo }).totalAmount;
      return metric('Total Expenses', curExp, prevExp);
    }
    if (activeReport === 'cash_flow') {
      const curCF = generateCashFlowStatement({ accounts, journalEntries, dateFrom: curStart, dateTo: curEnd }).netCashChange;
      const prevCF = generateCashFlowStatement({ accounts, journalEntries, dateFrom: prevFrom, dateTo: prevTo }).netCashChange;
      return metric('Net Cash Flow', curCF, prevCF);
    }
    if (activeReport === 'tax_report') {
      const curTax = curFin.taxSummary.reduce((s, x) => s + x.netTax, 0);
      const prevTax = prevFin.taxSummary.reduce((s, x) => s + x.netTax, 0);
      return metric('Net Tax Liability', curTax, prevTax);
    }
    if (activeReport === 'purchase_report') {
      return metric('Net Purchases', curFin.netPurchases, prevFin.netPurchases);
    }
    if (activeReport === 'sales_report' || activeReport === 'product_profitability' || activeReport === 'party_analytics') {
      return metric('Net Sales', curFin.netSales, prevFin.netSales);
    }
    if (activeReport === 'profit_loss' || activeReport === 'trading_account') {
      return metric('Net Profit', curFin.netProfit, prevFin.netProfit);
    }
    return metric('Net Sales', curFin.netSales, prevFin.netSales);
  }, [
    comparePrev,
    activeReport,
    dateFrom,
    dateTo,
    accounts,
    journalEntries,
    vouchers,
    products,
    taxRates,
    stockMovements,
    expenses,
  ]);

  const register = useMemo(
    () =>
      activeReport === 'sales_report' || activeReport === 'purchase_report'
        ? buildRegister({
            side: activeReport === 'sales_report' ? 'sales' : 'purchase',
            vouchers,
            products,
            journalEntries,
            accounts,
            payments,
            dateFrom: dateFrom || undefined,
            dateTo: dateTo || undefined,
          })
        : null,
    [activeReport, vouchers, products, journalEntries, accounts, payments, dateFrom, dateTo]
  );

  const reportData = useMemo((): {
    title: string;
    columns: string[];
    rows: (string | number)[][];
    summary?: Array<[string, string]>;
    layout?: ReportLayout;
    /** Totals line for the downloads (the screen uses layout.footer). */
    footer?: string[];
    /** Shown instead of the table. */
    statement?: Statement;
  } | null => {
    if (!activeReport) return null;

    const inRange = (d: string) => {
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      return true;
    };

    if (activeReport === 'trial_balance') {
      return {
        title: 'Trial Balance',
        columns: ['Account Name', 'Category', 'Debit', 'Credit'],
        rows: fin.trialBalance.map((r) => [
          r.accountName,
          r.category,
          r.debit > 0 ? formatNumber(r.debit) : '-',
          r.credit > 0 ? formatNumber(r.credit) : '-',
        ]),
        summary: [
          ['Total Debit', formatCurrency(fin.trialTotalDebit, currency)],
          ['Total Credit', formatCurrency(fin.trialTotalCredit, currency)],
          ['Difference', formatCurrency(round2(fin.trialTotalDebit - fin.trialTotalCredit), currency)],
        ],
        layout: {
          name: 0,
          group: 1,
          numeric: [2, 3],
          footer: ['', '', formatNumber(fin.trialTotalDebit), formatNumber(fin.trialTotalCredit)],
        },
      };
    }

    if (activeReport === 'trading_account') {
      const statement = buildTradingAccount(fin);
      return {
        title: 'Trading Account',
        columns: ['Section', 'Particulars', 'Amount'],
        rows: statementRows(statement, formatNumber),
        statement,
        summary: [
          ['Net Sales', formatCurrency(fin.netSales, currency)],
          ['Cost of Sales', formatCurrency(round2(fin.netSales - fin.grossProfit), currency)],
          ['Gross Profit / (Loss)', formatCurrency(fin.grossProfit, currency)],
        ],
      };
    }

    if (activeReport === 'profit_loss') {
      const statement = buildProfitAndLoss(fin, {
        accounts,
        journalEntries,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      return {
        title: 'Profit and Loss Statement',
        columns: ['Section', 'Particulars', 'Amount'],
        rows: statementRows(statement, formatNumber),
        statement,
        summary: [
          ['Net Sales', formatCurrency(fin.netSales, currency)],
          ['Gross Profit', formatCurrency(fin.grossProfit, currency)],
          ['Operating Expenses', formatCurrency(fin.operatingExpenses, currency)],
          ['Net Profit / (Loss)', formatCurrency(fin.netProfit, currency)],
        ],
      };
    }

    if (balanceSheet) {
      const section = (side: string, groups: typeof balanceSheet.assets) =>
        groups.flatMap((g) => [
          ...g.lines.map((l) => [side, g.title, l.name, formatNumber(l.amount)]),
          [side, `Total ${g.title}`, '', formatNumber(g.total)],
        ]);
      return {
        title: 'Balance Sheet',
        columns: ['Side', 'Group', 'Account', 'Amount'],
        rows: [
          ...section('Assets', balanceSheet.assets),
          ...section('Liabilities', balanceSheet.liabilities),
          ...section('Equity', balanceSheet.equity),
        ],
        summary: [
          ['Total Assets', formatCurrency(balanceSheet.totalAssets, currency)],
          ['Total Liabilities', formatCurrency(balanceSheet.totalLiabilities, currency)],
          ['Total Equity', formatCurrency(balanceSheet.totalEquity, currency)],
          ['Total Liabilities & Equity', formatCurrency(balanceSheet.totalLiabilitiesAndEquity, currency)],
          ...(balanceSheet.difference
            ? ([['Difference', formatCurrency(balanceSheet.difference, currency)]] as Array<[string, string]>)
            : []),
        ],
      };
    }

    if (activeReport === 'cash_flow') {
      const statement = buildCashFlow(cashFlow);
      return {
        title: 'Cash Flow Statement',
        columns: ['Section', 'Cash Flow Line', 'Amount'],
        rows: statementRows(statement, formatNumber),
        statement,
        summary: [
          ['Opening Cash & Bank', formatCurrency(cashFlow.openingCashAndBank, currency)],
          ['Operating Net Cash', formatCurrency(cashFlow.netOperatingCash, currency)],
          ['Investing Cash Flow', formatCurrency(cashFlow.investingCashFlow, currency)],
          ['Financing Cash Flow', formatCurrency(cashFlow.financingCashFlow, currency)],
          ['Closing Cash & Bank', formatCurrency(cashFlow.closingCashAndBank, currency)],
        ],
      };
    }

    if (activeReport === 'expense_report') {
      const rows =
        expenseGroupBy === 'category'
          ? ledgerExpenses.byCategory.map((c) => [c.category, String(c.count), formatCurrency(c.total, currency)])
          : expenseStats.byDepartment.map((d) => [d.department, String(d.count), formatCurrency(d.total, currency)]);
      return {
        title: `Expense Analytics (${expenseGroupBy === 'category' ? 'By Category' : 'By Department'})`,
        columns: [expenseGroupBy === 'category' ? 'Expense Category' : 'Department', 'Entries', 'Total Spend'],
        layout: { name: 0, amount: 2, numeric: [1, 2] },
        rows,
        summary: [
          [
            expenseGroupBy === 'category' ? 'Total Spend (from the ledger)' : 'Total with a department',
            formatCurrency(expenseGroupBy === 'category' ? ledgerExpenses.totalAmount : expenseStats.totalAmount, currency),
          ],
          ['Active Months', String(ledgerExpenses.byMonth.length)],
        ],
      };
    }

    if (activeReport === 'aging_report') {
      return {
        title: agingSide === 'receivable' ? 'Accounts Receivable (AR) Aging' : 'Accounts Payable (AP) Aging',
        columns: ['Party Name', '0-30 Days', '31-60 Days', '61-90 Days', '90+ Days', 'Total Due'],
        layout: {
          name: 0,
          amount: 5,
          numeric: [1, 2, 3, 4, 5],
          footer: [
            '',
            formatNumber(aging.totals.bucket0to30),
            formatNumber(aging.totals.bucket31to60),
            formatNumber(aging.totals.bucket61to90),
            formatNumber(aging.totals.bucket90Plus),
            formatNumber(aging.totals.totalOutstanding),
          ],
        },
        rows: aging.rows.map((r) => [
          r.partyName,
          formatNumber(r.bucket0to30),
          formatNumber(r.bucket31to60),
          formatNumber(r.bucket61to90),
          formatNumber(r.bucket90Plus),
          formatNumber(r.totalOutstanding),
        ]),
        summary: [
          ['0-30 Days', formatCurrency(aging.totals.bucket0to30, currency)],
          ['31-60 Days', formatCurrency(aging.totals.bucket31to60, currency)],
          ['61-90 Days', formatCurrency(aging.totals.bucket61to90, currency)],
          ['90+ Days', formatCurrency(aging.totals.bucket90Plus, currency)],
          ['Total Outstanding', formatCurrency(aging.totals.totalOutstanding, currency)],
        ],
      };
    }

    if (activeReport === 'product_profitability') {
      const totRev = analytics.productStats.reduce((s, r) => s + r.salesRevenue, 0);
      const totProfit = analytics.productStats.reduce((s, r) => s + r.grossProfit, 0);
      return {
        title: 'Product Profitability & Best Sellers',
        columns: ['Product', 'Qty Sold', 'Net Sales', 'Est. Cost', 'Gross Profit', 'Margin %'],
        layout: {
          name: 0,
          amount: 4,
          numeric: [1, 2, 3, 4, 5],
          footer: [
            '',
            formatNumber(analytics.productStats.reduce((n, p) => n + p.qtySold, 0)),
            formatNumber(totRev),
            formatNumber(analytics.productStats.reduce((n, p) => n + p.estimatedCost, 0)),
            formatNumber(totProfit),
            totRev > 0 ? `${round2((totProfit / totRev) * 100)}%` : '-',
          ],
        },
        rows: analytics.productStats.map((r) => [
          r.name,
          String(r.qtySold),
          formatNumber(r.salesRevenue),
          formatNumber(r.estimatedCost),
          formatNumber(r.grossProfit),
          `${r.marginPercent}%`,
        ]),
        summary: [
          ['Total Net Product Revenue', formatCurrency(totRev, currency)],
          ['Total Est. Gross Profit', formatCurrency(totProfit, currency)],
        ],
      };
    }

    if (activeReport === 'party_analytics') {
      const list = partySide === 'customers' ? analytics.topCustomers : analytics.topSuppliers;
      const totVol = list.reduce((s, r) => s + r.totalVolume, 0);
      const totDue = list.reduce((s, r) => s + r.outstanding, 0);
      return {
        title: partySide === 'customers' ? 'Top Customers & Profitability' : 'Top Suppliers & Payables',
        layout: {
          name: 0,
          amount: 2,
          numeric: [1, 2, 3, 4, 5],
          footer: [
            '',
            String(list.reduce((n, p) => n + p.invoiceCount, 0)),
            formatNumber(totVol),
            formatNumber(list.reduce((n, p) => n + p.paidAmount, 0)),
            formatNumber(totDue),
            ...(partySide === 'customers' ? [formatNumber(list.reduce((n, p) => n + p.estimatedProfit, 0))] : []),
          ],
        },
        columns: [
          partySide === 'customers' ? 'Customer' : 'Supplier',
          'Invoices / Bills',
          'Total Volume',
          'Paid',
          'Outstanding',
          ...(partySide === 'customers' ? ['Est. Profit'] : []),
        ],
        rows: list.map((r) => [
          r.name,
          String(r.invoiceCount),
          formatNumber(r.totalVolume),
          formatNumber(r.paidAmount),
          formatNumber(r.outstanding),
          ...(partySide === 'customers' ? [formatNumber(r.estimatedProfit)] : []),
        ]),
        summary: [
          ['Total Volume', formatCurrency(totVol, currency)],
          ['Total Outstanding', formatCurrency(totDue, currency)],
        ],
      };
    }

    if (activeReport === 'inventory_valuation') {
      return {
        title: 'Inventory Valuation (Weighted Avg vs FIFO)',
        columns: ['Product', 'Default Method', 'Qty On Hand', 'Weighted Avg Value', 'FIFO Value', 'Selected Value'],
        layout: {
          name: 0,
          amount: 5,
          numeric: [2, 3, 4, 5],
          footer: ['', '', '', formatNumber(invValuation.totalWeightedValue), formatNumber(invValuation.totalFifoValue), formatNumber(invValuation.totalSelectedValue)],
        },
        rows: invValuation.items.map((item) => [
          item.productName,
          item.method === 'fifo' ? 'FIFO' : 'Weighted Avg',
          String(item.qtyOnHand),
          formatNumber(item.weightedAvgValue),
          formatNumber(item.fifoValue),
          formatNumber(item.selectedValue),
        ]),
        summary: [
          ['Total Weighted Avg', formatCurrency(invValuation.totalWeightedValue, currency)],
          ['Total FIFO Value', formatCurrency(invValuation.totalFifoValue, currency)],
          ['Total Selected Method', formatCurrency(invValuation.totalSelectedValue, currency)],
        ],
      };
    }

    if (activeReport === 'production_report') {
      const made = summarizeProduction(vouchers.filter((v) => inRange(v.date)));
      const section = (label: string, list: typeof made.produced) =>
        list.map((r) => [
          label,
          r.name,
          `${r.quantity} ${r.unit}`.trim(),
          formatNumber(r.quantity ? r.value / r.quantity : 0),
          formatNumber(r.value),
        ]);
      return {
        title: 'Production Report',
        columns: ['', 'Item', 'Quantity', 'Cost / Unit', 'Value'],
        layout: { name: 1, amount: 4, group: 0, numeric: [2, 3, 4] },
        rows: [...section('Made', made.produced), ...section('Used', made.consumed)],
        summary: [
          ['Manufacturing Journals', String(made.journals)],
          ['Material Cost', formatCurrency(made.materialCost, currency)],
          ['Manufacturing Expenses', formatCurrency(made.expenses, currency)],
          ['Total Production Cost', formatCurrency(made.totalCost, currency)],
        ],
      };
    }

    if (activeReport === 'payroll_report') {
      const rep = payrollReport({ employees, slips: salarySlips, payments: salaryPayments, vouchers, dateFrom, dateTo, today: todayISO() });
      const monthName = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
      return {
        title: 'Staff Payroll Report',
        columns: ['Month', 'Staff', 'Salary', 'Brought forward', 'Given', 'Left (+) / Advance (-)'],
        layout: { name: 1, amount: 5, group: 0, numeric: [2, 3, 4, 5], footer: ['', '', formatNumber(rep.salary), '', formatNumber(rep.given), ''] },
        rows: rep.rows.map((r) => [monthName(r.month), r.name, formatNumber(r.salary), formatNumber(r.carry), formatNumber(r.given), formatNumber(r.balance)]),
        summary: [
          ['Total Salary', formatCurrency(rep.salary, currency)],
          ['Total Given', formatCurrency(rep.given, currency)],
          ['Advances Held (last month)', formatCurrency(rep.advances, currency)],
          ['Still To Give (last month)', formatCurrency(rep.toGive, currency)],
        ],
      };
    }

    if (activeReport === 'piece_report') {
      const rep = pieceReport({ records: pieceRecords, vouchers, dateFrom, dateTo });
      return {
        title: 'Piece Work Report',
        columns: ['Week', 'Pieces', 'Amount', 'Paid', 'Left (+) / Overpaid (-)'],
        layout: { name: 0, amount: 2, numeric: [1, 2, 3, 4], footer: ['', formatNumber(rep.pieces), formatNumber(rep.total), formatNumber(rep.paid), formatNumber(rep.toGive)] },
        rows: rep.rows.map((r) => [`${showDate(r.weekStart)} - ${showDate(r.weekEnd)}`, formatNumber(r.pieces), formatNumber(r.total), formatNumber(r.paid), formatNumber(r.balance)]),
        summary: [
          ['Total Pieces', formatNumber(rep.pieces)],
          ['Total Amount', formatCurrency(rep.total, currency)],
          ['Total Paid', formatCurrency(rep.paid, currency)],
          ['Still To Give', formatCurrency(rep.toGive, currency)],
        ],
      };
    }

    if (activeReport === 'tax_report') {
      const netPayable = fin.taxSummary.reduce((s, x) => s + x.netTax, 0);
      const totOutput = fin.taxSummary.reduce((s, x) => s + x.outputTax, 0);
      const totInput = fin.taxSummary.reduce((s, x) => s + x.inputTax, 0);
      return {
        title: 'Tax Return Prep Summary (GST / VAT / Sales Tax)',
        columns: ['Tax Name', 'Rate %', 'Sales Taxable', 'Output Tax', 'Purchase Taxable', 'Input Tax', 'Net Tax'],
        layout: {
          name: 0,
          amount: 6,
          numeric: [1, 2, 3, 4, 5, 6],
          footer: [
            '',
            '',
            formatNumber(fin.taxSummary.reduce((n, x) => n + x.salesTaxable, 0)),
            formatNumber(totOutput),
            formatNumber(fin.taxSummary.reduce((n, x) => n + x.purchaseTaxable, 0)),
            formatNumber(totInput),
            formatNumber(netPayable),
          ],
        },
        rows: fin.taxSummary.map((r) => [
          r.taxName,
          `${r.rate}%`,
          formatNumber(r.salesTaxable),
          formatNumber(r.outputTax),
          formatNumber(r.purchaseTaxable),
          formatNumber(r.inputTax),
          formatNumber(r.netTax),
        ]),
        summary: [
          ['Total Output Tax', formatCurrency(totOutput, currency)],
          ['Total Input Tax Credit', formatCurrency(totInput, currency)],
          ['Net Tax Payable / (Credit)', formatCurrency(netPayable, currency)],
        ],
      };
    }

    if (activeReport === 'day_book') {
      // Only vouchers that are really posted: drafts and cancelled ones are not in the books.
      const list = vouchers
        .filter((v) => inRange(v.date) && v.status !== 'draft' && v.status !== 'cancelled' && !v.isDraft)
        .sort((a, b) => a.date.localeCompare(b.date));
      return {
        title: 'Day Book',
        columns: ['Date', 'Voucher #', 'Type', 'Party / Account', 'Amount', 'Narration'],
        layout: { name: 3, amount: 4, numeric: [4], footer: ['', '', '', '', formatNumber(list.reduce((n, v) => n + (Number(v.grandTotal) || 0), 0)), ''] },
        rows: list.map((v) => [
          showDate(v.date),
          v.voucherNumber,
          voucherLabel(v, t.vouchers),
          v.partyName || v.primaryAccountName || '-',
          formatNumber(v.grandTotal),
          v.narration || '-',
        ]),
        summary: [['Total Vouchers', String(list.length)]],
      };
    }

    if (activeReport === 'cash_book' || activeReport === 'bank_book') {
      const targetCat = activeReport === 'cash_book' ? 'Cash-in-hand' : 'Bank Accounts';
      const targetIds = new Set(accounts.filter((a) => a.category === targetCat).map((a) => a.id));
      const entries = journalEntries
        .filter((e) => targetIds.has(e.accountId) && inRange(e.date))
        .sort((a, b) => a.date.localeCompare(b.date));
      const totDr = round2(entries.reduce((s, e) => s + e.debit, 0));
      const totCr = round2(entries.reduce((s, e) => s + e.credit, 0));
      // Money in hand at the start of the period: account openings plus everything before it.
      const targetAccounts = accounts.filter((a) => targetIds.has(a.id));
      const openingSigned = round2(
        targetAccounts.reduce((s, a) => s + (a.openingType === 'Dr' ? a.openingBalance : -a.openingBalance), 0) +
          journalEntries
            .filter((e) => targetIds.has(e.accountId) && dateFrom && e.date < dateFrom)
            .reduce((s, e) => s + e.debit - e.credit, 0)
      );
      const closingSigned = round2(openingSigned + totDr - totCr);
      const side = (n: number) => `${formatCurrency(Math.abs(n), currency)} ${n >= 0 ? 'Dr' : 'Cr'}`;
      return {
        title: activeReport === 'cash_book' ? 'Cash Book' : 'Bank Book',
        columns: ['Date', 'Account', 'Voucher #', 'Narration', 'Receipt (Dr)', 'Payment (Cr)'],
        layout: {
          name: 3,
          numeric: [4, 5],
          footer: ['', '', '', '', formatNumber(totDr), formatNumber(totCr)],
        },
        rows: entries.map((e) => [
          showDate(e.date),
          e.accountName,
          e.voucherNumber,
          e.narration || '-',
          e.debit > 0 ? formatNumber(e.debit) : '-',
          e.credit > 0 ? formatNumber(e.credit) : '-',
        ]),
        summary: [
          ['Opening Balance', side(openingSigned)],
          ['Total Receipts (Dr)', formatCurrency(totDr, currency)],
          ['Total Payments (Cr)', formatCurrency(totCr, currency)],
          ['Net Flow', formatCurrency(round2(totDr - totCr), currency)],
          ['Closing Balance', side(closingSigned)],
        ],
      };
    }

    if (activeReport === 'account_ledger') {
      const acc = accounts.find((a) => a.id === (selectedAccountId || accounts[0]?.id));
      if (!acc) return { title: 'Account Ledger', columns: [], rows: [] };
      const ledger = buildAccountLedger(acc, journalEntries, dateFrom || undefined, dateTo || undefined);
      return {
        title: `Account Ledger — ${acc.name}`,
        columns: ['Date', 'Voucher #', 'Narration', 'Debit', 'Credit', 'Balance'],
        layout: {
          name: 2,
          amount: 5,
          numeric: [3, 4, 5],
          footer: [
            '',
            '',
            '',
            formatNumber(ledger.rows.reduce((sum, r) => sum + r.debit, 0)),
            formatNumber(ledger.rows.reduce((sum, r) => sum + r.credit, 0)),
            '',
          ],
        },
        rows: ledger.rows.map((r) => [
          showDate(r.date),
          r.voucherNumber,
          r.narration,
          r.debit > 0 ? formatNumber(r.debit) : '-',
          r.credit > 0 ? formatNumber(r.credit) : '-',
          `${formatNumber(r.runningBalance)} ${r.balanceSide}`,
        ]),
        summary: [
          [
            'Opening Balance',
            `${formatCurrency(Math.abs(ledger.openingSigned), currency)} ${
              ledger.openingSigned >= 0 ? 'Dr' : 'Cr'
            }`,
          ],
          [
            'Closing Balance',
            `${formatCurrency(Math.abs(ledger.closingSigned), currency)} ${
              ledger.closingSigned >= 0 ? 'Dr' : 'Cr'
            }`,
          ],
        ],
      };
    }

    if (activeReport === 'sales_tax_register') {
      const register_ = buildSalesTaxRegister({ vouchers, accounts, from: dateFrom, to: dateTo });
      return {
        title: 'Sales Tax Register',
        columns: ['Date', 'Voucher #', 'Output / Input', 'Party', 'NTN', 'Value excl. Tax', 'Sales Tax', 'Total'],
        layout: {
          name: 3,
          amount: 7,
          numeric: [5, 6, 7],
          footer: ['', '', '', '', '', ...[5, 6, 7].map((c) => formatNumber(register_.rows.reduce((n, r) => n + (c === 5 ? r.taxableValue : c === 6 ? r.tax : r.total), 0)))],
        },
        rows: register_.rows.map((r) => [
          showDate(r.date),
          r.voucherNumber,
          r.side,
          r.party,
          r.taxNumber || '-',
          formatNumber(r.taxableValue),
          formatNumber(r.tax),
          formatNumber(r.total),
        ]),
        summary: [
          ['Sales (excl. tax)', formatCurrency(register_.outputTaxable, currency)],
          ['Output Tax', formatCurrency(register_.outputTax, currency)],
          ['Purchases (excl. tax)', formatCurrency(register_.inputTaxable, currency)],
          ['Input Tax', formatCurrency(register_.inputTax, currency)],
          [register_.netTax >= 0 ? 'Net Tax Payable' : 'Excess Input Tax', formatCurrency(Math.abs(register_.netTax), currency)],
        ],
      };
    }

    if (register) {
      const sales = activeReport === 'sales_report';
      const table = registerTable(sales ? 'sales' : 'purchase', register, showDate, formatNumber);
      const money = (n: number) => formatCurrency(n, currency);
      return {
        title: sales ? 'Sales Register' : 'Purchase Register',
        columns: table.columns,
        rows: table.rows,
        footer: table.footer,
        summary: sales
          ? [
              ['Transaction Value', money(register.totals.value)],
              ['Received', money(register.totals.paid)],
              ['Outstanding', money(register.totals.outstanding)],
              ['Cost', money(register.totals.cost)],
              ['Gross Profit', money(register.totals.profit)],
            ]
          : [
              ['Bills', String(register.rows.length)],
              ['Paid', money(register.totals.paid)],
              ['Outstanding', money(register.totals.outstanding)],
              ['Transaction Value', money(register.totals.value)],
            ],
      };
    }

    return null;
  }, [
    activeReport,
    register,
    vouchers,
    accounts,
    journalEntries,
    fin,
    balanceSheet,
    cashFlow,
    expenseStats,
    ledgerExpenses,
    expenseGroupBy,
    aging,
    agingSide,
    analytics,
    partySide,
    invValuation,
    dateFrom,
    dateTo,
    selectedAccountId,
    currency,
    t,
    employees,
    salarySlips,
    salaryPayments,
    pieceRecords,
  ]);

  if (activeReport === 'data_check') {
    return (
      <Suspense fallback={<p className="p-6 text-center text-sm text-slate-500">Loading...</p>}>
        <DataCheckPage onBack={() => setActiveReport(null)} />
      </Suspense>
    );
  }

  if (activeReport && reportData) {
    const period = isBalanceSheet
      ? dateTo
        ? `As on ${showDate(dateTo)}`
        : 'All entries to date'
      : dateFrom || dateTo
        ? dateFrom === dateTo
          ? showDate(dateFrom)
          : `${dateFrom ? showDate(dateFrom) : 'Start'} To ${dateTo ? showDate(dateTo) : 'Today'}`
        : 'All dates';
    const heading = [business?.businessName || 'BOOK GENIUS', reportData.title.toUpperCase(), period];
    const totals = reportData.footer || reportData.layout?.footer;
    const subtitle = `${
      isBalanceSheet
        ? dateTo
          ? `As on ${showDate(dateTo)}`
          : 'All entries to date'
        : `${dateFrom ? showDate(dateFrom) : 'Start'} to ${dateTo ? showDate(dateTo) : 'Present'}`
    } | Currency: ${currency}`;
    return (
      <div className="space-y-3">
        <TabHeader title={reportData.title} onBack={() => setActiveReport(null)} hero={null} />

        <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0" data-testid="report-heading">
            <p className="text-sm font-black uppercase text-[#003E6E] break-words">{business?.businessName}</p>
            <p className="hidden sm:block text-sm font-black uppercase text-slate-900">{reportData.title}</p>
            <p className="text-xs font-bold text-slate-900">{period}</p>
            <p className="hidden sm:block text-[11px] text-slate-500">Currency: {currency}</p>
          </div>

          <div className="w-full sm:w-auto grid grid-cols-3 sm:flex items-center gap-2 [&>button]:justify-center [&>button]:min-h-[40px]">
            <button
              onClick={() =>
                exportReportPDF({
                  title: reportData.title,
                  subtitle: `${period} | Currency: ${currency}`,
                  footer: totals,
                  columns: reportData.columns,
                  rows: reportData.rows,
                  business,
                  summaryLines: reportData.summary,
                })
              }
              className="px-3 py-1.5 bg-[#087C46] text-white text-xs font-semibold rounded-xl flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> {t.common.exportPdf}
            </button>
            <button
              onClick={() =>
                exportReportExcel({
                  filename: `book-genius_${activeReport}`,
                  sheetName: reportData.title,
                  heading,
                  footer: totals,
                  columns: reportData.columns,
                  rows: reportData.rows,
                })
              }
              className="px-3 py-1.5 border border-slate-300 bg-white text-slate-700 text-xs font-semibold rounded-xl flex items-center gap-1 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> {t.common.exportExcel}
            </button>
            <button
              onClick={() =>
                exportReportCSV({
                  filename: `book-genius_${activeReport}`,
                  heading,
                  footer: totals,
                  columns: reportData.columns,
                  rows: reportData.rows,
                })
              }
              className="px-3 py-1.5 border border-slate-300 bg-white text-slate-700 text-xs font-semibold rounded-xl flex items-center gap-1 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" /> CSV
            </button>
          </div>
        </div>

        {isBalanceSheet && (
          <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center gap-2 text-xs">
            <label className="font-semibold text-slate-600 flex items-center gap-2">
              As on
              <DateField value={dateTo} onChange={setDateTo} aria-label="As on date" className="border border-slate-300 rounded px-2 py-1.5" />
            </label>
            {(
              [
                ['All entries', ''],
                ['Today', todayISO()],
                ['Last month end', computePreviousPeriod(`${todayISO().slice(0, 7)}-01`, todayISO()).prevTo],
                ['Last FY end', computeReportPeriod('last_fy', todayISO(), business?.financialYearStart).to],
              ] as Array<[string, string]>
            ).map(([label, value]) => (
              <button
                key={label}
                type="button"
                onClick={() => setDateTo(value)}
                className={`px-2.5 py-1 rounded-full border font-semibold cursor-pointer min-h-[30px] ${
                  dateTo === value
                    ? 'bg-[#087C46] text-white border-[#087C46]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {!isBalanceSheet && (
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            data-testid="filter-toggle"
            className="sm:hidden w-full min-h-[44px] bg-white border border-slate-200 rounded-2xl px-3 flex items-center justify-between gap-2 text-sm font-semibold text-slate-900 cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Calendar className="w-4 h-4 text-[#087C46] shrink-0" />
              <span className="truncate">{period}</span>
            </span>
            <span className="text-[#087C46] shrink-0">{showFilters ? 'Close' : 'Change date'}</span>
          </button>
        )}

        {/* Date, Sub-mode & Period Comparison Filters */}
        {!isBalanceSheet && <div className={`bg-white border border-slate-200 rounded-2xl p-3 flex-wrap items-center gap-2.5 text-xs ${
          showFilters || activeReport === 'account_ledger' || activeReport === 'aging_report' ? 'flex' : 'hidden sm:flex'
        }`}>
          <div className="w-full flex lg:flex-wrap gap-1.5 overflow-x-auto pb-1">
            {(
              [
                ['today', 'Today'],
                ['week', 'This Week'],
                ['month', 'This Month'],
                ['quarter', 'This Quarter'],
                ['year', 'This Year'],
                ['fy', 'This FY'],
                ['last_fy', 'Last FY'],
                ['all', 'All Time'],
              ] as Array<[ReportPeriodPreset, string]>
            ).map(([key, label]) => {
              const range = computeReportPeriod(key, todayISO(), business?.financialYearStart);
              const active = range.from === dateFrom && range.to === dateTo;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setDateFrom(range.from);
                    setDateTo(range.to);
                  }}
                  className={`px-3 py-1 rounded-full border font-semibold whitespace-nowrap shrink-0 cursor-pointer min-h-[34px] ${
                    active
                      ? 'bg-[#087C46] text-white border-[#087C46]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="w-full sm:w-auto grid grid-cols-2 sm:flex gap-2">
            <label className="col-span-2 flex flex-col sm:flex-row sm:items-center gap-1 font-semibold text-slate-600 min-w-0">
              One date:
              <DateField
                value={dateFrom === dateTo ? dateFrom : ''}
                onChange={(d) => {
                  setDateFrom(d);
                  setDateTo(d);
                }}
                aria-label="One date"
                className="w-full min-w-0 min-h-[36px] border border-slate-300 rounded px-2 py-1 font-normal text-slate-900"
              />
            </label>
            <label className="flex flex-col sm:flex-row sm:items-center gap-1 font-semibold text-slate-600 min-w-0">
              From:
              <DateField value={dateFrom} onChange={setDateFrom} aria-label="From date" className="w-full min-w-0 min-h-[36px] border border-slate-300 rounded px-2 py-1 font-normal text-slate-900" />
            </label>
            <label className="flex flex-col sm:flex-row sm:items-center gap-1 font-semibold text-slate-600 min-w-0">
              To:
              <DateField value={dateTo} onChange={setDateTo} aria-label="To date" className="w-full min-w-0 min-h-[36px] border border-slate-300 rounded px-2 py-1 font-normal text-slate-900" />
            </label>
          </div>
          {activeReport === 'account_ledger' && (
            <SearchSelect
              value={selectedAccountId || accounts[0]?.id || ''}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="border border-slate-300 rounded px-2 py-1 bg-white min-w-[200px]"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.category})
                </option>
              ))}
            </SearchSelect>
          )}
          {activeReport === 'aging_report' && (
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setAgingSide('receivable')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                  agingSide === 'receivable' ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                Receivable (AR)
              </button>
              <button
                type="button"
                onClick={() => setAgingSide('payable')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                  agingSide === 'payable' ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                Payable (AP)
              </button>
            </div>
          )}
          {activeReport === 'party_analytics' && (
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setPartySide('customers')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                  partySide === 'customers' ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                Top Customers
              </button>
              <button
                type="button"
                onClick={() => setPartySide('suppliers')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                  partySide === 'suppliers' ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                Top Suppliers
              </button>
            </div>
          )}
          {activeReport === 'expense_report' && (
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setExpenseGroupBy('category')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                  expenseGroupBy === 'category' ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                By Category
              </button>
              <button
                type="button"
                onClick={() => setExpenseGroupBy('department')}
                className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                  expenseGroupBy === 'department' ? 'bg-[#087C46] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                By Department
              </button>
            </div>
          )}
          <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer ml-auto">
            <input
              type="checkbox"
              checked={comparePrev}
              onChange={(e) => setComparePrev(e.target.checked)}
              className="accent-[#087C46]"
            />
            Compare Previous Period
          </label>
          {(dateFrom || dateTo) && (
            <button
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="text-[#087C46] font-semibold hover:underline cursor-pointer"
            >
              Clear Dates
            </button>
          )}
        </div>}

        {/* Period Comparison Banner */}
        {periodComparison && !isBalanceSheet && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <div className="text-slate-600">
                Current ({periodComparison.curRange})
              </div>
              <div className="text-sm font-bold font-mono-num text-slate-900 mt-0.5">
                {periodComparison.label}: {formatCurrency(periodComparison.current, currency)}
              </div>
            </div>
            <div>
              <div className="text-slate-600">
                Previous ({periodComparison.prevRange})
              </div>
              <div className="text-sm font-bold font-mono-num text-slate-700 mt-0.5">
                {formatCurrency(periodComparison.previous, currency)}
              </div>
            </div>
            <div>
              <div className="text-slate-600">Period Change</div>
              <div
                className={`text-sm font-bold font-mono-num mt-0.5 ${
                  periodComparison.pct >= 0 ? 'text-[#087C46]' : 'text-red-600'
                }`}
              >
                {periodComparison.pct >= 0 ? `+${periodComparison.pct}%` : `${periodComparison.pct}%`}
              </div>
            </div>
          </div>
        )}

        {activeReport === 'tax_report' && (
          <div className="bg-amber-50 border border-amber-200 rounded px-3 py-2 text-[11px] text-amber-900">
            Tax summary is generated from posted vouchers. Verify statutory tax slabs &amp; exemptions locally before regulatory filing.
          </div>
        )}

        {balanceSheet && <BalanceSheetView sheet={balanceSheet} currency={currency} />}

        {!isBalanceSheet && reportData.summary && reportData.summary.length > 0 && (
          <SummaryCards items={reportData.summary} />
        )}

        {activeReport === 'trial_balance' && Math.abs(fin.trialTotalDebit - fin.trialTotalCredit) < 0.01 && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-3 py-2 text-sm font-semibold text-[#087C46]">
            Balanced: Total Debit = Total Credit
          </div>
        )}
        {activeReport === 'trial_balance' && Math.abs(fin.trialTotalDebit - fin.trialTotalCredit) >= 0.01 && (
          <div role="alert" className="bg-red-50 border border-red-200 rounded-2xl px-3 py-2 text-sm text-red-700">
            Not balanced: check for an entry whose debit and credit do not match.
          </div>
        )}

        {reportData.statement && <StatementView key={activeReport} statement={reportData.statement} currency={currency} />}

        {register && (
          <RegisterView key={activeReport} side={activeReport === 'sales_report' ? 'sales' : 'purchase'} data={register} empty={t.common.noRecords} />
        )}

        {!isBalanceSheet && !reportData.statement && !register && (
          <ReportTable
            key={activeReport}
            columns={reportData.columns}
            rows={reportData.rows}
            layout={reportData.layout || { name: 0 }}
            empty={t.common.noRecords}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <TabHeader title={t.tabs.reports} hero={null} />
      <input
        type="search"
        value={reportSearch}
        onChange={(e) => setReportSearch(e.target.value)}
        placeholder="Search reports..."
        aria-label="Search reports"
        className="w-full min-h-[44px] px-4 text-sm border border-slate-200 rounded-2xl bg-white focus:outline-none focus:border-[#087C46]"
      />
      <div className="space-y-4">
        {REPORT_GROUPS.map((group) => {
          const q = reportSearch.trim().toLowerCase();
          const shown = REPORT_MENU.filter(
            (rm) => group.keys.includes(rm.key) && (group.title !== 'Staff & Factory Reports' || can('manageExpenses')) && (!q || `${rm.title} ${rm.desc}`.toLowerCase().includes(q))
          );
          return shown.length === 0 ? null : (
          <section key={group.title}>
            <h3 className="px-1 mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">{group.title}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {shown.map((rm) => (
                <button
                  key={rm.key}
                  onClick={() => setActiveReport(rm.key)}
                  className="bg-white rounded-2xl shadow-sm border border-slate-200 px-3 py-3 min-h-[68px] flex items-center gap-3 text-start cursor-pointer hover:shadow-md hover:border-[#087C46] active:scale-[0.99] transition min-w-0"
                >
                  <span className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${rm.color}`}>{rm.icon}</span>
                  <span className="flex-1 min-w-0">
                    <span dir="auto" className="block text-sm font-bold text-slate-900">{rm.title.replace(/^\d+\. /, '')}</span>
                    <span dir="auto" className="block text-[12px] leading-snug text-slate-600 mt-0.5">{rm.desc}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 rtl:rotate-180" />
                </button>
              ))}
            </div>
          </section>
          );
        })}
        {reportSearch.trim() && !REPORT_MENU.some((rm) => `${rm.title} ${rm.desc}`.toLowerCase().includes(reportSearch.trim().toLowerCase())) && (
          <p className="p-6 text-center text-sm text-slate-500">{t.common.noRecords}</p>
        )}
      </div>
    </div>
  );
};
