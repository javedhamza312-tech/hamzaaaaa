import { getApp } from 'firebase/app';
import { deleteObject, getDownloadURL, getStorage, ref, uploadBytes } from 'firebase/storage';
import '../lib/firebase'; // initializes the app
import { generateSafeId } from '../types/accounting';

export type StorageAssetCategory =
  | 'business_logo'
  | 'user_avatar'
  | 'invoice_pdf'
  | 'customer_attachment'
  | 'supplier_document'
  | 'expense_receipt';

const IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const DOCUMENT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_DOC_BYTES = 10 * 1024 * 1024; // 10 MB

function sanitizeFileName(name: string): string {
  const clean = (name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
  return clean.slice(0, 80) || 'asset';
}

export function buildStorageObjectPath(params: {
  category: StorageAssetCategory;
  uid?: string;
  businessId?: string;
  entityId?: string;
  fileName: string;
}): string {
  const safeName = `${generateSafeId('f')}_${sanitizeFileName(params.fileName)}`;
  if (params.category === 'user_avatar') {
    if (!params.uid) throw new Error('User ID is required for avatar uploads.');
    return `users/${params.uid}/avatar/${safeName}`;
  }
  if (!params.businessId) throw new Error('Business ID is required for business storage uploads.');
  switch (params.category) {
    case 'business_logo':
      return `businesses/${params.businessId}/logos/${safeName}`;
    case 'invoice_pdf':
      return `businesses/${params.businessId}/invoices/${params.entityId || 'general'}/${safeName}`;
    case 'customer_attachment':
      return `businesses/${params.businessId}/customers/${params.entityId || 'general'}/${safeName}`;
    case 'supplier_document':
      return `businesses/${params.businessId}/suppliers/${params.entityId || 'general'}/${safeName}`;
    case 'expense_receipt':
      return `businesses/${params.businessId}/expenses/${params.entityId || 'general'}/${safeName}`;
  }
}

export function validateStorageUpload(
  category: StorageAssetCategory,
  file: Blob | File
): void {
  const isImageOnly = category === 'business_logo' || category === 'user_avatar';
  const maxBytes = isImageOnly ? MAX_IMAGE_BYTES : MAX_DOC_BYTES;
  const allowed = isImageOnly ? IMAGE_MIME_TYPES : DOCUMENT_MIME_TYPES;

  if (file.size <= 0) {
    throw new Error('Selected file is empty.');
  }
  if (file.size > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`File exceeds maximum allowed size (${limitMb} MB).`);
  }
  if (file.type && !allowed.has(file.type.toLowerCase())) {
    throw new Error(
      isImageOnly
        ? 'Only PNG, JPG, or WebP images are permitted.'
        : 'Only PDF, PNG, JPG, or WebP files are permitted.'
    );
  }
}

export async function uploadBusinessStorageFile(params: {
  category: StorageAssetCategory;
  file: Blob | File;
  fileName: string;
  uid?: string;
  businessId?: string;
  entityId?: string;
}): Promise<{ path: string; downloadUrl: string }> {
  validateStorageUpload(params.category, params.file);
  const path = buildStorageObjectPath({
    category: params.category,
    uid: params.uid,
    businessId: params.businessId,
    entityId: params.entityId,
    fileName: params.fileName,
  });

  const objectRef = ref(getStorage(getApp()), path);
  const metadata = {
    contentType: params.file.type || 'application/octet-stream',
    customMetadata: {
      category: params.category,
      uploadedBy: params.uid || '',
      businessId: params.businessId || '',
    },
  };

  try {
    await uploadBytes(objectRef, params.file, metadata);
    const downloadUrl = await getDownloadURL(objectRef);
    return { path, downloadUrl };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('storage/unauthorized')) {
      throw new Error('Permission denied when uploading file to Firebase Storage.');
    }
    if (msg.includes('storage/retry-limit-exceeded') || msg.includes('storage/unknown')) {
      throw new Error('Firebase Storage is not initialized or unavailable right now.');
    }
    throw new Error('Could not upload file. Please try again.');
  }
}

export async function deleteStorageAssetByUrl(urlOrPath: string): Promise<void> {
  if (!urlOrPath) return;
  try {
    const targetRef = ref(getStorage(getApp()), urlOrPath);
    await deleteObject(targetRef);
  } catch {
    // Non-fatal if already removed or external data URI
  }
}
