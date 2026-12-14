/**
 * Sign-in methods against the Firebase Auth + Firestore emulators, using the app's own
 * src/lib/authCore.ts and the real firestore.rules. No production data, no real SMS/email.
 * Run: cd tests/firestore-rules && npm run test:auth   (needs Java)
 *
 * Not covered here (needs real browsers and provider configuration): the OAuth redirect/popup
 * screens of Google and Apple, reCAPTCHA, SMS delivery and email delivery.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  applyActionCode,
  connectAuthEmulator,
  FacebookAuthProvider,
  getAuth,
  GoogleAuthProvider,
  OAuthProvider,
  signInWithCredential,
  signOut,
} from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  authErrorMessage,
  completePendingLink,
  linkEmailPassword,
  needsEmailVerification,
  normalizePhoneNumber,
  pendingLinkFromError,
  resetPassword,
  signInWithEmail,
  signUpWithEmail,
} from '../src/lib/authCore.ts';

const PROJECT = 'demo-hisabauth';
const AUTH = 'http://127.0.0.1:9099';
const FS = 'http://127.0.0.1:8089';

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} -> ${(err as Error).message.slice(0, 300)}`);
  }
}

async function loadRules() {
  const content = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const res = await fetch(`${FS}/emulator/v1/projects/${PROJECT}:securityRules`, {
    method: 'PUT',
    body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }),
  });
  assert.ok(res.ok, 'could not load rules');
}

let n = 0;
function client() {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, authDomain: `${PROJECT}.firebaseapp.com` }, `c${++n}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, AUTH, { disableWarnings: true });
  auth.settings.appVerificationDisabledForTesting = true;
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8089);
  return { app, auth, db };
}

const emulatorList = async <T>(path: string): Promise<T> => (await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/${path}`)).json() as Promise<T>;
async function oobCode(email: string, type: string): Promise<string | undefined> {
  const { oobCodes } = await emulatorList<{ oobCodes: Array<{ email: string; requestType: string; oobCode: string }> }>('oobCodes');
  return [...oobCodes].reverse().find((c) => c.email === email && c.requestType === type)?.oobCode;
}
async function smsCode(phone: string): Promise<string> {
  const { verificationCodes } = await emulatorList<{ verificationCodes: Array<{ phoneNumber: string; code: string }> }>('verificationCodes');
  return [...verificationCodes].reverse().find((c) => c.phoneNumber === phone)!.code;
}
// signInWithPhoneNumber only exists in browsers, so ask the emulator for the OTP session directly.
async function requestOtp(phoneNumber: string): Promise<string> {
  const res = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:sendVerificationCode?key=demo-key`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phoneNumber, recaptchaToken: 'emulator-token' }),
  });
  return ((await res.json()) as { sessionInfo: string }).sessionInfo;
}
/** Verifies an OTP the way the client SDK does (accounts:signInWithPhoneNumber); idToken = link to that user. */
async function confirmOtp(sessionInfo: string, code: string, idToken?: string) {
  const res = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPhoneNumber?key=demo-key`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionInfo, code, idToken }),
  });
  return (await res.json()) as { localId?: string; phoneNumber?: string; error?: { message: string } };
}
/** Firestore client carrying the same claims a phone sign-in token has. */
function phoneDb(uid: string, phone: string) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `p${++n}`);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8089, {
    mockUserToken: { sub: uid, user_id: uid, phone_number: phone, firebase: { sign_in_provider: 'phone', identities: {} } },
  });
  return db;
}
const fakeIdToken = (claims: Record<string, unknown>) => JSON.stringify(claims);

/** Same first writes as a new sign-in: user profile and personal business. */
async function createWorkspace(db: ReturnType<typeof getFirestore>, uid: string, email: string) {
  await setDoc(doc(db, 'users', uid), {
    uid, displayName: 'Test', email: email || 'user@hisabpro.local', phone: '', profileImage: '', accountStatus: 'active',
    activeBusinessId: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  await setDoc(doc(db, 'businesses', uid), {
    businessId: uid, ownerId: uid, userId: uid, businessName: 'Test Business', currency: 'PKR', language: 'en',
    initialized: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
}

async function main() {
  await loadRules();
  const PASSWORD = 'Emulator-only-123';

  // ---------------- Email and password ----------------
  const e = client();
  await test('EMAIL: register, unverified user is held back and cannot write', async () => {
    const user = await signUpWithEmail(e.auth, '  Owner@Example.com ', PASSWORD);
    assert.equal(user.email, 'owner@example.com');
    assert.equal(await needsEmailVerification(user), true);
    await assert.rejects(createWorkspace(e.db, user.uid, user.email!), /PERMISSION_DENIED|permission/i);
  });
  await test('EMAIL: after clicking the verification link the user can open a business', async () => {
    const code = await oobCode('owner@example.com', 'VERIFY_EMAIL');
    assert.ok(code, 'verification email was requested');
    await applyActionCode(e.auth, code!);
    const user = e.auth.currentUser!;
    await user.reload();
    await user.getIdToken(true);
    assert.equal(await needsEmailVerification(user), false);
    await createWorkspace(e.db, user.uid, user.email!);
  });
  await test('EMAIL: logout, login again keeps the same user ID and data', async () => {
    const uid = e.auth.currentUser!.uid;
    await signOut(e.auth);
    assert.equal(e.auth.currentUser, null);
    const user = await signInWithEmail(e.auth, 'owner@example.com', PASSWORD);
    assert.equal(user.uid, uid);
    assert.equal((await getDoc(doc(e.db, 'businesses', uid))).data()?.businessName, 'Test Business');
  });
  await test('EMAIL: wrong password and duplicate registration give clear errors', async () => {
    const c = client();
    await assert.rejects(signInWithEmail(c.auth, 'owner@example.com', 'nope-nope-1'), (err) => /incorrect/.test(authErrorMessage(err)));
    await assert.rejects(signUpWithEmail(c.auth, 'owner@example.com', PASSWORD), (err) => /already exists/.test(authErrorMessage(err)));
    await deleteApp(c.app);
  });
  await test('EMAIL: password reset is requested', async () => {
    await resetPassword(e.auth, 'owner@example.com');
    assert.ok(await oobCode('owner@example.com', 'PASSWORD_RESET'));
  });

  // ---------------- Phone OTP ----------------
  await test('PHONE: Pakistani numbers are normalised, junk is refused', () => {
    assert.equal(normalizePhoneNumber('0300 123-4567'), '+923001234567');
    assert.equal(normalizePhoneNumber('923001234567'), '+923001234567');
    assert.equal(normalizePhoneNumber('0092 300 1234567'), '+923001234567');
    assert.equal(normalizePhoneNumber('+92 300 1234567'), '+923001234567');
    assert.equal(normalizePhoneNumber('12345'), null);
    assert.equal(normalizePhoneNumber('abc'), null);
  });
  let phoneUser = { uid: '', db: null as unknown as ReturnType<typeof getFirestore> };
  await test('PHONE: wrong code refused; right code signs in and can open a business', async () => {
    const session = await requestOtp('+923001234567');
    const real = await smsCode('+923001234567');
    const wrong = real === '000000' ? '111111' : '000000';
    assert.match((await confirmOtp(session, wrong)).error?.message || '', /INVALID_CODE/);
    const ok = await confirmOtp(session, real);
    assert.equal(ok.phoneNumber, '+923001234567');
    phoneUser = { uid: ok.localId!, db: phoneDb(ok.localId!, '+923001234567') };
    await createWorkspace(phoneUser.db, phoneUser.uid, '');
  });
  await test('PHONE: user cannot read another user’s business', async () => {
    await assert.rejects(getDoc(doc(phoneUser.db, 'businesses', e.auth.currentUser!.uid)), /PERMISSION_DENIED|permission/i);
  });
  await test('PHONE: cannot read invitations addressed to an email', async () => {
    await assert.rejects(getDoc(doc(phoneUser.db, 'businessInvites', 'inv_x')), /PERMISSION_DENIED|permission/i);
  });

  // ---------------- Google / Apple (provider tokens simulated by the emulator) ----------------
  const g = client();
  await test('GOOGLE: sign-in with a verified Google token can open a business; session ends on logout', async () => {
    const cred = GoogleAuthProvider.credential(fakeIdToken({ sub: 'g-1', email: 'g@example.com', email_verified: true }));
    const { user } = await signInWithCredential(g.auth, cred);
    assert.equal(await needsEmailVerification(user), false);
    await createWorkspace(g.db, user.uid, user.email!);
    await signOut(g.auth);
    assert.equal((await signInWithCredential(g.auth, cred)).user.uid, user.uid);
  });
  await test('APPLE: sign-in with an Apple token (private relay email) can open a business', async () => {
    const a = client();
    const cred = new OAuthProvider('apple.com').credential({
      idToken: fakeIdToken({ sub: 'a-1', email: 'x@privaterelay.appleid.com', email_verified: true }),
    });
    const { user } = await signInWithCredential(a.auth, cred);
    await createWorkspace(a.db, user.uid, user.email!);
    await deleteApp(a.app);
  });

  // ---------------- Facebook (never marks an email as verified; some accounts have no email) ----------------
  for (const [label, claims] of [
    ["with an email", { sub: "f-1", email: "fb@example.com" }],
    ["without an email", { sub: "f-2" }],
  ] as const) {
    await test(`FACEBOOK ${label}: signs in, can open a business and keeps the same books after logout`, async () => {
      const f = client();
      const cred = FacebookAuthProvider.credential(JSON.stringify(claims));
      const { user } = await signInWithCredential(f.auth, cred);
      assert.equal(await needsEmailVerification(user), false);
      await createWorkspace(f.db, user.uid, user.email || "");
      await signOut(f.auth);
      assert.equal((await signInWithCredential(f.auth, cred)).user.uid, user.uid);
      assert.equal((await getDoc(doc(f.db, "businesses", user.uid))).data()?.businessName, "Test Business");
      await assert.rejects(getDoc(doc(f.db, "businesses", e.auth.currentUser!.uid)), /PERMISSION_DENIED|permission/i);
      await assert.rejects(getDoc(doc(f.db, "businessInvites", "inv_x")), /PERMISSION_DENIED|permission/i);
      await deleteApp(f.app);
    });
  }

  // ---------------- Linking / duplicate accounts ----------------
  await test('LINKING: adding a password to a Google account keeps one account', async () => {
    const uid = g.auth.currentUser!.uid;
    await linkEmailPassword(g.auth.currentUser!, 'g@example.com', PASSWORD);
    await signOut(g.auth);
    assert.equal((await signInWithEmail(g.auth, 'g@example.com', PASSWORD)).uid, uid);
  });
  await test('LINKING: adding a phone number keeps the same account and books', async () => {
    const uid = g.auth.currentUser!.uid;
    const session = await requestOtp('+923111111111');
    const linked = await confirmOtp(session, await smsCode('+923111111111'), await g.auth.currentUser!.getIdToken());
    assert.equal(linked.localId, uid);
    await signOut(g.auth);
    const next = await requestOtp('+923111111111');
    assert.equal((await confirmOtp(next, await smsCode('+923111111111'))).localId, uid);
  });
  await test('DUPLICATES: Apple with the same verified email does not create a second account', async () => {
    const d = client();
    const google = GoogleAuthProvider.credential(fakeIdToken({ sub: 'g-2', email: 'dup@example.com', email_verified: true }));
    const first = (await signInWithCredential(d.auth, google)).user.uid;
    await signOut(d.auth);
    const apple = new OAuthProvider('apple.com').credential({ idToken: fakeIdToken({ sub: 'a-2', email: 'dup@example.com', email_verified: true }) });
    try {
      const second = (await signInWithCredential(d.auth, apple)).user.uid;
      assert.equal(second, first, 'a second account was created for the same email');
    } catch (err) {
      assert.equal((err as { code?: string }).code, 'auth/account-exists-with-different-credential');
    }
    await deleteApp(d.app);
  });
  await test('SAFETY: a pending provider is never linked to a different or unverified account', async () => {
    const pending = { email: 'victim@example.com', credential: GoogleAuthProvider.credential(fakeIdToken({ sub: 'g-3' })).toJSON() as Record<string, unknown> };
    await signInWithEmail(g.auth, 'g@example.com', PASSWORD);
    assert.equal(await completePendingLink(g.auth.currentUser!, pending), false);
    const u = client();
    const unverified = await signUpWithEmail(u.auth, 'victim@example.com', PASSWORD);
    assert.equal(await completePendingLink(unverified, pending), false);
    assert.equal(pendingLinkFromError({ code: 'auth/popup-closed-by-user' }), null);
    await deleteApp(u.app);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
