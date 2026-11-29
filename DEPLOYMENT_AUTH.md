# Google sign-in (redirect flow) — setup & verification

## Implementation
- Provider: **Firebase Authentication — Google** (unchanged; same users, same rules).
- `signInWithRedirect` on **every** browser (no popups). The app navigates to Google and back;
  `getRedirectResult` completes sign-in on return. Sessions persist (Firebase local persistence).
- Duplicate requests are blocked (in-flight guard + disabled button with "Signing in with Google…").
- Errors from the round trip are shown on the sign-in card. If the browser returns without a
  session, the card says so instead of silently showing the form again.

## Verified configuration (2026-11-29)
| Item | Status |
|---|---|
| `hamzaaaaa.vercel.app` in Firebase → Authentication → Authorized domains | ✅ present |
| OAuth redirect URI `https://quantum-sublime-hflln.firebaseapp.com/__/auth/handler` | ✅ registered |
| OAuth redirect URI `https://hamzaaaaa.vercel.app/__/auth/handler` | ❌ **not registered — required for Safari/iPhone/Firefox** |
| `vercel.json` proxy `/__/auth/*` → Firebase | ✅ in repo (live after merge) |

## Why the same-domain handler is required
Safari (iPhone, iPad, Mac) and Firefox isolate third-party storage. With the default auth domain
(`*.firebaseapp.com`) the redirect returns to the app **without** a session. Running the handler on
the app's own domain (via the Vercel proxy) fixes this. Chrome (desktop/Android) works either way.

## Steps (in this order)
1. Merge the PR and wait for Vercel to deploy. Check that
   `https://hamzaaaaa.vercel.app/__/auth/handler` loads a Firebase page (not 404, not the app).
2. **Google Cloud Console → APIs & Services → Credentials →** OAuth 2.0 Client ID
   `712722776980-hthfdgmvjf7jn5466o09psqc71t2t09j` → **Authorized redirect URIs → Add**
   `https://hamzaaaaa.vercel.app/__/auth/handler` → Save. Keep the firebaseapp.com URI.
3. **Vercel → Project → Settings → Environment Variables:** `VITE_FIREBASE_AUTH_DOMAIN` =
   `hamzaaaaa.vercel.app` (Production) → **Redeploy**.
4. Test on iPhone Safari, WhatsApp link, Android Chrome, desktop Chrome/Firefox/Safari.

Step 2 must be done before step 3, otherwise Google answers `redirect_uri_mismatch` everywhere.
To undo, delete the Vercel variable and redeploy.
