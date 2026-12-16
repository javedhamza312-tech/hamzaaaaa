/**
 * Dropbox backup from the browser (OAuth 2 with PKCE: no server and no app secret).
 * The Dropbox app is limited to its own folder, so it cannot see the rest of the user's files.
 */

// Public identifier of the Dropbox app (not a secret). Set here or with VITE_DROPBOX_APP_KEY.
const BUILT_IN_APP_KEY = 'xd4p4aoz9jokth1';
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
export const DROPBOX_APP_KEY = (env?.VITE_DROPBOX_APP_KEY || BUILT_IN_APP_KEY).trim();

import { todayISO } from '../types/accounting';

const PENDING_KEY = 'hp_dropbox_pending';
const connectionKey = (uid: string) => `hp_dropbox_${uid}`;
const lastBackupKey = (uid: string, businessId: string) => `hp_dropbox_last_${uid}_${businessId}`;
// No trailing slash: this is how the address is registered in the Dropbox app (it must match exactly).
const redirectUri = () => window.location.origin;

export interface DropboxConnection {
  refreshToken: string;
  auto: boolean;
}

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') as T | null;
  } catch {
    return null;
  }
}

export const getDropboxConnection = (uid: string) => readJson<DropboxConnection>(connectionKey(uid));
export const getLastDropboxBackup = (uid: string, businessId: string) =>
  readJson<{ at: string; path: string }>(lastBackupKey(uid, businessId));

export function setDropboxAuto(uid: string, auto: boolean) {
  const connection = getDropboxConnection(uid);
  if (connection) localStorage.setItem(connectionKey(uid), JSON.stringify({ ...connection, auto }));
}

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Sends the user to Dropbox to allow access; they come back to the app with a one-time code. */
export async function startDropboxConnect(uid: string): Promise<void> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  const state = base64Url(crypto.getRandomValues(new Uint8Array(16)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  localStorage.setItem(PENDING_KEY, JSON.stringify({ uid, verifier, state }));
  const query = new URLSearchParams({
    client_id: DROPBOX_APP_KEY,
    response_type: 'code',
    redirect_uri: redirectUri(),
    code_challenge: base64Url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
    token_access_type: 'offline',
    state,
  });
  window.location.assign(`https://www.dropbox.com/oauth2/authorize?${query}`);
}

async function requestToken(params: Record<string, string>) {
  const response = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: DROPBOX_APP_KEY, ...params }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(data.error_description || 'Dropbox did not accept the request.'), { code: data.error });
  }
  return data as { access_token: string; refresh_token?: string };
}

/**
 * Finishes the connection if this page load is the return from Dropbox.
 * Resolves to null when it is not, so other sign-in flows are left alone.
 */
export async function completeDropboxConnect(uid: string): Promise<'connected' | 'cancelled' | null> {
  const url = new URL(window.location.href);
  const pending = readJson<{ uid: string; verifier: string; state: string }>(PENDING_KEY);
  if (!pending || pending.uid !== uid || url.searchParams.get('state') !== pending.state) return null;
  const code = url.searchParams.get('code');
  localStorage.removeItem(PENDING_KEY);
  window.history.replaceState(null, '', url.pathname);
  if (!code) return 'cancelled';
  const token = await requestToken({
    grant_type: 'authorization_code',
    code,
    code_verifier: pending.verifier,
    redirect_uri: redirectUri(),
  });
  if (!token.refresh_token) throw new Error('Dropbox did not return a lasting connection. Please try again.');
  localStorage.setItem(connectionKey(uid), JSON.stringify({ refreshToken: token.refresh_token, auto: true }));
  return 'connected';
}

async function accessToken(uid: string): Promise<string> {
  const connection = getDropboxConnection(uid);
  if (!connection) throw new Error('Dropbox is not connected.');
  try {
    return (await requestToken({ grant_type: 'refresh_token', refresh_token: connection.refreshToken })).access_token;
  } catch (error) {
    if ((error as { code?: string }).code === 'invalid_grant') {
      localStorage.removeItem(connectionKey(uid));
      throw new Error('Dropbox access was removed. Please connect Dropbox again.');
    }
    throw error;
  }
}

/** Header values must be plain ASCII, so names in other scripts are escaped. */
export const asciiJson = (value: unknown) =>
  JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * One file per business per day, so the laptop and the phone (same Dropbox) write the SAME file instead of two.
 * The day is the device's own date.
 */
export const dropboxBackupPath = (businessId: string): string => {
  const folder = businessId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  return `/${folder}/book-genius-backup-${businessId.slice(0, 12)}-${todayISO()}.json`;
};

/** True when today's backup file is already in Dropbox (saved from this or another device). */
export async function dropboxBackupExistsToday(uid: string, businessId: string): Promise<boolean> {
  const token = await accessToken(uid);
  const response = await fetch('https://api.dropboxapi.com/2/files/get_metadata', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: asciiJson({ path: dropboxBackupPath(businessId) }),
  });
  return response.ok;
}

export async function uploadBackupToDropbox(
  uid: string,
  businessId: string,
  _fileName: string,
  content: string
): Promise<string> {
  const token = await accessToken(uid);
  const response = await fetch('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/octet-stream',
      'Dropbox-API-Arg': asciiJson({ path: dropboxBackupPath(businessId), mode: 'overwrite', autorename: false, mute: true }),
    },
    body: new Blob([content]),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      detail.includes('insufficient_space')
        ? 'Your Dropbox is full.'
        : detail.includes('missing_scope')
          ? 'The Dropbox app is missing the "files.content.write" permission.'
          : `Dropbox upload failed (${response.status}). Please try again.`
    );
  }
  const saved = (await response.json()) as { path_display?: string };
  const path = saved.path_display || dropboxBackupPath(businessId);
  localStorage.setItem(lastBackupKey(uid, businessId), JSON.stringify({ at: new Date().toISOString(), path }));
  return path;
}

export async function disconnectDropbox(uid: string): Promise<void> {
  try {
    const token = await accessToken(uid);
    await fetch('https://api.dropboxapi.com/2/auth/token/revoke', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Even if Dropbox cannot be reached, forget the connection on this device.
  }
  localStorage.removeItem(connectionKey(uid));
}
