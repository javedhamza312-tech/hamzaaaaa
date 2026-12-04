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

/** The built-in PDF fonts only draw Latin letters. */
export const needsPictureText = (text: string) => /[^\x20-\x7E\u00A0-\u00FF]/.test(text);

const PAYEE_FONT_PX = 60;
const PX_PER_MM = 12;
export const PAYEE_FONT = `bold ${PAYEE_FONT_PX}px "Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Noto Sans Arabic", "Segoe UI", Tahoma, sans-serif`;

export interface TextPicture {
  dataUrl: string;
  width: number;
  height: number;
}

/** Urdu and other scripts are drawn by the browser, which joins the letters correctly, then placed as a picture. */
function drawWithBrowser(text: string): TextPicture {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) throw new Error('This name cannot be printed here. Write it in English letters.');
  ctx.font = PAYEE_FONT;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 24;
  canvas.height = PAYEE_FONT_PX * 2;
  // Resizing a canvas clears its settings.
  ctx.font = PAYEE_FONT;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width - 12, canvas.height / 2);
  return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width / PX_PER_MM, height: canvas.height / PX_PER_MM };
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

export function buildChequePdf(
  details: ChequeDetails,
  offset: ChequeOffset = { x: 0, y: 0 },
  drawText: (text: string) => TextPicture = drawWithBrowser
): jsPDF {
  const payee = details.payee.trim();
  if (!payee) throw new Error('Enter the name to pay.');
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
  if (needsPictureText(payee)) {
    const picture = drawText(payee);
    const scale = Math.min(1, 140 / picture.width);
    const height = picture.height * scale;
    // Centred on the same line as an English name.
    doc.addImage(picture.dataUrl, 'PNG', x(24), y(29.5) - height / 2, picture.width * scale, height);
  } else {
    doc.text(payee, x(24), y(31), { maxWidth: 140 });
  }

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
