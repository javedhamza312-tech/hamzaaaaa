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

export function whatsappLink(number: string | undefined, text: string): string {
  const digits = (number || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : '';
}

export function readManualPaymentConfig(env: Record<string, unknown> = import.meta.env as Record<string, unknown>): ManualPaymentConfig {
  const s = (k: string) => (typeof env[k] === 'string' ? (env[k] as string) : undefined);
  return { jazzcash: s('VITE_PAY_JAZZCASH'), easypaisa: s('VITE_PAY_EASYPAISA'), bank: s('VITE_PAY_BANK'), whatsapp: s('VITE_PAY_WHATSAPP') };
}

export const hasManualPayment = (config: ManualPaymentConfig): boolean =>
  manualPaymentMethods(config).length > 0 || Boolean((config.whatsapp || '').replace(/\D/g, ''));
