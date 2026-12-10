import type { Account, JournalEntry } from '../types/accounting';
import { addMoney, subMoney } from '../types/accounting';
import { isYearClose } from './accountingEngine';

/** Monthly spending limits, one per expense account (account id -> limit). Saved per business. */
export interface BudgetSettings {
  limits: Record<string, number>;
}

export const DEFAULT_BUDGET_SETTINGS: BudgetSettings = { limits: {} };
/** From this share of the limit a line is flagged as "close to the limit". */
export const BUDGET_WARN_AT = 0.8;
export const MAX_BUDGET_LIMIT = 1_000_000_000_000;

export type BudgetLevel = 'ok' | 'near' | 'over';

export interface BudgetLine {
  accountId: string;
  name: string;
  limit: number;
  spent: number;
  /** spent / limit, 0 when no limit. */
  ratio: number;
  level: BudgetLevel;
}

/** Accounts that are not real spending (stock purchases, cost of goods, discounts) cannot carry a budget. */
const NOT_SPENDING = new Set(['PURCHASE_MAIN', 'COST_OF_GOODS_SOLD', 'DISCOUNT_ALLOWED']);
export const isBudgetable = (a: Account): boolean =>
  a.category === 'Expense Accounts' && !NOT_SPENDING.has(a.systemCode || '');

export const budgetLevel = (spent: number, limit: number): BudgetLevel =>
  limit <= 0 ? 'ok' : spent > limit ? 'over' : spent >= limit * BUDGET_WARN_AT ? 'near' : 'ok';

/** Keep only usable limits: finite numbers above zero for expense accounts that exist. */
export function cleanLimits(limits: Record<string, unknown> | undefined, accounts: Account[]): Record<string, number> {
  const valid = new Set(accounts.filter(isBudgetable).map((a) => a.id));
  const out: Record<string, number> = {};
  for (const [id, raw] of Object.entries(limits || {})) {
    const n = Number(raw);
    if (valid.has(id) && Number.isFinite(n) && n > 0 && n <= MAX_BUDGET_LIMIT) out[id] = Math.round(n * 100) / 100;
  }
  return out;
}

/** Spending of one month (YYYY-MM) against each limit, worst first. Reads the same ledger as the reports. */
export function computeBudgetLines(params: {
  accounts: Account[];
  journalEntries: JournalEntry[];
  limits: Record<string, number>;
  month: string;
}): BudgetLine[] {
  const { accounts, journalEntries, limits, month } = params;
  const spentBy = new Map<string, number>();
  for (const e of journalEntries) {
    if (e.date.slice(0, 7) !== month || !(e.accountId in limits) || isYearClose(e)) continue;
    spentBy.set(e.accountId, addMoney(spentBy.get(e.accountId) || 0, subMoney(e.debit || 0, e.credit || 0)));
  }
  const lines: BudgetLine[] = [];
  for (const a of accounts) {
    const limit = limits[a.id];
    if (!limit || !isBudgetable(a)) continue;
    const spent = Math.max(0, spentBy.get(a.id) || 0);
    lines.push({ accountId: a.id, name: a.name, limit, spent, ratio: spent / limit, level: budgetLevel(spent, limit) });
  }
  return lines.sort((x, y) => y.ratio - x.ratio);
}
