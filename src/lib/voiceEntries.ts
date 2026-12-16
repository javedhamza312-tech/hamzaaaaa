/**
 * Money entries heard by voice ("500 kharcha chai", "Ali se 2000 wasool"). They only go into a list on screen:
 * the person checks each line and presses Save. Nothing here writes anything.
 */
import { normalizeSpeech } from './voiceCommands';

export type EntryKind = 'expense' | 'receipt' | 'payment';

export interface HeardEntry {
  kind: EntryKind;
  amount: number;
  /** The customer, supplier or expense account named; '' when the person still has to choose it. */
  accountId: string;
  /** The sentence as heard, kept as the entry's note. */
  note: string;
}

export interface NamedAccount {
  id: string;
  name: string;
  category: string;
}

export const CATEGORY_OF: Record<EntryKind, string> = { expense: 'Expense Accounts', receipt: 'Customers', payment: 'Suppliers' };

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

function accountNamed(said: string, accounts: readonly NamedAccount[], category: string): string {
  let best: NamedAccount | null = null;
  for (const a of accounts) {
    if (a.category !== category) continue;
    // "Rent Expense" is also meant by just "rent".
    const full = normalizeSpeech(a.name);
    const short = full.replace(/ (expense|expenses|account)$/, '');
    if (short.length >= 3 && (has(said, full) || has(said, short)) && (!best || full.length > normalizeSpeech(best.name).length)) best = a;
  }
  return best?.id ?? '';
}

function oneEntry(text: string, accounts: readonly NamedAccount[]): HeardEntry | null {
  const amount = amountIn(text);
  if (!(amount > 0)) return null;
  const said = normalizeSpeech(text);
  // Bills with goods on them are made on their own form, never as a plain money entry.
  if (has(said, 'invoice', 'bill', 'sale', 'purchase', 'khareed', 'انوائس', 'بل', 'فروخت', 'خرید', 'خریداری')) return null;

  const customer = accountNamed(said, accounts, 'Customers');
  const supplier = accountNamed(said, accounts, 'Suppliers');
  let kind: EntryKind;
  if (has(said, 'wasool', 'wasooli', 'wasuli', 'received', 'receipt', 'mile', 'mila', 'aaye', 'aye', 'وصول', 'وصولی', 'ملے', 'ملا', 'آئے', 'رسید')) kind = 'receipt';
  else if (has(said, 'kharcha', 'kharch', 'expense', 'خرچ', 'خرچہ', 'ایکسپنس')) kind = 'expense';
  else if (has(said, 'paid', 'payment', 'diye', 'diya', 'adaigi', 'دیے', 'دئیے', 'دیا', 'ادا', 'ادائیگی', 'پیمنٹ')) kind = 'payment';
  else if (customer) kind = 'receipt';
  else if (supplier) kind = 'payment';
  else kind = 'expense';
  // "diye" with a customer's name, or "aaye" with a supplier's, still needs the person to choose.
  return { kind, amount, accountId: accountNamed(said, accounts, CATEGORY_OF[kind]), note: text.trim() };
}

/** One sentence may hold several entries: "500 chai aur 2000 kiraya". */
export function parseEntries(text: string, accounts: readonly NamedAccount[] = []): HeardEntry[] {
  const parts = text.split(/\s+(?:aur|and|phir|اور|پھر)\s+/i);
  const pieces = parts.length > 1 && parts.every((p) => amountIn(p) > 0) ? parts : [text];
  return pieces.map((p) => oneEntry(p, accounts)).filter((e): e is HeardEntry => e !== null);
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
