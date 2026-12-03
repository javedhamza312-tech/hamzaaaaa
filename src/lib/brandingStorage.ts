const LOGO_KEY_PREFIX = 'hisabpro_biz_logo_';
const SIG_KEY_PREFIX = 'hisabpro_biz_sig_';
const SIG_NAME_PREFIX = 'hisabpro_biz_signame_';
const STAMP_KEY_PREFIX = 'hisabpro_biz_stamp_';

export function getBusinessLogo(uid: string): string {
  if (!uid || typeof window === 'undefined') return '';
  return localStorage.getItem(`${LOGO_KEY_PREFIX}${uid}`) || '';
}

export function setBusinessLogo(uid: string, dataUrl: string): void {
  if (!uid || typeof window === 'undefined') return;
  if (!dataUrl) {
    localStorage.removeItem(`${LOGO_KEY_PREFIX}${uid}`);
  } else {
    localStorage.setItem(`${LOGO_KEY_PREFIX}${uid}`, dataUrl);
  }
}

export function getBusinessSignature(uid: string): string {
  if (!uid || typeof window === 'undefined') return '';
  return localStorage.getItem(`${SIG_KEY_PREFIX}${uid}`) || '';
}

export function setBusinessSignature(uid: string, dataUrl: string): void {
  if (!uid || typeof window === 'undefined') return;
  if (!dataUrl) {
    localStorage.removeItem(`${SIG_KEY_PREFIX}${uid}`);
  } else {
    localStorage.setItem(`${SIG_KEY_PREFIX}${uid}`, dataUrl);
  }
}

export function getSignatoryName(uid: string, fallback = ''): string {
  if (!uid || typeof window === 'undefined') return fallback;
  return localStorage.getItem(`${SIG_NAME_PREFIX}${uid}`) || fallback;
}

export function setSignatoryName(uid: string, name: string): void {
  if (!uid || typeof window === 'undefined') return;
  localStorage.setItem(`${SIG_NAME_PREFIX}${uid}`, name);
}

export function getBusinessStamp(uid: string): string {
  if (!uid || typeof window === 'undefined') return '';
  return localStorage.getItem(`${STAMP_KEY_PREFIX}${uid}`) || '';
}

export function setBusinessStamp(uid: string, dataUrl: string): void {
  if (!uid || typeof window === 'undefined') return;
  if (!dataUrl) {
    localStorage.removeItem(`${STAMP_KEY_PREFIX}${uid}`);
  } else {
    localStorage.setItem(`${STAMP_KEY_PREFIX}${uid}`, dataUrl);
  }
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

