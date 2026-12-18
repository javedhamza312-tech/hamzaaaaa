/**
 * Sign-in logic for Firebase Authentication (Google, Apple, Email/Password, Phone OTP) and
 * account linking. Takes the Auth instance as a parameter so it can be tested against the
 * Firebase Auth emulator.
 */
import {
  ApplicationVerifier,
  Auth,
  AuthCredential,
  AuthProvider,
  ConfirmationResult,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  FacebookAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPhoneNumber,
  linkWithPopup,
  linkWithRedirect,
  OAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  updatePassword,
  User,
} from 'firebase/auth';

import { isIosApp } from './appMode';
import { nativeCredential } from './nativeAuth';

export type OAuthMethod = 'google.com' | 'facebook.com' | 'apple.com';

export function oauthProvider(method: OAuthMethod): AuthProvider {
  if (method === 'google.com') {
    const google = new GoogleAuthProvider();
    google.setCustomParameters({ prompt: 'select_account' });
    return google;
  }
  if (method === 'facebook.com') {
    const facebook = new FacebookAuthProvider();
    facebook.addScope('email');
    return facebook;
  }
  const apple = new OAuthProvider('apple.com');
  apple.addScope('email');
  apple.addScope('name');
  return apple;
}

/**
 * Redirect when the sign-in handler runs on the app's own domain (required by Safari and other
 * browsers that isolate third-party storage); otherwise a popup, because a cross-domain redirect
 * returns without a session.
 */
export async function startOAuthSignIn(auth: Auth, method: OAuthMethod, useRedirect: boolean): Promise<void> {
  if (isIosApp()) await signInWithCredential(auth, await nativeCredential(method));
  else if (useRedirect) await signInWithRedirect(auth, oauthProvider(method));
  else await signInWithPopup(auth, oauthProvider(method));
}

export async function linkOAuth(user: User, method: OAuthMethod, useRedirect: boolean): Promise<void> {
  if (isIosApp()) await linkWithCredential(user, await nativeCredential(method));
  else if (useRedirect) await linkWithRedirect(user, oauthProvider(method));
  else await linkWithPopup(user, oauthProvider(method));
}

/** false only when Firebase says the provider is not configured; unknown/offline counts as available. */
export async function isProviderConfigured(apiKey: string, method: OAuthMethod): Promise<boolean> {
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${apiKey}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ providerId: method, continueUri: window.location.origin }),
    });
    const body = (await res.json()) as { error?: { message?: string } };
    return !String(body.error?.message || '').startsWith('OPERATION_NOT_ALLOWED');
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Email + password
// ---------------------------------------------------------------------------
export function cleanEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function signUpWithEmail(auth: Auth, email: string, password: string): Promise<User> {
  const { user } = await createUserWithEmailAndPassword(auth, cleanEmail(email), password);
  await sendEmailVerification(user);
  return user;
}

export async function signInWithEmail(auth: Auth, email: string, password: string): Promise<User> {
  return (await signInWithEmailAndPassword(auth, cleanEmail(email), password)).user;
}

export function resetPassword(auth: Auth, email: string): Promise<void> {
  return sendPasswordResetEmail(auth, cleanEmail(email));
}

/** Add a password to the signed-in account (same uid, same data). */
export async function linkEmailPassword(user: User, email: string, password: string): Promise<void> {
  const address = cleanEmail(email);
  if (user.email && cleanEmail(user.email) === address) {
    // Same email as the account already has: just set a password on it.
    await updatePassword(user, password);
    return;
  }
  const result = await linkWithCredential(user, EmailAuthProvider.credential(address, password));
  if (!result.user.emailVerified) await sendEmailVerification(result.user);
}

/**
 * Unverified emails must not open a business (the security rules reject their writes too).
 * Phone sign-in is already verified by the OTP, and Facebook sign-in by Facebook itself (Firebase never marks a
 * Facebook email as verified, and some Facebook accounts have no email).
 */
export async function needsEmailVerification(user: User): Promise<boolean> {
  if (!user.email || user.emailVerified) return false;
  const token = await user.getIdTokenResult();
  return token.signInProvider !== 'phone' && token.signInProvider !== 'facebook.com';
}

// ---------------------------------------------------------------------------
// Phone OTP
// ---------------------------------------------------------------------------
/** Converts local Pakistani mobile numbers (03xx…) to E.164; leaves +<country> numbers as typed. */
export function normalizePhoneNumber(input: string): string | null {
  let value = input.replace(/[\s\-().]/g, '');
  if (value.startsWith('00')) value = `+${value.slice(2)}`;
  else if (/^03\d{9}$/.test(value)) value = `+92${value.slice(1)}`;
  else if (/^923\d{9}$/.test(value)) value = `+${value}`;
  return /^\+[1-9]\d{7,14}$/.test(value) ? value : null;
}

export function sendPhoneCode(auth: Auth, phone: string, verifier: ApplicationVerifier): Promise<ConfirmationResult> {
  return signInWithPhoneNumber(auth, phone, verifier);
}

export function sendPhoneLinkCode(user: User, phone: string, verifier: ApplicationVerifier): Promise<ConfirmationResult> {
  return linkWithPhoneNumber(user, phone, verifier);
}

// ---------------------------------------------------------------------------
// One account per email: link a second provider safely
// ---------------------------------------------------------------------------
export interface PendingLink {
  email: string;
  credential: Record<string, unknown>;
}

/** Extracts what to link after the user proves ownership by signing in the way they did before. */
export function pendingLinkFromError(error: unknown): PendingLink | null {
  const err = error as { code?: string; customData?: { email?: string } };
  if (err?.code !== 'auth/account-exists-with-different-credential') return null;
  const credential: AuthCredential | null =
    GoogleAuthProvider.credentialFromError(error as never) ||
    FacebookAuthProvider.credentialFromError(error as never) ||
    OAuthProvider.credentialFromError(error as never);
  const email = err.customData?.email;
  if (!credential || !email) return null;
  return { email: cleanEmail(email), credential: credential.toJSON() as Record<string, unknown> };
}

/**
 * Links the pending provider ONLY when the signed-in account has the same, verified email —
 * so a credential can never be attached to somebody else's account.
 */
export async function completePendingLink(user: User, pending: PendingLink): Promise<boolean> {
  if (!user.emailVerified || !user.email || cleanEmail(user.email) !== pending.email) return false;
  const credential = OAuthProvider.credentialFromJSON(pending.credential);
  if (!credential) return false;
  await linkWithCredential(user, credential);
  return true;
}

export function authErrorMessage(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  const messages: Record<string, string> = {
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/wrong-password': 'Email or password is incorrect.',
    'auth/user-not-found': 'Email or password is incorrect.',
    'auth/invalid-login-credentials': 'Email or password is incorrect.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/email-already-in-use': 'An account already exists for this email. Sign in instead, or use “Forgot password”.',
    'auth/weak-password': 'Choose a stronger password (at least 8 characters).',
    'auth/too-many-requests': 'Too many attempts. Please wait a few minutes and try again.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled yet.',
    'auth/popup-blocked': 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.',
    'auth/popup-closed-by-user': 'Sign-in was cancelled.',
    'auth/cancelled-popup-request': 'Sign-in was cancelled.',
    'auth/unauthorized-domain': 'This website address is not authorised for sign-in yet.',
    'auth/network-request-failed': 'No internet connection. Check your network and try again.',
    'auth/invalid-phone-number': 'Enter a valid mobile number, for example 0300 1234567 or +92 300 1234567.',
    'auth/invalid-verification-code': 'That code is not correct. Check the SMS and try again.',
    'auth/code-expired': 'That code has expired. Request a new one.',
    'auth/quota-exceeded': 'SMS limit reached. Please try again later.',
    'auth/captcha-check-failed': 'Security check failed. Reload the page and try again.',
    'auth/credential-already-in-use': 'That sign-in method already belongs to another account.',
    'auth/provider-already-linked': 'That sign-in method is already added.',
    'auth/requires-recent-login': 'For security, sign out, sign in again, then retry.',
    'auth/account-exists-with-different-credential':
      'You already have an account with this email. Sign in the way you did before — the new method will then be added to the same account.',
  };
  return messages[code] || 'Sign-in failed. Please try again.';
}
