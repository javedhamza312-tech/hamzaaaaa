/** Profit & Loss, Trading Account and Cash Flow laid out as statements: sections, lines, totals. */
import type { Account, JournalEntry } from '../types/accounting';
import { round2 } from '../types/accounting';
import { computeAccountBalances, periodAmount, withoutYearClose } from './accountingEngine';
import type { CashFlowStatementData, FinancialStatements } from './accountingEngine';

export interface StatementLine {
  label: string;
  amount: number;
  /** Set for ledger accounts, so the account can be opened from the line. */
  accountId?: string;
}

export interface StatementSection {
  title: string;
  lines: StatementLine[];
  total?: StatementLine;
}

export interface Statement {
  sections: StatementSection[];
  result: StatementLine;
}

type Period = { accounts: Account[]; journalEntries: JournalEntry[]; dateFrom?: string; dateTo?: string };

/** Income or expense accounts of the period, except those already inside sales and cost of sales. */
function accountLines(period: Period, category: 'Income Accounts' | 'Expense Accounts', skip: string[]): StatementLine[] {
  return computeAccountBalances(period.accounts, withoutYearClose(period.journalEntries), period.dateFrom, period.dateTo)
    .filter((b) => b.category === category && !skip.includes(b.systemCode || ''))
    .map((b) => ({ label: b.name, accountId: b.id, amount: periodAmount(b, period.dateFrom) }))
    .filter((l) => Math.abs(l.amount) > 0.001)
    .sort((a, b) => a.label.localeCompare(b.label));
}

function tradingSections(fin: FinancialStatements): StatementSection[] {
  // Cost of sales is whatever lies between sales and gross profit, so the statement always adds up.
  const costOfSales = round2(fin.netSales - fin.grossProfit);
  return [
    {
      title: 'Sales',
      lines: [{ label: 'Net Sales', amount: fin.netSales }],
      total: { label: 'Total Sales', amount: fin.netSales },
    },
    {
      title: 'Cost of Sales',
      lines: [{ label: 'Cost of Goods Sold (after stock change)', amount: costOfSales }],
      total: { label: 'Total Cost of Sales', amount: costOfSales },
    },
  ];
}

export function buildTradingAccount(fin: FinancialStatements): Statement {
  return {
    sections: [
      ...tradingSections(fin),
      {
        title: 'Stock and Purchases (for information)',
        lines: [
          { label: 'Opening Stock', amount: fin.openingStockValue },
          { label: 'Net Purchases', amount: fin.netPurchases },
          { label: 'Closing Stock', amount: fin.closingStockValue },
        ],
      },
    ],
    result: { label: fin.grossProfit >= 0 ? 'Gross Profit' : 'Gross Loss', amount: fin.grossProfit },
  };
}

export function buildProfitAndLoss(fin: FinancialStatements, period: Period): Statement {
  const income = accountLines(period, 'Income Accounts', ['SALES_MAIN', 'DISCOUNT_RECEIVED']);
  const expenses = accountLines(period, 'Expense Accounts', ['PURCHASE_MAIN', 'DISCOUNT_ALLOWED', 'COST_OF_GOODS_SOLD']);
  const [sales, cost] = tradingSections(fin);
  return {
    sections: [
      sales,
      { ...cost, total: { label: 'Total Cost of Sales', amount: cost.lines[0].amount } },
      {
        title: 'Gross Profit',
        lines: [{ label: fin.grossProfit >= 0 ? 'Gross Profit' : 'Gross Loss', amount: fin.grossProfit }],
      },
      { title: 'Other Income', lines: income, total: { label: 'Total Other Income', amount: fin.otherIncome } },
      {
        title: 'Operating Expenses',
        lines: expenses,
        total: { label: 'Total Operating Expenses', amount: fin.operatingExpenses },
      },
    ],
    result: { label: fin.netProfit >= 0 ? 'Net Profit' : 'Net Loss', amount: fin.netProfit },
  };
}

export function buildCashFlow(flow: CashFlowStatementData): Statement {
  const activity = (title: string, section: string, total: number): StatementSection => ({
    title,
    lines: flow.lines.filter((l) => l.section === section).map((l) => ({ label: l.label, amount: l.amount })),
    total: { label: `Net ${title}`, amount: total },
  });
  return {
    sections: [
      { title: 'Opening', lines: [{ label: 'Opening Cash & Bank', amount: flow.openingCashAndBank }] },
      activity('Operating Activities', 'Operating', flow.netOperatingCash),
      activity('Investing Activities', 'Investing', flow.investingCashFlow),
      activity('Financing Activities', 'Financing', flow.financingCashFlow),
    ],
    result: { label: 'Closing Cash & Bank', amount: flow.closingCashAndBank },
  };
}

/** The same statement as table rows, for PDF, Excel and CSV. */
export function statementRows(statement: Statement, format: (n: number) => string): string[][] {
  return [
    ...statement.sections.flatMap((s) => [
      ...s.lines.map((l) => [s.title, l.label, format(l.amount)]),
      ...(s.total ? [[s.title, s.total.label, format(s.total.amount)]] : []),
    ]),
    ['', statement.result.label, format(statement.result.amount)],
  ];
}
