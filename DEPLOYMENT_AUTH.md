# Google sign-in on iPhone / mobile (Vercel)

## What the app does
- **Phones and in-app browsers** (WhatsApp, Instagram, Facebook links): sign-in uses a full-page
  **redirect** to Google instead of a popup, because mobile Safari blocks popups.
- **Desktop:** popup; if the browser blocks it, the app falls back to a redirect automatically.

## One-time setup so redirects also work in Safari (iPhone/iPad/Mac)
Safari blocks the cross-site storage a redirect needs when sign-in goes through
`quantum-sublime-hflln.firebaseapp.com`. The fix is to run the auth handler on your own domain;
`vercel.json` already proxies `/__/auth/*` to Firebase.

Replace `YOUR-DOMAIN` with your live domain, e.g. `hamzaaaaa.vercel.app` (no `https://`).

1. **Firebase Console → Authentication → Settings → Authorized domains:** make sure `YOUR-DOMAIN` is listed.
2. **Google Cloud Console → APIs & Services → Credentials →** open the OAuth 2.0 Client ID
   named *"Web client (auto created by Google Service)"* → **Authorized redirect URIs → Add URI:**
   `https://YOUR-DOMAIN/__/auth/handler` → Save. (Keep the existing firebaseapp.com URI.)
3. **Vercel → Project → Settings → Environment Variables:** add
   `VITE_FIREBASE_AUTH_DOMAIN` = `YOUR-DOMAIN` for **Production**.
4. **Redeploy** on Vercel (environment variables are read at build time).

Do step 2 **before** step 3: if the redirect URI is not registered, Google rejects sign-in with
`redirect_uri_mismatch` on every device.

Verify: open `https://YOUR-DOMAIN/__/auth/handler` — it should load a Firebase page (not your app).

Preview deployments (`*-git-*.vercel.app`) use the default firebaseapp.com handler unless you add
the variable to Preview too and register each preview domain — test sign-in on the production domain.
