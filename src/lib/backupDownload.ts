import type { User } from 'firebase/auth';
import { markBackupDone } from './backupReminder';

/** Saves a full copy of the business to this device and remembers that a copy was just made. */
export async function downloadBackupFile(user: User, businessId: string, note: string): Promise<string> {
  const { exportFullBusinessBackupJson } = await import('../services/migrationService');
  const { jsonString, fileName } = await exportFullBusinessBackupJson(user, businessId, note);
  const url = URL.createObjectURL(new Blob([jsonString], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  markBackupDone(user.uid, businessId);
  return fileName;
}
