import { AccountWithBalance } from '../types/accounting';

export interface PickedPhoneContact {
  tempId: string;
  name: string;
  phones: string[];
  selectedPhone: string;
  email: string;
  address: string;
  city: string;
  country: string;
  businessName: string;
}

export type ContactPickerMode =
  | 'capacitor_native'
  | 'web_contact_picker'
  | 'unsupported';

export interface ContactPickerCapability {
  mode: ContactPickerMode;
  platform: 'android' | 'ios' | 'web';
  supportsMultiple: boolean;
  label: string;
  description: string;
}

export type ContactPickResult =
  | { status: 'picked'; contacts: PickedPhoneContact[] }
  | { status: 'cancelled' }
  | { status: 'empty' }
  | { status: 'permission_denied'; message: string }
  | { status: 'unsupported'; message: string }
  | { status: 'error'; message: string };

export interface DuplicateCustomerMatch {
  customer: AccountWithBalance;
  reasons: Array<'phone' | 'whatsapp' | 'email'>;
}

/**
 * Required native manifest / Info.plist permission entries when packaging BOOK GENIUS with Capacitor.
 */
export const CAPACITOR_PLATFORM_PERMISSIONS = {
  android: {
    manifestPermission: 'android.permission.READ_CONTACTS',
    plugin: '@capacitor-community/contacts',
  },
  ios: {
    infoPlistKey: 'NSContactsUsageDescription',
    usageDescription:
      'BOOK GENIUS accesses only the contact you select to pre-fill customer details on your invoice.',
    plugin: '@capacitor-community/contacts',
  },
} as const;

interface WebContactAddress {
  addressLine?: string[];
  city?: string;
  country?: string;
}

interface WebContactEntry {
  name?: string[];
  tel?: string[];
  email?: string[];
  address?: WebContactAddress[];
}

interface NavigatorWithContacts extends Navigator {
  contacts?: {
    getProperties?: () => Promise<string[]>;
    select?: (
      properties: string[],
      options?: { multiple?: boolean }
    ) => Promise<WebContactEntry[]>;
  };
}

interface CapacitorContactsPlugin {
  checkPermissions?: () => Promise<{ contacts?: string }>;
  requestPermissions?: () => Promise<{ contacts?: string }>;
  pickContact?: (options?: { projection?: Record<string, boolean> }) => Promise<{
    contact?: Record<string, unknown>;
  }>;
  getContacts?: (options?: { projection?: Record<string, boolean> }) => Promise<{
    contacts?: Array<Record<string, unknown>>;
  }>;
}

interface WindowWithCapacitor extends Window {
  ContactsManager?: unknown;
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      Contacts?: CapacitorContactsPlugin;
    };
  };
}

/**
 * Normalizes a phone string to E.164-like digits (preserving leading '+' if present).
 */
export function normalizePhone(raw: string | undefined | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const hasPlus = s.startsWith('+');
  let digits = s.replace(/\D/g, '');
  if (!digits) return '';
  if (!hasPlus && digits.startsWith('00') && digits.length > 4) {
    digits = digits.slice(2);
    return `+${digits}`;
  }
  return hasPlus ? `+${digits}` : digits;
}

/**
 * Builds a canonical local-tail comparison key so formats like
 * "0300-1234567", "+92 300 1234567", and "00923001234567" match cleanly.
 */
export function phoneMatchKey(raw: string | undefined | null): string {
  const norm = normalizePhone(raw).replace(/^\+/, '');
  if (!norm) return '';
  if (norm.length >= 10) {
    return norm.slice(-10);
  }
  return norm.replace(/^0+/, '') || norm;
}

export function validatePhoneNumber(
  raw: string | undefined | null,
  options?: { required?: boolean }
): { valid: boolean; reason?: string; normalized: string } {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    if (options?.required) {
      return { valid: false, reason: 'Mobile number is required.', normalized: '' };
    }
    return { valid: true, normalized: '' };
  }
  if (/[a-zA-Z]/.test(trimmed)) {
    return {
      valid: false,
      reason: 'Phone number cannot contain letters.',
      normalized: '',
    };
  }
  const normalized = normalizePhone(trimmed);
  const digitsOnly = normalized.replace(/^\+/, '');
  if (digitsOnly.length < 7 || digitsOnly.length > 15) {
    return {
      valid: false,
      reason: 'Enter a valid phone number (7 to 15 digits).',
      normalized,
    };
  }
  return { valid: true, normalized };
}

export function findDuplicateCustomers(
  input: { phone?: string; whatsappNumber?: string; email?: string },
  existingCustomers: AccountWithBalance[]
): DuplicateCustomerMatch[] {
  const targetPhones = [phoneMatchKey(input.phone), phoneMatchKey(input.whatsappNumber)].filter(
    (k) => k.length >= 7
  );
  const targetEmail = (input.email ?? '').trim().toLowerCase();

  const matches: DuplicateCustomerMatch[] = [];

  for (const cust of existingCustomers) {
    const reasons: Array<'phone' | 'whatsapp' | 'email'> = [];
    const custPhoneKey = phoneMatchKey(cust.phone);
    const custWaKey = phoneMatchKey(cust.whatsappNumber);

    if (targetPhones.length > 0) {
      if (custPhoneKey && targetPhones.includes(custPhoneKey)) {
        reasons.push('phone');
      }
      if (custWaKey && targetPhones.includes(custWaKey)) {
        reasons.push('whatsapp');
      }
    }

    if (targetEmail && (cust.email ?? '').trim().toLowerCase() === targetEmail) {
      reasons.push('email');
    }

    if (reasons.length > 0) {
      matches.push({ customer: cust, reasons });
    }
  }

  return matches;
}

export function detectContactPickerCapability(): ContactPickerCapability {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      mode: 'unsupported',
      platform: 'web',
      supportsMultiple: false,
      label: 'Web Browser',
      description: 'Contact Picker is unavailable outside a browser or mobile app.',
    };
  }

  const win = window as WindowWithCapacitor;
  const nav = navigator as NavigatorWithContacts;

  const isNative = Boolean(win.Capacitor?.isNativePlatform?.());
  const rawPlatform = win.Capacitor?.getPlatform?.();
  const capContacts = win.Capacitor?.Plugins?.Contacts;

  if (isNative && capContacts) {
    const platform = rawPlatform === 'ios' ? 'ios' : 'android';
    return {
      mode: 'capacitor_native',
      platform,
      supportsMultiple: typeof capContacts.getContacts === 'function' && !capContacts.pickContact,
      label: platform === 'ios' ? 'iPhone Contacts' : 'Android Contacts',
      description:
        'Uses native device permissions to let you pick specific contacts without uploading your address book.',
    };
  }

  const hasWebContacts =
    Boolean(nav.contacts && typeof nav.contacts.select === 'function') &&
    'ContactsManager' in win;

  if (hasWebContacts) {
    const ua = navigator.userAgent.toLowerCase();
    const platform = /iphone|ipad|ipod/.test(ua)
      ? 'ios'
      : /android/.test(ua)
        ? 'android'
        : 'web';
    return {
      mode: 'web_contact_picker',
      platform,
      supportsMultiple: true,
      label: 'Browser Contact Picker',
      description:
        'Opens your phone’s native contact sheet so only contacts you select are shared with BOOK GENIUS.',
    };
  }

  const ua = navigator.userAgent.toLowerCase();
  const platform = /iphone|ipad|ipod/.test(ua)
    ? 'ios'
    : /android/.test(ua)
      ? 'android'
      : 'web';

  return {
    mode: 'unsupported',
    platform,
    supportsMultiple: false,
    label: platform === 'ios' ? 'iOS Browser' : platform === 'android' ? 'Mobile Browser' : 'Desktop Browser',
    description:
      'Direct phone Contact Picker API is only available in supported mobile browsers (Chrome/Edge on Android, or Safari with Contact Picker enabled) and native Android/iOS builds.',
  };
}

function mapCapacitorContact(raw: Record<string, unknown>, idx: number): PickedPhoneContact | null {
  const nameObj = (raw.name as Record<string, unknown> | undefined) || {};
  const displayName =
    (typeof nameObj.display === 'string' && nameObj.display) ||
    [nameObj.given, nameObj.middle, nameObj.family].filter(Boolean).join(' ') ||
    (typeof raw.displayName === 'string' ? raw.displayName : '') ||
    '';

  const rawPhones = Array.isArray(raw.phones) ? raw.phones : [];
  const phones = rawPhones
    .map((p) => {
      if (typeof p === 'string') return p.trim();
      if (p && typeof p === 'object' && typeof (p as { number?: unknown }).number === 'string') {
        return String((p as { number: string }).number).trim();
      }
      return '';
    })
    .filter(Boolean);

  const uniquePhones = Array.from(new Set(phones));

  const rawEmails = Array.isArray(raw.emails) ? raw.emails : [];
  const firstEmailObj = rawEmails[0];
  const email =
    typeof firstEmailObj === 'string'
      ? firstEmailObj.trim()
      : firstEmailObj && typeof firstEmailObj === 'object' && typeof (firstEmailObj as { address?: unknown }).address === 'string'
        ? String((firstEmailObj as { address: string }).address).trim()
        : '';

  const orgObj = (raw.organization as Record<string, unknown> | undefined) || {};
  const businessName = typeof orgObj.company === 'string' ? orgObj.company.trim() : '';

  const rawAddresses = Array.isArray(raw.postalAddresses) ? raw.postalAddresses : [];
  const firstAddr = (rawAddresses[0] as Record<string, unknown> | undefined) || {};
  const street = typeof firstAddr.street === 'string' ? firstAddr.street.trim() : '';
  const city = typeof firstAddr.city === 'string' ? firstAddr.city.trim() : '';
  const country = typeof firstAddr.country === 'string' ? firstAddr.country.trim() : '';

  if (!displayName.trim() && uniquePhones.length === 0 && !email) {
    return null;
  }

  return {
    tempId: `cap_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    name: displayName.trim() || uniquePhones[0] || email || 'Unnamed Contact',
    phones: uniquePhones,
    selectedPhone: uniquePhones[0] || '',
    email,
    address: street,
    city,
    country,
    businessName,
  };
}

function mapWebContact(entry: WebContactEntry, idx: number): PickedPhoneContact | null {
  const name = (entry.name?.[0] || '').trim();
  const phones = Array.from(
    new Set((entry.tel || []).map((t) => (t || '').trim()).filter(Boolean))
  );
  const email = (entry.email?.[0] || '').trim();
  const addr = entry.address?.[0];
  const address = (addr?.addressLine || []).filter(Boolean).join(', ').trim();
  const city = (addr?.city || '').trim();
  const country = (addr?.country || '').trim();

  if (!name && phones.length === 0 && !email) return null;

  return {
    tempId: `web_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    name: name || phones[0] || email || 'Unnamed Contact',
    phones,
    selectedPhone: phones[0] || '',
    email,
    address,
    city,
    country,
    businessName: '',
  };
}

/**
 * Triggers native/browser contact selection ONLY in response to an explicit user click.
 * Never requests or uploads the entire address book automatically.
 */
export async function requestAndPickContacts(options?: {
  allowMultiple?: boolean;
  env?: { windowObj?: WindowWithCapacitor; navigatorObj?: NavigatorWithContacts };
}): Promise<ContactPickResult> {
  const win = (options?.env?.windowObj ??
    (typeof window !== 'undefined' ? (window as WindowWithCapacitor) : undefined));
  const nav = (options?.env?.navigatorObj ??
    (typeof navigator !== 'undefined' ? (navigator as NavigatorWithContacts) : undefined));

  if (!win || !nav) {
    return {
      status: 'unsupported',
      message: 'Contact picker is unavailable in this environment.',
    };
  }

  const capContacts = win.Capacitor?.Plugins?.Contacts;
  const isNative = Boolean(win.Capacitor?.isNativePlatform?.());

  if (isNative && capContacts) {
    try {
      // Request explicit permission only on user click
      let permState = 'prompt';
      if (typeof capContacts.checkPermissions === 'function') {
        const chk = await capContacts.checkPermissions();
        permState = chk?.contacts || 'prompt';
      }
      if (permState !== 'granted' && typeof capContacts.requestPermissions === 'function') {
        const req = await capContacts.requestPermissions();
        permState = req?.contacts || 'denied';
      }
      if (permState === 'denied') {
        return {
          status: 'permission_denied',
          message:
            'Contacts permission was denied. Enable Contacts permission in your phone settings or add the customer manually.',
        };
      }

      // Prefer single native pickContact when available so the OS handles access privately
      if (typeof capContacts.pickContact === 'function') {
        const res = await capContacts.pickContact({
          projection: {
            name: true,
            phones: true,
            emails: true,
            postalAddresses: true,
            organization: true,
          },
        });
        if (!res?.contact) {
          return { status: 'cancelled' };
        }
        const mapped = mapCapacitorContact(res.contact, 0);
        if (!mapped) return { status: 'empty' };
        return { status: 'picked', contacts: [mapped] };
      }

      if (typeof capContacts.getContacts === 'function') {
        const res = await capContacts.getContacts({
          projection: {
            name: true,
            phones: true,
            emails: true,
            postalAddresses: true,
            organization: true,
          },
        });
        const list = (res?.contacts || [])
          .map((c, idx) => mapCapacitorContact(c, idx))
          .filter((c): c is PickedPhoneContact => c !== null);
        if (list.length === 0) {
          return { status: 'empty' };
        }
        return { status: 'picked', contacts: list };
      }

      return {
        status: 'unsupported',
        message: 'Native Contacts plugin is not configured for picking.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel|abort/i.test(msg)) return { status: 'cancelled' };
      if (/denied|permission/i.test(msg)) {
        return {
          status: 'permission_denied',
          message:
            'Contacts permission was denied. Enable Contacts access in app settings or create the customer manually.',
        };
      }
      return { status: 'error', message: msg || 'Failed to open phone contacts.' };
    }
  }

  // Web Contact Picker API
  if (nav.contacts && typeof nav.contacts.select === 'function') {
    try {
      const supportedProps =
        typeof nav.contacts.getProperties === 'function'
          ? await nav.contacts.getProperties()
          : ['name', 'tel', 'email', 'address'];
      const wanted = ['name', 'tel', 'email', 'address'].filter((p) =>
        supportedProps.includes(p)
      );
      const propsToAsk = wanted.length > 0 ? wanted : ['name', 'tel'];
      const selected = await nav.contacts.select(propsToAsk, {
        multiple: options?.allowMultiple ?? true,
      });
      if (!selected || selected.length === 0) {
        return { status: 'empty' };
      }
      const mapped = selected
        .map((entry, idx) => mapWebContact(entry, idx))
        .filter((c): c is PickedPhoneContact => c !== null);
      if (mapped.length === 0) {
        return { status: 'empty' };
      }
      return { status: 'picked', contacts: mapped };
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const msg = err instanceof Error ? err.message : String(err);
      if (name === 'AbortError' || /cancel|abort/i.test(msg)) {
        return { status: 'cancelled' };
      }
      if (name === 'NotAllowedError' || name === 'SecurityError' || /permission|denied/i.test(msg)) {
        return {
          status: 'permission_denied',
          message:
            'Browser blocked or denied Contacts access. Use Paste Contact / vCard or Add Manually below.',
        };
      }
      return { status: 'error', message: msg || 'Could not open browser contact picker.' };
    }
  }

  return {
    status: 'unsupported',
    message:
      'Your current browser does not support the Phone Contact Picker API. Use Copy & Paste Contact Details, Import a .vcf Contact Card, or Add Manually.',
  };
}

/**
 * Parses a standard .vcf (vCard 2.1 / 3.0 / 4.0) text exported from iOS, Android, or Google Contacts.
 */
export function parseVCardText(vcfContent: string): PickedPhoneContact[] {
  const cards = vcfContent.split(/END:VCARD/i);
  const results: PickedPhoneContact[] = [];

  cards.forEach((rawCard, idx) => {
    if (!/BEGIN:VCARD/i.test(rawCard)) return;
    // Unfold wrapped lines per RFC 6350
    const unfolded = rawCard.replace(/\r?\n[ \t]/g, '');
    const lines = unfolded.split(/\r?\n/);

    let fullName = '';
    let structuredName = '';
    let businessName = '';
    const phones: string[] = [];
    let email = '';
    let address = '';
    let city = '';
    let country = '';

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx < 0) continue;
      const key = line.slice(0, colonIdx).toUpperCase();
      const value = line.slice(colonIdx + 1).trim();
      if (!value) continue;

      if (key === 'FN' || key.startsWith('FN;')) {
        fullName = value;
      } else if (key === 'N' || key.startsWith('N;')) {
        const parts = value.split(';').map((p) => p.trim()).filter(Boolean);
        if (parts.length > 0) {
          structuredName = parts.slice(0, 2).reverse().join(' ').trim();
        }
      } else if (key === 'TEL' || key.startsWith('TEL;')) {
        const cleaned = value.replace(/^tel:/i, '').trim();
        if (cleaned) phones.push(cleaned);
      } else if ((key === 'EMAIL' || key.startsWith('EMAIL;')) && !email) {
        email = value;
      } else if (key === 'ORG' || key.startsWith('ORG;')) {
        businessName = value.replace(/;+$/, '').replace(/;/g, ' ').trim();
      } else if ((key === 'ADR' || key.startsWith('ADR;')) && !address) {
        const adrParts = value.split(';').map((p) => p.trim());
        // RFC ADR: PO;Ext;Street;City;Region;Postal;Country
        address = [adrParts[2], adrParts[4]].filter(Boolean).join(', ');
        city = adrParts[3] || '';
        country = adrParts[6] || '';
      }
    }

    const name = (fullName || structuredName || businessName || phones[0] || '').trim();
    const uniquePhones = Array.from(new Set(phones));
    if (!name && uniquePhones.length === 0 && !email) return;

    results.push({
      tempId: `vcf_${Date.now()}_${idx}`,
      name: name || 'Imported Contact',
      phones: uniquePhones,
      selectedPhone: uniquePhones[0] || '',
      email,
      address,
      city,
      country,
      businessName,
    });
  });

  return results;
}

/**
 * Smart parser for pasted contact text (supports multi-line or comma/pipe separated contact snippets
 * as well as raw vCard blocks).
 */
export function parsePastedContactText(rawText: string): PickedPhoneContact[] {
  const text = rawText.trim();
  if (!text) return [];
  if (/BEGIN:VCARD/i.test(text)) {
    return parseVCardText(text);
  }

  // Split by blank lines if user pasted multiple contact blocks
  const blocks = text.split(/\n\s*\n/).filter((b) => b.trim().length > 0);
  const parsed: PickedPhoneContact[] = [];

  blocks.forEach((block, idx) => {
    const tokens = block
      .split(/\n|\||;/)
      .map((t) => t.trim())
      .filter(Boolean);

    let name = '';
    let email = '';
    const phones: string[] = [];
    const addressParts: string[] = [];

    for (const token of tokens) {
      const emailMatch = token.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (emailMatch && !email) {
        email = emailMatch[0];
        const remainder = token.replace(emailMatch[0], '').replace(/^[:\-\s]+|[:\-\s]+$/g, '').trim();
        if (remainder && !name && !/^(email|e-mail|mail)$/i.test(remainder)) {
          name = remainder;
        }
        continue;
      }

      const phoneMatch = token.match(/(?:\+|00)?[\d][\d\s\-().]{5,18}\d/);
      if (phoneMatch) {
        const cleaned = phoneMatch[0].trim();
        phones.push(cleaned);
        const remainder = token
          .replace(phoneMatch[0], '')
          .replace(/^(phone|mobile|mob|tel|whatsapp|wa|call)[:\s-]*/i, '')
          .trim();
        if (remainder && !name) {
          name = remainder;
        }
        continue;
      }

      const cleanedLabel = token.replace(/^(name|customer|contact)[:\s-]*/i, '').trim();
      if (!name && cleanedLabel) {
        name = cleanedLabel;
      } else if (cleanedLabel) {
        addressParts.push(cleanedLabel.replace(/^(address|addr|city)[:\s-]*/i, '').trim());
      }
    }

    const uniquePhones = Array.from(new Set(phones));
    if (!name && uniquePhones.length === 0 && !email) return;

    parsed.push({
      tempId: `paste_${Date.now()}_${idx}`,
      name: name || uniquePhones[0] || email || 'Pasted Contact',
      phones: uniquePhones,
      selectedPhone: uniquePhones[0] || '',
      email,
      address: addressParts.join(', '),
      city: '',
      country: '',
      businessName: '',
    });
  });

  return parsed;
}
