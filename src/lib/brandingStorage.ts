const LOGO_KEY_PREFIX = 'hisabpro_biz_logo_';
const SIG_KEY_PREFIX = 'hisabpro_biz_sig_';
const SIG_NAME_PREFIX = 'hisabpro_biz_signame_';
const STAMP_KEY_PREFIX = 'hisabpro_biz_stamp_';

/** The items that follow the business across devices (see brandingSync). */
const SYNCED = { logo: LOGO_KEY_PREFIX, stamp: STAMP_KEY_PREFIX, signature: SIG_KEY_PREFIX, signatory: SIG_NAME_PREFIX };
type SyncedField = keyof typeof SYNCED;
const CHANGED_AT_PREFIX = 'hisabpro_biz_at_';
/** Fired when this device changes an item (detail: business id). */
export const BRANDING_CHANGED = 'hp-branding-changed';
/** Fired when another device's change has been copied to this one. */
export const BRANDING_PULLED = 'hp-branding-pulled';
/** Larger pictures stay on the device only. */
const SYNC_MAX_LENGTH = 200000;

const atKey = (field: SyncedField, uid: string) => `${CHANGED_AT_PREFIX}${field}_${uid}`;
/** 0 for pictures saved before the sync existed. */
const changedAt = (field: SyncedField, uid: string) => Number(localStorage.getItem(atKey(field, uid))) || 0;

function writeItem(field: SyncedField, uid: string, value: string): void {
  if (!uid || typeof window === 'undefined') return;
  const key = `${SYNCED[field]}${uid}`;
  // Saving the same thing again is not a change.
  if ((localStorage.getItem(key) || '') === value) return;
  if (!value) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  localStorage.setItem(atKey(field, uid), String(Date.now()));
  window.dispatchEvent(new CustomEvent(BRANDING_CHANGED, { detail: uid }));
}

/** What this device has that the business's copy lacks or holds an older version of; null when nothing. */
export function brandingToUpload(uid: string, cloud: Record<string, unknown>): Record<string, string | number> | null {
  const patch: Record<string, string | number> = {};
  for (const field of Object.keys(SYNCED) as SyncedField[]) {
    const value = localStorage.getItem(`${SYNCED[field]}${uid}`) || '';
    const at = changedAt(field, uid);
    const missing = typeof cloud[field] !== 'string';
    const newer = missing ? Boolean(value) || at > 0 : at > (Number(cloud[`${field}At`]) || 0);
    if (!newer || value.length > SYNC_MAX_LENGTH) continue;
    patch[field] = value;
    patch[`${field}At`] = at;
  }
  return Object.keys(patch).length ? patch : null;
}

/** Copies the business's items to this device, except where this device's change is newer. */
export function applyCloudBranding(uid: string, cloud: Record<string, unknown>): void {
  let pulled = false;
  for (const field of Object.keys(SYNCED) as SyncedField[]) {
    const value = cloud[field];
    const at = Number(cloud[`${field}At`]) || 0;
    if (typeof value !== 'string' || changedAt(field, uid) > at) continue;
    const key = `${SYNCED[field]}${uid}`;
    if ((localStorage.getItem(key) || '') === value) continue;
    try {
      if (!value) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      localStorage.setItem(atKey(field, uid), String(at));
      pulled = true;
    } catch {
      // Storage is full or blocked: the item is simply not copied.
    }
  }
  if (pulled) window.dispatchEvent(new CustomEvent(BRANDING_PULLED, { detail: uid }));
}

export function getBusinessLogo(uid: string): string {
  if (!uid || typeof window === 'undefined') return '';
  return localStorage.getItem(`${LOGO_KEY_PREFIX}${uid}`) || '';
}

export function setBusinessLogo(uid: string, dataUrl: string): void {
  writeItem('logo', uid, dataUrl);
}

export function getBusinessSignature(uid: string): string {
  if (!uid || typeof window === 'undefined') return '';
  return localStorage.getItem(`${SIG_KEY_PREFIX}${uid}`) || '';
}

export function setBusinessSignature(uid: string, dataUrl: string): void {
  writeItem('signature', uid, dataUrl);
}

export function getSignatoryName(uid: string, fallback = ''): string {
  if (!uid || typeof window === 'undefined') return fallback;
  return localStorage.getItem(`${SIG_NAME_PREFIX}${uid}`) || fallback;
}

export function setSignatoryName(uid: string, name: string): void {
  writeItem('signatory', uid, name);
}

export function getBusinessStamp(uid: string): string {
  if (!uid || typeof window === 'undefined') return '';
  return localStorage.getItem(`${STAMP_KEY_PREFIX}${uid}`) || '';
}

export function setBusinessStamp(uid: string, dataUrl: string): void {
  writeItem('stamp', uid, dataUrl);
}

export function compressImageFileToDataUrl(file: File, maxSize = 180): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

export function compressProductThumbDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const tryEncode = (maxDim: number, quality: number): string => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return '';
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          return canvas.toDataURL('image/jpeg', quality);
        };

        // Stored inside the product record, so keep it small (limit matches firestore.rules).
        let out = tryEncode(200, 0.7);
        if (out.length > 18000) out = tryEncode(160, 0.6);
        if (out.length > 18000) out = tryEncode(120, 0.5);
        if (!out || out.length > 20000) {
          reject(new Error('Image is too complex for inline thumbnail; please paste an https:// image URL.'));
          return;
        }
        resolve(out);
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}


/** The longest picture the user profile accepts (see firestore.rules). */
export const PROFILE_IMAGE_MAX_LENGTH = 1200;

/**
 * A small square-bounded picture whose data URL fits `maxLength` characters. Cutting a longer
 * data URL short would store a broken picture, so it is made smaller until it fits whole.
 */
export async function compressImageToLength(file: File, maxLength: number): Promise<string> {
  const source = await createImageBitmap(file).catch(() => {
    throw new Error('Invalid image file');
  });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  for (const size of [64, 48, 40, 32, 24]) {
    const scale = Math.min(1, size / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    // JPEG has no transparency: a white background instead of black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.6, 0.4]) {
      // Browsers without WebP return a PNG here, which is far longer: then JPEG is used.
      for (const type of ['image/webp', 'image/jpeg']) {
        const url = canvas.toDataURL(type, quality);
        if (url.startsWith(`data:${type}`) && url.length <= maxLength) return url;
      }
    }
  }
  throw new Error('This picture is too detailed to save. Choose a simpler one.');
}
