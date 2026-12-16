/** Messages a business sends to its customers and suppliers, with %%tags%% the owner can place. */
import type { Account, BusinessProfile, CommercialDocument, Voucher, VoucherLineItem } from '../types/accounting';
import { formatCurrency } from './accountingEngine';

export const TEMPLATE_KEYS = [
  'invoice',
  'purchase',
  'estimate',
  'purchaseOrder',
  'receipt',
  'payment',
  'outstanding',
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];
export type MessageMode = 'whatsapp' | 'sms' | 'share';

export const TEMPLATE_LABELS: Record<TemplateKey, [string, string]> = {
  invoice: ['Invoice Template', 'انوائس کا پیغام'],
  purchase: ['Purchase Template', 'خریداری کا پیغام'],
  estimate: ['Estimate Template', 'تخمینے کا پیغام'],
  purchaseOrder: ['Purchase Order Template', 'پرچیز آرڈر کا پیغام'],
  receipt: ['Receipt Template', 'رسید کا پیغام'],
  payment: ['Payment Template', 'ادائیگی کا پیغام'],
  outstanding: ['Outstanding Amount Template', 'بقایا رقم کا پیغام'],
};

export const MESSAGE_TAGS: [string, string][] = [
  ['due', 'Due date'],
  ['narration', 'Narration'],
  ['outstanding', 'Total outstanding'],
  ['company', 'Company name'],
  ['name', 'Customer / Supplier name'],
  ['number', 'Voucher number'],
  ['date', 'Voucher date'],
  ['amount', 'Voucher amount'],
  ['item', 'Item details'],
  ['paid', 'Amount paid'],
  ['balance', 'Balance due on this voucher'],
  ['phone', 'Your business phone'],
];

export const MAX_TEMPLATE_LENGTH = 1000;

const HEAD = '*%%company%%*\n';
export const DEFAULT_TEMPLATES: Record<TemplateKey, string> = {
  invoice: `${HEAD}Invoice #%%number%%\nDate: %%date%%\nDue: %%due%%\nCustomer: %%name%%\n\n%%item%%\n\nTotal: %%amount%%\nPaid: %%paid%%\nBalance: %%balance%%\nTotal outstanding: %%outstanding%%\n%%narration%%`,
  purchase: `${HEAD}Purchase #%%number%%\nDate: %%date%%\nSupplier: %%name%%\n\n%%item%%\n\nTotal: %%amount%%\nPaid: %%paid%%\nBalance: %%balance%%\n%%narration%%`,
  estimate: `${HEAD}Estimate #%%number%%\nDate: %%date%%\nFor: %%name%%\n\n%%item%%\n\nTotal: %%amount%%\n%%narration%%`,
  purchaseOrder: `${HEAD}Purchase Order #%%number%%\nDate: %%date%%\nTo: %%name%%\n\n%%item%%\n\nTotal: %%amount%%\n%%narration%%`,
  receipt: `Dear %%name%%,\nWe received %%amount%% on %%date%% (Receipt #%%number%%).\nTotal outstanding: %%outstanding%%\nThank you.\n%%company%%`,
  payment: `Dear %%name%%,\nWe paid you %%amount%% on %%date%% (Payment #%%number%%).\nTotal outstanding: %%outstanding%%\n%%company%%`,
  outstanding: `Dear %%name%%,\nThis is a polite account statement reminder from %%company%%.\nCurrent Outstanding Balance: %%outstanding%%\n%%item%%\nFor queries call: %%phone%%\nThank you for your business.`,
};

export interface MessageSettings {
  sendAfterSave: boolean;
  mode: MessageMode;
  templates: Partial<Record<TemplateKey, string>>;
}

export const DEFAULT_MESSAGE_SETTINGS: MessageSettings = { sendAfterSave: false, mode: 'whatsapp', templates: {} };

export const templateText = (settings: MessageSettings, key: TemplateKey): string =>
  settings.templates[key]?.trim() ? settings.templates[key]! : DEFAULT_TEMPLATES[key];

/**
 * Replaces %%tags%%. A line whose tags are all empty is left out ("Due: " with no due date);
 * unknown tags stay as typed so the owner can see the mistake.
 */
export function fillTemplate(template: string, values: Record<string, string>): string {
  const out: string[] = [];
  for (const line of template.split('\n')) {
    let tags = 0;
    let empty = 0;
    const filled = line.replace(/%%\s*([a-z]+)\s*%%/gi, (whole, name: string) => {
      const value = values[name.toLowerCase()];
      if (value === undefined) return whole;
      tags++;
      if (!value) empty++;
      return value;
    });
    if (tags > 0 && tags === empty) continue;
    out.push(filled);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const itemLines = (items: VoucherLineItem[] | undefined, currency: string): string =>
  (items || [])
    .map(
      (it) =>
        `• ${it.name} (${it.quantity} ${it.unit || ''} × ${formatCurrency(it.rate, currency)}) = ${formatCurrency(it.lineTotal, currency)}`
    )
    .join('\n');

export type PartyBalance = Pick<Account, 'category'> & { netBalance: number; balanceSide: 'Dr' | 'Cr' };

const balanceText = (party: PartyBalance | undefined, currency: string): string =>
  party ? `${formatCurrency(party.netBalance, currency)} ${party.balanceSide}` : '';

/** Which message a voucher uses; returns and journals have none. */
export function voucherTemplateKey(voucherType: Voucher['voucherType']): TemplateKey | null {
  if (voucherType === 'sales') return 'invoice';
  if (voucherType === 'purchase' || voucherType === 'receipt' || voucherType === 'payment') {
    return voucherType === 'purchase' ? 'purchase' : voucherType;
  }
  return null;
}

export function documentTemplateKey(docType: CommercialDocument['docType']): TemplateKey | null {
  if (docType === 'estimate' || docType === 'quotation' || docType === 'proforma') return 'estimate';
  return docType === 'purchase_order' ? 'purchaseOrder' : null;
}

export function voucherValues(
  v: Voucher,
  business: BusinessProfile | null,
  party: PartyBalance | undefined,
  formatDate: (date: string) => string
): Record<string, string> {
  const currency = v.currencyCode || business?.currency || 'PKR';
  return {
    company: business?.businessName || 'BOOK GENIUS',
    phone: business?.phone || '',
    name: v.partyName || 'Customer',
    number: v.voucherNumber,
    date: formatDate(v.date),
    due: v.dueDate ? formatDate(v.dueDate) : '',
    amount: formatCurrency(v.grandTotal, currency),
    paid: formatCurrency(v.paidAmount, currency),
    balance: formatCurrency(v.remainingAmount, currency),
    narration: v.narration || '',
    outstanding: balanceText(party, business?.currency || 'PKR'),
    item: itemLines(v.items, currency),
  };
}

export function documentValues(
  d: CommercialDocument,
  business: BusinessProfile | null,
  party: PartyBalance | undefined,
  formatDate: (date: string) => string
): Record<string, string> {
  const currency = business?.currency || 'PKR';
  return {
    company: business?.businessName || 'BOOK GENIUS',
    phone: business?.phone || '',
    name: d.partyName || 'Customer',
    number: d.docNumber,
    date: formatDate(d.date),
    due: d.validUntil ? formatDate(d.validUntil) : '',
    amount: formatCurrency(d.grandTotal, currency),
    paid: '',
    balance: '',
    narration: d.narration || '',
    outstanding: balanceText(party, currency),
    item: itemLines(d.items, currency),
  };
}

/** A local 03xx number becomes 923xx, as wa.me wants: country code, no 00 or leading zero. */
export function messagePhone(raw: string | undefined): string {
  // +92 (0)300... and 0092300... are common ways to type the same number.
  const digits = (raw || '').replace(/[^0-9]/g, '').replace(/^00/, '').replace(/^920(?=3\d{9}$)/, '92');
  return digits.startsWith('0') && digits.length === 11 ? `92${digits.slice(1)}` : digits;
}

/** Without a number both apps open and let the sender pick the contact. */
export function messageUrl(mode: 'whatsapp' | 'sms', phone: string | undefined, text: string): string {
  const number = messagePhone(phone);
  const body = encodeURIComponent(text);
  if (mode === 'sms') return `sms:${number ? `+${number}` : ''}?&body=${body}`;
  return `https://wa.me/${number}?text=${body}`;
}
