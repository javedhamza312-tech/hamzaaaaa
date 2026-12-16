/**
 * Where "Send feedback" goes. Set VITE_SUPPORT_WHATSAPP (country code and number, digits only, e.g. 923001234567)
 * and/or VITE_SUPPORT_EMAIL on the host. Without them the support email below is used.
 */
export const DEFAULT_SUPPORT_EMAIL = 'support.hisbproglobal@gmail.com';

export interface SupportContact {
  whatsapp: string;
  email: string;
}

export function readSupportContact(env: Record<string, unknown> = import.meta.env as Record<string, unknown>): SupportContact {
  const s = (k: string) => (typeof env[k] === 'string' ? (env[k] as string).trim() : '');
  const whatsapp = s('VITE_SUPPORT_WHATSAPP').replace(/\D/g, '');
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s('VITE_SUPPORT_EMAIL')) ? s('VITE_SUPPORT_EMAIL') : DEFAULT_SUPPORT_EMAIL;
  return { whatsapp: whatsapp.length >= 8 ? whatsapp : '', email };
}

/** What helps to find a fault: the app language, screen and browser. No accounting data, names or amounts. */
export function feedbackNote(language: string): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent.slice(0, 120);
  const screen = typeof window === 'undefined' ? '' : `${window.innerWidth}x${window.innerHeight}`;
  return `\n\n---\nBOOK GENIUS feedback\nLanguage: ${language}\nScreen: ${screen}\nDevice: ${ua}`;
}

export const whatsappFeedbackUrl = (c: SupportContact, language: string): string =>
  c.whatsapp ? `https://wa.me/${c.whatsapp}?text=${encodeURIComponent('Hello, my feedback about BOOK GENIUS:' + feedbackNote(language))}` : '';

export const emailFeedbackUrl = (c: SupportContact, language: string): string =>
  c.email ? `mailto:${c.email}?subject=${encodeURIComponent('BOOK GENIUS feedback')}&body=${encodeURIComponent('My feedback:' + feedbackNote(language))}` : '';

/** Opens Gmail's own compose window (for computers that have no mail program set up). */
export const gmailFeedbackUrl = (c: SupportContact, language: string): string =>
  c.email
    ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(c.email)}&su=${encodeURIComponent('BOOK GENIUS feedback')}&body=${encodeURIComponent('My feedback:' + feedbackNote(language))}`
    : '';
