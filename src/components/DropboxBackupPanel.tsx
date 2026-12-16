import React, { useState } from 'react';
import { CloudUpload, Download } from 'lucide-react';
import { useBook } from '../context/BookContext';
import {
  disconnectDropbox,
  DROPBOX_APP_KEY,
  getDropboxConnection,
  getLastDropboxBackup,
  setDropboxAuto,
  startDropboxConnect,
  uploadBackupToDropbox,
} from '../lib/dropbox';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { exportFullBusinessBackupJson } from '../services/migrationService';
import { getReminderEvery, markBackupDone, setReminderEvery, type ReminderEvery } from '../lib/backupReminder';

/** Save a full copy of the business to the user's own Dropbox, or to this device. */
export const DropboxBackupPanel: React.FC = () => {
  const { user, activeBusinessId, can } = useBook();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [, setVersion] = useState(0);
  if (!user || !activeBusinessId || !can('exportBackup')) return null;

  const connection = getDropboxConnection(user.uid);
  const last = getLastDropboxBackup(user.uid, activeBusinessId);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setMessage('');
    try {
      setMessage(await work());
    } catch (error) {
      const text = error instanceof Error && !('code' in error) ? error.message : '';
      setMessage(text || getFriendlyErrorMessage(error, 'Backup failed. Check your internet and try again.'));
    } finally {
      setBusy(false);
      setVersion((v) => v + 1);
    }
  };

  const backupNow = () =>
    run(async () => {
      const { jsonString, fileName } = await exportFullBusinessBackupJson(user, activeBusinessId, 'Dropbox backup');
      const path = await uploadBackupToDropbox(user.uid, activeBusinessId, fileName, jsonString);
      markBackupDone(user.uid, activeBusinessId);
      return `Saved to Dropbox: ${path}`;
    });

  const download = () =>
    run(async () => {
      const { jsonString, fileName } = await exportFullBusinessBackupJson(user, activeBusinessId, 'Downloaded backup');
      const url = URL.createObjectURL(new Blob([jsonString], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      markBackupDone(user.uid, activeBusinessId);
      return `Backup downloaded: ${fileName}`;
    });

  const secondary =
    'min-h-[40px] px-3 border border-slate-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50';

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Backup</h3>
        <p className="text-xs text-slate-500">
          A full copy of this business. Dropbox only gives BOOK GENIUS its own app folder, not your other files.
        </p>
      </div>

      {connection && (
        <p className="text-xs text-slate-700">
          Dropbox connected.{' '}
          {last ? `Last backup: ${new Date(last.at).toLocaleString()}` : 'No backup from this device yet.'}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="backup-reminder" className="text-xs font-semibold text-slate-700">
          Backup Reminders
        </label>
        <select
          id="backup-reminder"
          value={getReminderEvery(user.uid, activeBusinessId)}
          onChange={(e) => {
            setReminderEvery(user.uid, activeBusinessId, e.target.value as ReminderEvery);
            setVersion((v) => v + 1);
          }}
          className="border border-slate-300 rounded-xl px-2 py-1.5 text-xs bg-white"
        >
          <option value="off">Off</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
        </select>
        <span className="text-[11px] text-slate-500">Reminds you on this device when the last copy is that old.</span>
      </div>

      <div className="flex flex-wrap gap-2">
        {connection ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void backupNow()}
            className="min-h-[40px] px-4 bg-[#087C46] text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <CloudUpload className="w-4 h-4" /> {busy ? 'Working…' : 'Backup to Dropbox now'}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || !DROPBOX_APP_KEY}
            onClick={() => void startDropboxConnect(user.uid)}
            className="min-h-[40px] px-4 bg-[#087C46] text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <CloudUpload className="w-4 h-4" /> Connect Dropbox
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void download()} className={secondary}>
          <Download className="w-3.5 h-3.5" /> Download backup
        </button>
        {connection && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await disconnectDropbox(user.uid);
                return 'Dropbox disconnected. Files already saved stay in your Dropbox.';
              })
            }
            className={secondary}
          >
            Disconnect
          </button>
        )}
      </div>

      {connection && (
        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={connection.auto}
            onChange={(e) => {
              setDropboxAuto(user.uid, e.target.checked);
              setVersion((v) => v + 1);
            }}
          />
          Back up automatically once a day when the app is opened
        </label>
      )}

      {!DROPBOX_APP_KEY && !connection && (
        <p className="text-xs text-amber-700">Dropbox is not set up for this website yet. Download backup works now.</p>
      )}
      {message && (
        <div role="status" className="text-xs rounded-xl p-2.5 bg-slate-50 border border-slate-200 text-slate-700">
          {message}
        </div>
      )}
    </div>
  );
};
