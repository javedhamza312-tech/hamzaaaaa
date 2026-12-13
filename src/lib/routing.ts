import { MainTab } from '../types/accounting';
import { undoOwnHistoryEntry } from './useBackToClose';

// Each main section and sub-page has its own address, so refresh, back/forward, bookmarks and shared links work.
// The same list of sections is in vercel.json (server rewrite) and public/sw.js (offline page).
export const TAB_PATHS: Record<MainTab, string> = {
  dashboard: '/dashboard',
  accounts: '/accounts',
  transactions: '/transactions',
  inventory: '/inventory',
  reports: '/reports',
  more: '/more',
};

/** Page key -> the part of the address after the section. A section's first page has no entry: it is the bare address. */
export const SUB_PATHS: Partial<Record<MainTab, Record<string, string>>> = {
  transactions: {
    commercial: 'orders',
    recurring: 'recurring',
    templates: 'templates',
  },
  inventory: {
    units: 'units',
    services: 'services',
    warehouses: 'warehouses',
    categories: 'categories',
    labels: 'labels',
    movements: 'movements',
    alerts: 'alerts',
    valuation: 'valuation',
    ledger: 'ledger',
  },
  reports: {
    trial_balance: 'trial-balance',
    profit_loss: 'profit-loss',
    balance_sheet: 'balance-sheet',
    cash_flow: 'cash-flow',
    expense_report: 'expenses',
    aging_report: 'aging',
    product_profitability: 'product-profitability',
    party_analytics: 'party-analytics',
    inventory_valuation: 'inventory-valuation',
    tax_report: 'tax-summary',
    sales_tax_register: 'sales-tax-register',
    trading_account: 'trading-account',
    day_book: 'day-book',
    cash_book: 'cash-book',
    bank_book: 'bank-book',
    account_ledger: 'account-ledger',
    sales_report: 'sales-register',
    purchase_report: 'purchase-register',
    production_report: 'production',
    payroll_report: 'payroll',
    piece_report: 'piece-work',
    data_check: 'data-check',
  },
  more: {
    settings: 'settings',
    business: 'settings/business',
    misc: 'settings/messages',
    budgets: 'settings/budgets',
    numbering: 'settings/numbering',
    workspace: 'settings/workspace',
    'workspace:profile': 'settings/workspace/profile',
    'workspace:team': 'settings/workspace/team',
    'workspace:operations': 'settings/workspace/operations',
    'workspace:security': 'settings/workspace/security',
    backup: 'settings/backup',
    lock: 'settings/app-lock',
    signin: 'settings/sign-in',
    audit: 'settings/audit',
    installments: 'instalments',
    payroll: 'payroll',
    pieceWork: 'piece-work',
    taxes: 'taxes',
    language: 'language',
    desktop: 'desktop',
    subscription: 'subscription',
    'subscription:about': 'subscription/about',
    help: 'help',
  },
};

const clean = (pathname: string): string => pathname.replace(/\/+$/, '').toLowerCase();

/** The section and page an address names. An unknown sub-address gives the section's first page (''). */
export function parsePath(pathname: string): { tab: MainTab; page: string } | null {
  const [, first, ...rest] = clean(pathname).split('/');
  const tab = (Object.keys(TAB_PATHS) as MainTab[]).find((t) => TAB_PATHS[t] === `/${first}`);
  if (!tab) return null;
  const slug = rest.join('/');
  const page = Object.entries(SUB_PATHS[tab] ?? {}).find(([, s]) => s === slug)?.[0] ?? '';
  return { tab, page };
}

export const tabFromPath = (pathname: string): MainTab | null => parsePath(pathname)?.tab ?? null;

export function pagePath(tab: MainTab, page = ''): string {
  const slug = SUB_PATHS[tab]?.[page];
  return slug ? `${TAB_PATHS[tab]}/${slug}` : TAB_PATHS[tab];
}

/** A new history entry, or the open full screen's entry is taken over (it is leaving the screen). */
function addEntry(path: string): void {
  if (window.history.state?.hpScreen) window.history.replaceState(null, '', path);
  else window.history.pushState({ hpFrom: window.location.pathname }, '', path);
}

/** Makes the address match the section on screen. */
export function syncTabUrl(tab: MainTab): void {
  const { pathname, search, hash } = window.location;
  const current = parsePath(pathname);
  if (current?.tab === tab) {
    // An address that names no page, such as /reports/nothing, becomes the section's own.
    const path = pagePath(tab, current.page);
    if (path !== clean(pathname)) window.history.replaceState(window.history.state, '', path + search + hash);
  } else if (current === null) {
    // "/" or an unknown path. The query is kept: Dropbox sends its sign-in answer back to "/".
    window.history.replaceState(window.history.state, '', TAB_PATHS[tab] + search + hash);
  } else {
    addEntry(TAB_PATHS[tab]);
  }
}

/** Makes the address match the page shown inside a section. `justOpened`: the section has only now appeared. */
export function syncPageUrl(tab: MainTab, page: string, justOpened: boolean): void {
  const { pathname, search, hash } = window.location;
  const path = pagePath(tab, page);
  if (pathname === path) return;
  const current = parsePath(pathname);
  if (current === null || (current.tab === tab && (justOpened || pagePath(tab, current.page) !== clean(pathname)))) {
    window.history.replaceState(window.history.state, '', path + search + hash);
  } else if (!window.history.state?.hpScreen && window.history.state?.hpFrom === path) {
    // The page's own Back button: step back, so the browser's Forward still works and history does not pile up.
    undoOwnHistoryEntry();
  } else {
    addEntry(path);
  }
}

/** A section's button was tapped while one of its pages is open: the address returns to the section's first page. */
export function openSectionRoot(tab: MainTab): void {
  const { pathname } = window.location;
  if (tabFromPath(pathname) === tab && pathname !== TAB_PATHS[tab]) addEntry(TAB_PATHS[tab]);
}
