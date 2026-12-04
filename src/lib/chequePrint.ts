/**
 * Prints the written parts of a cheque (date, payee, amount) onto the bank's own cheque leaf.
 * All sizes are millimetres. Banks place the boxes differently, so the whole print can be shifted.
 */
import { jsPDF } from 'jspdf';
import { numberToWords } from './accountingEngine';

export const CHEQUE_SIZE = { width: 178, height: 89 };

export interface ChequeDetails {
  payee: string;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  currency: string;
  accountPayeeOnly: boolean;
}

export interface ChequeOffset {
  x: number;
  y: number;
}

/** "One Thousand Only": the currency name is normally pre-printed on the leaf. */
export function chequeWords(amount: number, currency: string): string {
  return numberToWords(amount, currency).slice(currency.length + 1);
}

export function chequeDateDigits(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error('Enter the cheque date.');
  return `${match[3]}${match[2]}${match[1]}`;
}

export function chequeFigures(amount: number): string {
  return `${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/-`;
}

const OFFSET_KEY = 'hp_cheque_offset';

export function loadChequeOffset(): ChequeOffset {
  try {
    const saved = JSON.parse(localStorage.getItem(OFFSET_KEY) || '{}') as Partial<ChequeOffset>;
    return { x: Number(saved.x) || 0, y: Number(saved.y) || 0 };
  } catch {
    return { x: 0, y: 0 };
  }
}

export function saveChequeOffset(offset: ChequeOffset) {
  try {
    localStorage.setItem(OFFSET_KEY, JSON.stringify(offset));
  } catch {
    // Printing still works when the browser does not allow storage.
  }
}

export function buildChequePdf(details: ChequeDetails, offset: ChequeOffset = { x: 0, y: 0 }): jsPDF {
  const payee = details.payee.trim();
  if (!payee) throw new Error('Enter the name to pay.');
  // The built-in PDF fonts only draw Latin letters; anything else would print as garbage.
  if (/[^\x20-\x7E -ÿ]/.test(payee)) {
    throw new Error('Write the name in English letters. Other scripts cannot be printed on the cheque.');
  }
  if (!(details.amount > 0)) throw new Error('Enter an amount greater than zero.');
  const digits = chequeDateDigits(details.date);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [CHEQUE_SIZE.width, CHEQUE_SIZE.height] });
  const x = (value: number) => value + offset.x;
  const y = (value: number) => value + offset.y;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  [...digits].forEach((digit, index) => doc.text(digit, x(128 + index * 5.5), y(14)));

  if (details.accountPayeeOnly) {
    doc.setFontSize(8);
    doc.setLineWidth(0.4);
    doc.line(x(6), y(21), x(28), y(5.6));
    doc.line(x(10), y(27), x(34), y(10.2));
    doc.text('A/C PAYEE ONLY', x(10), y(23.5), { angle: 35 });
  }

  doc.setFontSize(12);
  doc.text(payee, x(24), y(31), { maxWidth: 140 });

  const words = chequeWords(details.amount, details.currency);
  let size = 11;
  let lines: string[] = [];
  for (; size >= 8; size -= 1) {
    doc.setFontSize(size);
    lines = doc.splitTextToSize(words, 100) as string[];
    if (lines.length <= 2) break;
  }
  if (lines.length > 2) throw new Error('The amount in words is too long to print on a cheque.');
  lines.forEach((line, index) => doc.text(line, x(24), y(41 + index * 9)));

  doc.setFontSize(12);
  doc.text(chequeFigures(details.amount), x(134), y(48));
  return doc;
}
