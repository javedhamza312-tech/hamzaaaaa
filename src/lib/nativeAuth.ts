/**
 * Sign-in inside the iPhone app. Google refuses to sign in inside an embedded web view, so there Google and Apple
 * sign-in are done by the phone itself (Capacitor plugin), and the result is handed to Firebase. The website and the
 * Android app never use this file's code path.
 */
import { GoogleAuthProvider, OAuthProvider, type AuthCredential } from 'firebase/auth';
import type { OAuthMethod } from './authCore';

type NativeResult = { credential?: { idToken?: string; accessToken?: string; nonce?: string } };
type NativePlugin = {
  signInWithGoogle(options: { skipNativeAuth: boolean }): Promise<NativeResult>;
  signInWithApple(options: { skipNativeAuth: boolean }): Promise<NativeResult>;
};

function plugin(): NativePlugin | null {
  const cap = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  return (cap?.Plugins?.FirebaseAuthentication as NativePlugin | undefined) || null;
}

function failure(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

/** The Firebase credential for a native Google / Apple sign-in. Rejects with auth/popup-closed-by-user on cancel. */
export async function nativeCredential(method: OAuthMethod): Promise<AuthCredential> {
  const native = plugin();
  if (!native || method === 'facebook.com') {
    throw failure('auth/operation-not-supported-in-this-environment', 'This sign-in method is not available in the app.');
  }
  let result: NativeResult;
  try {
    result = method === 'google.com' ? await native.signInWithGoogle({ skipNativeAuth: true }) : await native.signInWithApple({ skipNativeAuth: true });
  } catch (error) {
    const text = String((error as { message?: string; code?: string })?.message || '') + String((error as { code?: string })?.code || '');
    if (/cancel|1001|12501|dismiss/i.test(text)) throw failure('auth/popup-closed-by-user', 'Sign-in was cancelled.');
    throw error;
  }
  const credential = result.credential;
  if (!credential?.idToken) throw failure('auth/internal-error', 'Sign-in did not return an account.');
  if (method === 'google.com') return GoogleAuthProvider.credential(credential.idToken, credential.accessToken);
  return new OAuthProvider('apple.com').credential({ idToken: credential.idToken, rawNonce: credential.nonce });
}
