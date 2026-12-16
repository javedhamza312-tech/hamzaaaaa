/**
 * What a spoken sentence asks the app to do, in English, Roman Urdu or Urdu.
 *
 * Voice only ever OPENS things (a screen, an empty form, an account). Nothing is saved, changed or deleted by voice:
 * a word heard wrongly must never touch the books.
 */

import { inCommonWords } from './voiceLanguages';
import type { AppLanguage } from '../types/accounting';

export type VoiceForm = 'sales' | 'purchase' | 'expense' | 'receipt' | 'supplier_payment' | 'journal' | 'contra' | 'account' | 'quotation' | 'estimate' | 'proforma' | 'sales_order' | 'purchase_order' | 'delivery_challan' | 'sales_return' | 'purchase_return';

export type VoiceAction =
  | { kind: 'form'; form: VoiceForm; partyId?: string }
  | { kind: 'screen'; tab: 'dashboard' | 'accounts' | 'transactions' | 'inventory' | 'reports' | 'more'; page?: string }
  | { kind: 'people'; category: 'Customers' | 'Suppliers' }
  | { kind: 'sales-list' }
  | { kind: 'account'; id: string; name: string }
  | { kind: 'back' };

/** Lower case, one space between words, no punctuation; Urdu letter variants made the same. */
export const normalizeSpeech = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

/** Whole words only, so "pay" is not found inside "payroll". */
const has = (said: string, ...words: string[]): boolean => words.some((w) => ` ${said} `.includes(` ${normalizeSpeech(w)} `));

const MAKE = ['new', 'create', 'add', 'make', 'naya', 'nayi', 'nai', 'banao', 'banana', 'bana', 'likho', 'daalo', 'dalo', 'نیا', 'نئی', 'نئے', 'بناؤ', 'بنانا', 'بنا', 'لکھو', 'ڈالو', 'شامل'];

const INVOICE = ['invoice', 'invoices', 'bill', 'bills', 'sale', 'sales', 'انوائس', 'بل', 'فروخت', 'سیل'];
const PURCHASE = ['purchase', 'purchases', 'khareed', 'kharidari', 'خرید', 'خریداری', 'پرچیز'];
const EXPENSE = ['expense', 'expenses', 'kharcha', 'kharch', 'akhrajat', 'خرچ', 'خرچہ', 'اخراجات', 'ایکسپنس'];
const RECEIPT = ['receipt', 'receive payment', 'payment received', 'wasooli', 'wasuli', 'وصولی', 'وصول', 'رسید'];
const PAYMENT = ['payment', 'pay', 'adaigi', 'ادائیگی', 'پیمنٹ'];

const REPORTS: Array<[string, string[]]> = [
  ['trial_balance', ['trial balance', 'ٹرائل بیلنس']],
  ['profit_loss', ['profit and loss', 'profit loss', 'profit', 'munafa', 'nafa nuqsan', 'منافع', 'نفع نقصان', 'پرافٹ']],
  ['balance_sheet', ['balance sheet', 'بیلنس شیٹ']],
  ['cash_flow', ['cash flow', 'کیش فلو']],
  ['day_book', ['day book', 'daybook', 'roznamcha', 'روزنامچہ', 'ڈے بک']],
  ['cash_book', ['cash book', 'cashbook', 'کیش بک']],
  ['bank_book', ['bank book', 'بینک بک']],
  ['expense_report', ['expense report', 'kharchon ki report', 'خرچ کی رپورٹ']],
  ['aging_report', ['aging', 'ageing']],
  ['tax_report', ['tax summary', 'tax report', 'ٹیکس رپورٹ']],
  ['sales_report', ['sales report', 'sales register', 'سیل رپورٹ']],
  ['purchase_report', ['purchase report', 'purchase register', 'خرید رپورٹ']],
];

/** Every other page of the app, by the words people use for it. Checked in this order. */
const PAGES: Array<['transactions' | 'inventory' | 'reports' | 'more', string, string[]]> = [
  ['reports', 'product_profitability', ['product profitability', 'item profit']],
  ['reports', 'party_analytics', ['party analytics', 'party report']],
  ['reports', 'inventory_valuation', ['inventory valuation', 'stock report', 'اسٹاک رپورٹ']],
  ['reports', 'trading_account', ['trading account']],
  ['reports', 'account_ledger', ['ledger report', 'account ledger', 'لیجر']],
  ['reports', 'production_report', ['production report']],
  ['reports', 'payroll_report', ['payroll report', 'salary report']],
  ['reports', 'piece_report', ['piece report', 'piece work report']],
  ['reports', 'data_check', ['data check']],
  ['transactions', 'recurring', ['recurring', 'ریکرنگ']],
  ['transactions', 'templates', ['templates', 'template', 'ٹیمپلیٹ']],
  ['transactions', 'commercial', ['orders', 'quotes', 'آرڈرز']],
  ['inventory', 'units', ['units', 'unit']],
  ['inventory', 'services', ['services', 'سروسز']],
  ['inventory', 'warehouses', ['warehouse', 'warehouses', 'godown', 'گودام']],
  ['inventory', 'categories', ['categories', 'category', 'کیٹیگری']],
  ['inventory', 'labels', ['labels', 'barcode', 'بارکوڈ']],
  ['inventory', 'movements', ['movements', 'stock history']],
  ['inventory', 'alerts', ['low stock', 'stock alert', 'کم اسٹاک']],
  ['inventory', 'valuation', ['stock value', 'stock valuation']],
  ['more', 'business', ['business settings', 'business profile', 'company', 'کاروبار']],
  ['more', 'misc', ['message settings', 'messages', 'پیغامات']],
  ['more', 'budgets', ['budget', 'budgets', 'بجٹ']],
  ['more', 'numbering', ['numbering', 'invoice number']],
  ['more', 'workspace:team', ['team', 'staff', 'users', 'ٹیم']],
  ['more', 'workspace:security', ['security', 'سیکیورٹی']],
  ['more', 'lock', ['app lock', 'lock', 'لاک']],
  ['more', 'signin', ['sign in methods', 'sign in']],
  ['more', 'audit', ['audit', 'history', 'ہسٹری']],
  ['more', 'installments', ['installment', 'instalment', 'installments', 'instalments', 'qist', 'قسط', 'اقساط']],
  ['more', 'pieceWork', ['piece work']],
  ['more', 'taxes', ['taxes', 'tax', 'ٹیکس']],
  ['more', 'desktop', ['desktop', 'laptop']],
  ['more', 'subscription', ['subscription', 'سبسکرپشن']],
];

/** The account whose name is in the sentence: the longest one, so "Ali Traders" wins over "Ali". */
function accountIn(said: string, accounts: ReadonlyArray<{ id: string; name: string }>) {
  let best: { id: string; name: string } | null = null;
  for (const a of accounts) {
    const name = normalizeSpeech(a.name);
    if (name.length >= 3 && has(said, name) && (!best || name.length > normalizeSpeech(best.name).length)) best = a;
  }
  return best;
}

export function parseVoice(text: string, accounts: ReadonlyArray<{ id: string; name: string }> = [], language: AppLanguage = 'en'): VoiceAction | null {
  const action = parseAction(text, accounts, language);
  if (action?.kind !== 'form' || action.form === 'account') return action;
  const party = accountIn(normalizeSpeech(text), accounts);
  return party ? { ...action, partyId: party.id } : action;
}

function parseAction(text: string, accounts: ReadonlyArray<{ id: string; name: string }>, language: AppLanguage): VoiceAction | null {
  const said = normalizeSpeech(inCommonWords(text, language));
  if (!said) return null;
  const make = has(said, ...MAKE);
  const report = has(said, 'report', 'reports', 'رپورٹ', 'رپورٹس');

  if (has(said, 'back', 'go back', 'wapas', 'واپس', 'پیچھے')) return { kind: 'back' };

  for (const [page, words] of REPORTS) if (has(said, ...words)) return { kind: 'screen', tab: 'reports', page };

  // "Ali ka khata": a named account wins over the general words around it, unless something new is being made.
  if (!make) {
    const account = accountIn(normalizeSpeech(text), accounts);
    if (account) return { kind: 'account', id: account.id, name: account.name };
  }

  const giveBack = has(said, 'return', 'wapsi', 'واپسی', 'ریٹرن');
  if (giveBack) return { kind: 'form', form: has(said, 'purchase', 'خرید', 'پرچیز', 'supplier') ? 'purchase_return' : 'sales_return' };
  if (has(said, 'sales order', 'sale order', 'سیل آرڈر')) return { kind: 'form', form: 'sales_order' };
  if (has(said, 'purchase order', 'خرید آرڈر', 'پرچیز آرڈر')) return { kind: 'form', form: 'purchase_order' };
  if (has(said, 'proforma', 'پروفارما')) return { kind: 'form', form: 'proforma' };
  if (has(said, 'challan', 'delivery', 'چالان')) return { kind: 'form', form: 'delivery_challan' };
  if (!make) for (const [tab, page, words] of PAGES) if (has(said, ...words)) return { kind: 'screen', tab, page };

  if (has(said, 'quotation', 'کوٹیشن')) return { kind: 'form', form: 'quotation' };
  if (has(said, 'estimate', 'ایسٹیمیٹ')) return { kind: 'form', form: 'estimate' };
  if (has(said, 'journal', 'جرنل')) return { kind: 'form', form: 'journal' };
  if (has(said, 'contra', 'کنٹرا')) return { kind: 'form', form: 'contra' };
  if (has(said, ...RECEIPT)) return { kind: 'form', form: 'receipt' };

  if (make && has(said, 'customer', 'supplier', 'account', 'khata', 'گاہک', 'کسٹمر', 'سپلائر', 'اکاؤنٹ', 'کھاتہ')) return { kind: 'form', form: 'account' };

  if (!report) {
    if (has(said, ...EXPENSE)) return { kind: 'form', form: 'expense' };
    if (has(said, ...PURCHASE)) return { kind: 'form', form: 'purchase' };
    if (has(said, ...INVOICE)) return make ? { kind: 'form', form: 'sales' } : { kind: 'sales-list' };
    if (has(said, ...PAYMENT)) return { kind: 'form', form: 'supplier_payment' };
  }

  if (has(said, 'customer', 'customers', 'gahak', 'گاہک', 'کسٹمر')) return { kind: 'people', category: 'Customers' };
  if (has(said, 'supplier', 'suppliers', 'سپلائر')) return { kind: 'people', category: 'Suppliers' };
  if (report) return { kind: 'screen', tab: 'reports' };
  if (has(said, 'account', 'accounts', 'khata', 'khate', 'اکاؤنٹ', 'اکاؤنٹس', 'کھاتہ', 'کھاتے')) return { kind: 'screen', tab: 'accounts' };
  if (has(said, 'transaction', 'transactions', 'len den', 'لین دین')) return { kind: 'screen', tab: 'transactions' };
  if (has(said, 'stock', 'inventory', 'items', 'item', 'maal', 'اسٹاک', 'سٹاک', 'مال', 'آئٹم')) return { kind: 'screen', tab: 'inventory' };
  if (has(said, 'backup', 'بیک اپ')) return { kind: 'screen', tab: 'more', page: 'backup' };
  if (has(said, 'help', 'madad', 'مدد', 'ہیلپ')) return { kind: 'screen', tab: 'more', page: 'help' };
  if (has(said, 'language', 'zuban', 'زبان')) return { kind: 'screen', tab: 'more', page: 'language' };
  if (has(said, 'payroll', 'salary', 'tankhwah', 'تنخواہ')) return { kind: 'screen', tab: 'more', page: 'payroll' };
  if (has(said, 'setting', 'settings', 'سیٹنگ', 'سیٹنگز', 'ترتیبات')) return { kind: 'screen', tab: 'more', page: 'settings' };
  if (has(said, 'dashboard', 'home', 'ڈیش بورڈ', 'ہوم')) return { kind: 'screen', tab: 'dashboard' };
  return null;
}
