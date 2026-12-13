/**
 * Decides what Restore brings back for instalment plans, staff, salary, piece work and settings.
 * No database here: the caller reads what the business already has and writes what this returns.
 * Only missing records are ever returned, so nothing is overwritten and running it again is harmless.
 */

/** In the order they are restored. */
export const EXTRA_COLLECTIONS = ['installmentPlans', 'employees', 'salarySlips', 'salaryPayments', 'pieceRecords'] as const;
export type ExtraCollection = (typeof EXTRA_COLLECTIONS)[number];

export type SkipReason = 'noVoucher' | 'noAccount' | 'duplicatePayment' | 'invalid' | 'noPermission' | 'failed';
export interface NotRestored {
  name: string;
  reason: SkipReason;
  count: number;
}

export interface ExtraPlan {
  write: { id: string; data: Record<string, unknown> }[];
  alreadyThere: number;
  notRestored: Partial<Record<SkipReason, number>>;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * `existing` is what the business already has in this collection; `voucherIds` and `accountIds` are the vouchers
 * and accounts it has after the rest of the restore. The returned data has no timestamps.
 */
export function planExtraRecords(
  name: ExtraCollection,
  records: unknown,
  existing: { id: string; data: Record<string, unknown> }[],
  voucherIds: ReadonlySet<string>,
  accountIds: ReadonlySet<string>
): ExtraPlan {
  const plan: ExtraPlan = { write: [], alreadyThere: 0, notRestored: {} };
  if (!Array.isArray(records)) return plan;
  const skip = (reason: SkipReason) => {
    plan.notRestored[reason] = (plan.notRestored[reason] || 0) + 1;
  };
  const ids = new Set(existing.map((d) => d.id));
  // A payment voucher already recorded here must not be counted a second time under another record.
  const usedVouchers = new Set(existing.map((d) => text(d.data.voucherId)).filter(Boolean));

  for (const entry of records) {
    const rec = entry && typeof entry === 'object' ? { ...(entry as Record<string, unknown>) } : null;
    const id = text(rec?.id);
    // The same shape the security rules accept; anything else (a slash, say) would name another path.
    if (!rec || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
      skip('invalid');
      continue;
    }
    if (ids.has(id)) {
      plan.alreadyThere++;
      continue;
    }

    if (name === 'installmentPlans' && !accountIds.has(text(rec.partyAccountId))) {
      skip('noAccount');
      continue;
    }
    if (name === 'salarySlips' && text(rec.paidVoucherId) && !voucherIds.has(text(rec.paidVoucherId))) {
      skip('noVoucher');
      continue;
    }
    if (name === 'salaryPayments' || (name === 'pieceRecords' && rec.kind === 'pay')) {
      const voucherId = text(rec.voucherId);
      if (!voucherIds.has(voucherId)) {
        skip('noVoucher');
        continue;
      }
      if (usedVouchers.has(voucherId)) {
        skip('duplicatePayment');
        continue;
      }
    }

    ids.add(id);
    delete rec.createdAt;
    delete rec.updatedAt;
    plan.write.push({ id, data: rec });
  }
  return plan;
}

/** The settings document to write when the business has none, without the backup's extra fields. */
export function settingsFromBackup(id: 'messaging' | 'budgets', saved: Record<string, unknown>): Record<string, unknown> {
  return id === 'messaging'
    ? { sendAfterSave: Boolean(saved.sendAfterSave), mode: saved.mode || 'whatsapp', templates: saved.templates || {} }
    : { limits: saved.limits || {} };
}

export const BRANDING_FIELDS = ['logo', 'stamp', 'signature', 'signatory'] as const;
export type BrandingField = (typeof BRANDING_FIELDS)[number];
/** The longest item the business's copy takes (see firestore.rules). */
export const BRANDING_CLOUD_MAX = 200000;

/**
 * Logo, stamp, signature and signatory name from the backup that neither the business's copy nor this device
 * has. An item the business removed is stored as '' and stays removed. `device` items are too large to share.
 */
export function brandingFromBackup(
  saved: Record<string, unknown> | undefined,
  deviceBranding: Record<string, unknown> | undefined,
  cloud: Record<string, unknown>,
  onThisDevice: (field: BrandingField) => boolean
): { cloud: Record<string, string | number>; device: Record<string, string | number>; alreadyThere: number } {
  const result = { cloud: {} as Record<string, string | number>, device: {} as Record<string, string | number>, alreadyThere: 0 };
  for (const field of BRANDING_FIELDS) {
    const shared = text(saved?.[field]);
    const value = shared || text(deviceBranding?.[field === 'signatory' ? 'signatoryName' : field]);
    if (!value) continue;
    if (cloud[field] !== undefined || onThisDevice(field)) {
      result.alreadyThere++;
      continue;
    }
    // An old time (or none), so a later change on any device still wins.
    const at = shared ? Number(saved?.[`${field}At`]) || 0 : 0;
    const target = value.length > BRANDING_CLOUD_MAX ? result.device : result.cloud;
    target[field] = value;
    target[`${field}At`] = at;
  }
  return result;
}

const NAMES: Record<string, [string, string]> = {
  installmentPlans: ['Instalment plans', 'قسطوں کے منصوبے'],
  employees: ['Staff', 'ملازمین'],
  salarySlips: ['Salary slips', 'تنخواہ کی سلپیں'],
  salaryPayments: ['Salary payments', 'تنخواہ کی ادائیگیاں'],
  pieceRecords: ['Piece work records', 'پیس ورک کا ریکارڈ'],
  messageSettings: ['Message settings', 'پیغام کی سیٹنگز'],
  budgets: ['Spending limits', 'خرچ کی حدیں'],
  branding: ['Logo, stamp and signature', 'لوگو، مہر اور دستخط'],
};

const REASONS: Record<SkipReason, [string, string]> = {
  noVoucher: ['their payment voucher was not restored', 'ان کا ادائیگی واؤچر بحال نہیں ہوا'],
  noAccount: ['their customer account was not restored', 'ان کا گاہک اکاؤنٹ بحال نہیں ہوا'],
  duplicatePayment: ['this payment is already recorded', 'یہ ادائیگی پہلے سے درج ہے'],
  invalid: ['the record in the file is damaged', 'فائل میں ریکارڈ خراب ہے'],
  noPermission: ['your role is not allowed to restore them', 'آپ کے رول کو انہیں بحال کرنے کی اجازت نہیں'],
  failed: ['they could not be saved; check the internet and restore the same file again', 'محفوظ نہیں ہو سکے؛ انٹرنیٹ دیکھیں اور یہی فائل دوبارہ بحال کریں'],
};

/** The name to show, or the collection's own name for the ones listed as before. */
export const restoreLabel = (name: string, urdu: boolean) => NAMES[name]?.[urdu ? 1 : 0] || name;

export const notRestoredLine = (item: NotRestored, urdu: boolean) =>
  `${restoreLabel(item.name, urdu)}: ${item.count} — ${REASONS[item.reason][urdu ? 1 : 0]}`;
