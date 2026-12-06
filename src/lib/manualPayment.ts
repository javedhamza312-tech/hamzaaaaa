export interface ManualPaymentConfig {
  jazzcash?: string;
  easypaisa?: string;
  bank?: string;
  /** WhatsApp number with country code, digits only, e.g. 923001234567 */
  whatsapp?: string;
}

/** The ways to pay by hand, taken from the site settings (VITE_PAY_*). Nothing is made up. */
export function manualPaymentMethods(config: ManualPaymentConfig): Array<{ label: string; detail: string }> {
  const rows: Array<[string, string | undefined]> = [
    ['JazzCash', config.jazzcash],
    ['Easypaisa', config.easypaisa],
    ['Bank transfer', config.bank],
  ];
  return rows.filter(([, v]) => (v || '').trim()).map(([label, v]) => ({ label, detail: (v as string).trim() }));
}

/**
 * wa.me needs the country code and no leading zero. People type a Pakistani mobile number the way they
 * dial it (0325 1643667), so 03xx... becomes 923xx... ; numbers that already start with 92 or 00 are kept.
 */
export function whatsappDigits(number: string | undefined): string {
  let digits = (number || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = '92' + digits.slice(1);
  return digits;
}

export function whatsappLink(number: string | undefined, text: string): string {
  const digits = whatsappDigits(number);
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : '';
}

export function readManualPaymentConfig(env: Record<string, unknown> = import.meta.env as Record<string, unknown>): ManualPaymentConfig {
  const s = (k: string) => (typeof env[k] === 'string' ? (env[k] as string) : undefined);
  // Payment details are shown only when the owner switches them on with VITE_PAY_SHOW=true, so removing
  // the switch hides them at once even if the details are still saved in the site settings.
  if (s('VITE_PAY_SHOW') !== 'true') return {};
  return { jazzcash: s('VITE_PAY_JAZZCASH'), easypaisa: s('VITE_PAY_EASYPAISA'), bank: s('VITE_PAY_BANK'), whatsapp: s('VITE_PAY_WHATSAPP') };
}

export const hasManualPayment = (config: ManualPaymentConfig): boolean =>
  manualPaymentMethods(config).length > 0 || Boolean((config.whatsapp || '').replace(/\D/g, ''));
