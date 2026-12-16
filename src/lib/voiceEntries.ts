/**
 * Money entries heard by voice ("500 kharcha chai", "Ali se 2000 wasool"). They only go into a list on screen:
 * the person checks each line and presses Save. Nothing here writes anything.
 */
import { normalizeSpeech } from './voiceCommands';
import { inCommonWords, joiners, withoutRequestWords } from './voiceLanguages';
import type { AppLanguage } from '../types/accounting';

export type EntryKind = 'account' | 'sale' | 'purchase' | 'expense' | 'receipt' | 'payment' | 'employee' | 'salary' | 'item' | 'delete' | 'edit';
export type NewCategory = 'Customers' | 'Suppliers' | 'Expense Accounts';

export interface HeardEntry {
  kind: EntryKind;
  amount: number;
  /** The customer, supplier or expense account named; '' when the person still has to choose it. */
  accountId: string;
  /** The sentence as heard, kept as the entry's note. */
  note: string;
  /** For a new account. */
  name?: string;
  category?: NewCategory;
  /** A sale or purchase paid in cash on the spot, not left on the account. */
  paid?: boolean;
  /** A salary given ahead of time. */
  advance?: boolean;
}

export interface NamedAccount {
  id: string;
  name: string;
  category: string;
}

export const CATEGORY_OF: Record<'expense' | 'receipt' | 'payment', string> = { expense: 'Expense Accounts', receipt: 'Customers', payment: 'Suppliers' };

const WORD_NUMBERS: Record<string, number> = {
  aik: 1, ek: 1, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chay: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20, pachas: 50,
  'ایک': 1, 'دو': 2, 'تین': 3, 'چار': 4, 'پانچ': 5, 'چھ': 6, 'سات': 7, 'آٹھ': 8, 'نو': 9, 'دس': 10, 'بیس': 20, 'پچاس': 50,
};
const TIMES: Record<string, number> = {
  so: 100, sau: 100, hundred: 100, 'سو': 100,
  hazar: 1000, hazaar: 1000, thousand: 1000, k: 1000, 'ہزار': 1000,
  lakh: 100000, lac: 100000, 'لاکھ': 100000,
};

/** Urdu and Arabic digits as 0-9, and "1,500" as 1500. */
const plainDigits = (text: string): string =>
  text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/(\d)[,٬](?=\d)/g, '$1');

/** The amount in a sentence: digits, or words next to "hundred / thousand / lakh". 0 when there is none. */
export function amountIn(text: string): number {
  const tokens = plainDigits(text.toLowerCase())
    .replace(/(\d)\s*(?=k\b)/g, '$1 ')
    .split(/[^\p{L}\p{M}\p{N}.]+/u)
    .filter(Boolean);
  let best = 0;
  let total = 0;
  let current = 0;
  let real = false; // a run counts only with digits or a "thousand" in it: "ek chai" is not an amount
  const end = () => {
    if (real) best = Math.max(best, total + current);
    total = current = 0;
    real = false;
  };
  for (const token of tokens) {
    const word = token.replace(/\.+$/, '');
    if (/^\d+(\.\d+)?$/.test(word)) {
      if (current) end();
      current = Number(word);
      real = true;
    } else if (word in TIMES && (current || (word !== 'so' && word !== 'k'))) {
      if (TIMES[word] === 100) current = (current || 1) * 100;
      else {
        total += (current || 1) * TIMES[word];
        current = 0;
      }
      real = true;
    } else if (word in WORD_NUMBERS) {
      current += WORD_NUMBERS[word];
    } else end();
  }
  end();
  return Math.round(best * 100) / 100;
}

const has = (said: string, ...words: string[]): boolean => words.some((w) => ` ${said} `.includes(` ${normalizeSpeech(w)} `));

function accountNamed(said: string, accounts: readonly NamedAccount[], ...categories: string[]): string {
  let best: NamedAccount | null = null;
  for (const a of accounts) {
    if (!categories.includes(a.category)) continue;
    // "Rent Expense" is also meant by just "rent".
    const full = normalizeSpeech(a.name);
    const short = full.replace(/ (expense|expenses|account)$/, '');
    // Chinese is written without spaces, so there a name is looked for anywhere.
    const found = /\p{Script=Han}/u.test(full) ? said.includes(full) : short.length >= 3 && (has(said, full) || has(said, short));
    if (found && (!best || full.length > normalizeSpeech(best.name).length)) best = a;
  }
  return best?.id ?? '';
}

const SALE = ['sale', 'sales', 'sell', 'sold', 'invoice', 'bikri', 'becha', 'فروخت', 'سیل', 'بیچا', 'انوائس'];
const PURCHASE = ['purchase', 'purchases', 'khareed', 'kharida', 'kharidi', 'kharidari', 'خرید', 'خریدا', 'خریداری', 'پرچیز'];
const BILL = ['bill', 'بل'];
const UTILITY = ['bijli', 'electricity', 'gas', 'pani', 'water', 'phone', 'internet', 'بجلی', 'گیس', 'پانی', 'فون', 'انٹرنیٹ'];
const EXPENSE = ['kharcha', 'kharch', 'expense', 'خرچ', 'خرچہ', 'ایکسپنس'];
// Returns and order papers are made on their own forms.
const OWN_FORM = ['return', 'wapsi', 'order', 'quotation', 'estimate', 'proforma', 'challan', 'واپسی', 'ریٹرن', 'آرڈر', 'کوٹیشن', 'ایسٹیمیٹ', 'پروفارما', 'چالان'];
const LOOKING = ['open', 'show', 'kholo', 'dikhao', 'dikhaen', 'report', 'کھولو', 'دکھاؤ', 'رپورٹ'];
const CASH = ['cash', 'naqd', 'naqad', 'نقد', 'کیش'];
const THAT_ONE = ['us', 'uss', 'usko', 'usay', 'use', 'usmein', 'unko', 'اس', 'اسے', 'ان'];

const CUSTOMER_WORDS = ['customer', 'gahak', 'گاہک', 'کسٹمر'];
const SUPPLIER_WORDS = ['supplier', 'سپلائر'];
const EXPENSE_ACCOUNT_WORDS = ['expense account', 'expense khata', 'kharche ka account', 'kharcha account', 'خرچ کا کھاتہ', 'خرچ کا اکاؤنٹ'];
const ACCOUNT_WORDS = ['account', 'khata', 'اکاؤنٹ', 'کھاتہ', ...CUSTOMER_WORDS, ...SUPPLIER_WORDS];
const MADE_NEW = ['new', 'create', 'naya', 'nayi', 'nai', 'banao', 'bnao', 'banado', 'bana', 'kholo', 'naam', 'name', 'named', 'نیا', 'نئی', 'نئے', 'بناؤ', 'بنا', 'کھولو', 'نام'];
const ADDED = ['add', 'make', 'داخل', 'شامل'];
const INTO = ['mein', 'me', 'main', 'in', 'میں'];

// Removing only ever lists what was named; the person presses its own Delete button.
const REMOVE = ['delete', 'remove', 'mitao', 'mita', 'mitado', 'mitaa', 'hatao', 'hata', 'hatado', 'khatam', 'khatm', 'ڈیلیٹ', 'حذف', 'مٹاؤ', 'مٹا', 'ہٹاؤ', 'ہٹا', 'ختم'];
// Changing lists what was named, to be corrected on screen.
const CHANGE = ['edit', 'change', 'update', 'correct', 'badlo', 'badal', 'badlein', 'tabdeel', 'durust', 'theek', 'sahi', 'ایڈٹ', 'بدلو', 'بدل', 'تبدیل', 'درست', 'ٹھیک', 'صحیح'];
const LAST = ['last', 'aakhri', 'akhri', 'pichli', 'pichla', 'آخری', 'پچھلی', 'پچھلا'];
const STAFF = ['employee', 'staff', 'worker', 'mulazim', 'mulazam', 'mazdoor', 'ملازم', 'مزدور', 'سٹاف', 'اسٹاف'];
const SALARY = ['salary', 'tankhwah', 'tankhah', 'tankha', 'تنخواہ'];
const ADVANCE = ['advance', 'peshgi', 'ایڈوانس', 'پیشگی'];
const ITEM = ['item', 'product', 'آئٹم', 'پروڈکٹ'];

/** The new name in a request such as "naya mulazim Ahmed tankhwah 30000": what is left without the request's words. */
function nameIn(text: string, language: AppLanguage): string {
  return withoutRequestWords(text, language)
    .split(/[\s,.۔،]+/)
    .filter((word) => word && !NOT_A_NAME.has(normalizeSpeech(word)) && !/^\d+$/.test(word))
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** Removing something, adding staff, paying a salary or adding an item. Undefined: the sentence is none of these. */
function otherRequest(text: string, known: readonly NamedAccount[], language: AppLanguage): HeardEntry | null | undefined {
  const common = inCommonWords(text, language);
  const said = normalizeSpeech(common);
  const spoken = normalizeSpeech(apart(text));
  const amount = amountIn(common);
  const note = text.trim();
  const removing = has(said, ...REMOVE);
  // "change language" and the like name a screen, not a record.
  const changing = !removing && has(said, ...CHANGE);
  if (removing || changing) {
    // "Ahmed" names the account, staff member or item; a voucher number or "last entry" names an entry.
    const named = accountNamed(spoken, known.filter((a) => !a.id.startsWith('new:')), 'Customers', 'Suppliers', 'Expense Accounts', 'Account', 'Staff', 'Item', 'Voucher');
    const last = has(said, ...LAST) ? known.find((a) => a.category === 'Voucher')?.id : '';
    if (removing) return { kind: 'delete', amount: 0, accountId: named || last || '', note };
    if (named || last || amount > 0 || has(said, 'entry', 'account', 'khata', ...STAFF, ...ITEM, 'اندراج', 'کھاتہ')) return { kind: 'edit', amount, accountId: named || last || '', note };
    return undefined;
  }
  const making = has(said, ...MADE_NEW, ...ADDED);
  if (has(said, ...STAFF) && making) {
    const name = nameIn(text, language);
    return name.length < 2 ? null : { kind: 'employee', amount, accountId: '', name, note };
  }
  if (has(said, ...ITEM) && making) {
    const name = nameIn(text, language);
    return name.length < 2 ? null : { kind: 'item', amount, accountId: '', name, note };
  }
  if (amount > 0 && has(said, ...SALARY, ...ADVANCE)) {
    const employee = accountNamed(spoken, known, 'Staff');
    // A salary with no staff list is an ordinary expense.
    if (employee || (has(said, ...ADVANCE) && known.some((a) => a.category === 'Staff'))) return { kind: 'salary', amount, accountId: employee, note, advance: has(said, ...ADVANCE) };
  }
  return undefined;
}

/** "删除Ahmed": a space where Chinese meets letters or figures, so a name there can be found. */
const apart = (text: string): string => text.replace(/(\p{Script=Han})(?=[A-Za-z0-9])|([A-Za-z0-9])(?=\p{Script=Han})/gu, '$1$2 ');

/** Words that belong to the request and not to the name of the new account. */
const NOT_A_NAME = new Set(
  [
    'new', 'create', 'add', 'make', 'naya', 'nayi', 'nai', 'banao', 'bnao', 'banado', 'banana', 'bana', 'kholo', 'open', 'do', 'de', 'dein', 'dain', 'den', 'dijiye', 'kar', 'karo', 'kardo', 'karen', 'krdo', 'kro',
    'account', 'accounts', 'customer', 'supplier', 'gahak', 'khata', 'expense', 'kharcha', 'kharche', 'naam', 'nam', 'name', 'named', 'called', 'with', 'ka', 'ke', 'ki', 'ko', 'sa', 'se', 'say', 'is', 'iss', 'ek', 'aik', 'a', 'an', 'the', 'of', 'please', 'mera', 'mujhe', 'wala', 'aur', 'or', 'and', 'phir',
    'employee', 'staff', 'worker', 'mulazim', 'mulazam', 'mazdoor', 'item', 'product', 'salary', 'tankhwah', 'tankhah', 'tankha', 'monthly', 'mahana', 'rate', 'price', 'qeemat', 'keemat', 'rupees', 'rupay', 'rs', 'hazar', 'hazaar', 'thousand', 'lakh', 'sau', 'hundred',
    'ملازم', 'مزدور', 'سٹاف', 'آئٹم', 'پروڈکٹ', 'تنخواہ', 'ماہانہ', 'ریٹ', 'قیمت', 'روپے', 'ہزار', 'لاکھ', 'سو',
    'نیا', 'نئی', 'نئے', 'بناؤ', 'بنانا', 'بنا', 'کھولو', 'دو', 'دیں', 'کر', 'کرو', 'کریں', 'اکاؤنٹ', 'کھاتہ', 'گاہک', 'کسٹمر', 'سپلائر', 'خرچ', 'نام', 'کا', 'کے', 'کی', 'کو', 'سے', 'اس', 'ایک', 'والا', 'اور', 'پھر', 'شامل', 'داخل',
  ].map(normalizeSpeech)
);

interface NewAccount {
  name: string;
  category: NewCategory;
  /** The person did not say customer or supplier: what is done with the account next decides. */
  guessed: boolean;
}

/** "Ali Traders naam ka naya account banao": the account asked for, or null. */
function newAccountIn(text: string, language: AppLanguage): NewAccount | null {
  const said = normalizeSpeech(inCommonWords(text, language));
  if (!has(said, ...ACCOUNT_WORDS)) return null;
  if (!has(said, ...MADE_NEW) && !(has(said, ...ADDED) && !has(said, ...INTO))) return null;
  const name = withoutRequestWords(text, language)
    .split(/[\s,.۔،]+/)
    .filter((word) => word && !NOT_A_NAME.has(normalizeSpeech(word)) && !/^\d+$/.test(word))
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
  if (name.length < 2) return null;
  if (has(said, ...EXPENSE_ACCOUNT_WORDS)) return { name, category: 'Expense Accounts', guessed: false };
  if (has(said, ...SUPPLIER_WORDS)) return { name, category: 'Suppliers', guessed: false };
  return { name, category: 'Customers', guessed: !has(said, ...CUSTOMER_WORDS) };
}

const TRADE = ['Customers', 'Suppliers'];

function moneyEntry(text: string, accounts: readonly NamedAccount[], asked: boolean, language: AppLanguage): HeardEntry | null {
  const common = inCommonWords(text, language);
  const amount = amountIn(common);
  const said = normalizeSpeech(common);
  // Names are matched in the words as they were spoken.
  const spoken = normalizeSpeech(apart(text));
  if (has(said, ...OWN_FORM)) return null;
  const sale = has(said, ...SALE);
  const purchase = has(said, ...PURCHASE);
  // Without an amount there is something to list only for goods asked for together with a new account.
  if (!(amount > 0) && !(asked && (sale || purchase))) return null;
  const entry = (kind: EntryKind, accountId: string): HeardEntry => ({ kind, amount, accountId, note: text.trim(), paid: has(said, ...CASH) });

  if (sale || purchase) {
    if (has(said, ...LOOKING)) return null;
    const kind = purchase ? 'purchase' : 'sale';
    const party = accountNamed(spoken, accounts, ...TRADE);
    return entry(kind, party || (has(said, ...CASH) ? 'cash' : ''));
  }

  const customer = accountNamed(spoken, accounts, 'Customers');
  const supplier = accountNamed(spoken, accounts, 'Suppliers');
  const utility = has(said, ...BILL) && has(said, ...UTILITY) && !customer && !supplier;
  // Any other "bill" is made on its own form.
  if (has(said, ...BILL) && !utility && !has(said, ...EXPENSE)) return null;
  let kind: EntryKind;
  if (has(said, 'wasool', 'wasooli', 'wasuli', 'received', 'receipt', 'mile', 'mila', 'aaye', 'aye', 'وصول', 'وصولی', 'ملے', 'ملا', 'آئے', 'رسید')) kind = 'receipt';
  else if (utility || has(said, ...EXPENSE)) kind = 'expense';
  else if (has(said, 'paid', 'payment', 'diye', 'diya', 'adaigi', 'دیے', 'دئیے', 'دیا', 'ادا', 'ادائیگی', 'پیمنٹ')) kind = 'payment';
  else if (customer) kind = 'receipt';
  else if (supplier) kind = 'payment';
  else kind = 'expense';
  // "diye" with a customer's name, or "aaye" with a supplier's, still needs the person to choose.
  return entry(kind, accountNamed(spoken, accounts, CATEGORY_OF[kind]));
}

/** One sentence may ask for several things: "Ali naam ka account banao aur us mein 5000 ki purchase add karo". */
function steps(text: string, language: AppLanguage): string[] {
  const means = (part: string) => {
    const said = normalizeSpeech(inCommonWords(part, language));
    return amountIn(said) > 0 || has(said, ...ACCOUNT_WORDS, ...SALE, ...PURCHASE, ...REMOVE, ...CHANGE, ...STAFF, ...ITEM);
  };
  const words = ['aur', 'or', 'and', 'phir', 'اور', 'پھر', ...joiners(language)].join('|');
  // Chinese is written without spaces between words.
  const gap = language === 'zh' ? '\\s*' : '\\s+';
  const parts = text.split(new RegExp(`${gap}(?:${words})${gap}`, 'i'));
  return (parts.length > 1 && parts.every(means) ? parts : [text]).flatMap((part) => {
    // "... account banao us mein 5000 purchase": two requests with no "and" between them.
    const cut = part.match(/^(.*?(?:account|khata|customer|supplier|naam|اکاؤنٹ|کھاتہ|گاہک|سپلائر|بناؤ|banao|bnao).*?)\s+((?:us ?mein|us ?me|us ?ko|usko|usay|usmein|اس میں|اس کو|اسے)\s.*)$/i);
    return cut ? [cut[1], cut[2]] : [part];
  });
}

/**
 * What was asked, in order. An account that is still to be made is referred to as "new:<its place in the result>";
 * `accounts` may also hold ones waiting in the list from an earlier sentence, with "new:<key>" ids.
 */
export function parseEntries(text: string, accounts: readonly NamedAccount[] = [], language: AppLanguage = 'en'): HeardEntry[] {
  const result: HeardEntry[] = [];
  const known: NamedAccount[] = [...accounts];
  let latest: { id: string; guessed: boolean; entry: HeardEntry | null } | null = null;
  const pending = [...accounts].reverse().find((a) => a.id.startsWith('new:'));
  const parts = steps(text, language);
  const asked = parts.some((p) => newAccountIn(p, language));
  for (const part of parts) {
    const other = otherRequest(part, known, language);
    if (other !== undefined) {
      if (other) result.push(other);
      continue;
    }
    const made = newAccountIn(part, language);
    if (made) {
      const id = `new:${result.length}`;
      const entry: HeardEntry = { kind: 'account', amount: 0, accountId: id, note: part.trim(), name: made.name, category: made.category };
      result.push(entry);
      known.push({ id, name: made.name, category: made.category });
      latest = { id, guessed: made.guessed, entry };
      continue;
    }
    const entry = moneyEntry(part, known, asked, language);
    if (!entry) continue;
    const said = normalizeSpeech(part);
    const link = latest ?? (pending && has(said, ...THAT_ONE) ? { id: pending.id, guessed: false, entry: null } : null);
    if (link && entry.kind !== 'expense' && (!entry.accountId || entry.accountId === 'cash' || entry.accountId === link.id)) {
      entry.accountId = link.id;
      if (link.guessed && link.entry) {
        link.entry.category = entry.kind === 'sale' || entry.kind === 'receipt' ? 'Customers' : 'Suppliers';
        link.guessed = false;
      }
    }
    result.push(entry);
  }
  return result;
}

/** The next free number after `wanted` ("PV-009" -> "PV-010" when 009 is used), for saving several in one go. */
export function freeNumber(wanted: string, used: ReadonlySet<string>): string {
  let number = wanted;
  while (used.has(number.trim().toLowerCase())) {
    const match = number.match(/^(.*?)(\d+)(\D*)$/);
    if (!match) return `${number}-2`;
    number = match[1] + String(Number(match[2]) + 1).padStart(match[2].length, '0') + match[3];
  }
  return number;
}
