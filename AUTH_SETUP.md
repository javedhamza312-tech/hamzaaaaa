# Sign-in setup (Google, Facebook, Apple, Email, Phone)

Firebase project `quantum-sublime-hflln`. Website `https://bookgeniusglobal.vercel.app` (the old `hamzaaaaa.vercel.app` still works).
All options are shown on the login page (the mobile-number form sits behind a small link). A method that is not enabled in Firebase yet tells the user so. Set `VITE_AUTH_APPLE`, `VITE_AUTH_FACEBOOK`, `VITE_AUTH_EMAIL` or `VITE_AUTH_PHONE` to `false` to hide one.

## Order of work
1. Merge, then deploy rules (needed for phone users):
   `npx firebase-tools deploy --only firestore:rules,storage --project quantum-sublime-hflln`
2. Google Cloud Console → APIs & Services → Credentials → Web client
   `712722776980-hthfdgmvjf7jn5466o09psqc71t2t09j` → **Authorized redirect URIs** → add
   `https://hamzaaaaa.vercel.app/__/auth/handler` (keep the existing one).
3. Only after step 2: Vercel variable `VITE_FIREBASE_AUTH_DOMAIN=hamzaaaaa.vercel.app` → Redeploy.
   Google/Apple then use redirect sign-in. Without this variable Google keeps the popup it used before,
   because a cross-domain redirect returns signed out on Safari and other modern browsers.

## Firebase Console → Authentication
- **Sign-in method:** enable the providers you want. Keep "one account per email address" on.
- **Settings → Authorized domains:** `hamzaaaaa.vercel.app` (present); add `localhost` for local testing.
- **Phone:** Settings → SMS region policy → allow Pakistan. Real SMS needs billing (check the current plan requirement).

## Apple Developer (paid membership)
- App ID with *Sign in with Apple*; a **Services ID** linked to it.
- Domain `hamzaaaaa.vercel.app` (and `quantum-sublime-hflln.firebaseapp.com`); Return URLs
  `https://hamzaaaaa.vercel.app/__/auth/handler` and `https://quantum-sublime-hflln.firebaseapp.com/__/auth/handler`.
- Create a Sign in with Apple **Key** (.p8). Enter Services ID, Team ID, Key ID and key **only in the
  Firebase console** (Apple provider). Never commit or share the key.
- Register `noreply@quantum-sublime-hflln.firebaseapp.com` for Apple private email relay.

## Vercel environment variables
| Variable | Value | When |
|---|---|---|
| `VITE_FIREBASE_AUTH_DOMAIN` | `hamzaaaaa.vercel.app` | after step 2 |
| `VITE_AUTH_APPLE` / `_EMAIL` / `_PHONE` | `false` (optional) | only to hide a method |

Delete `VITE_FIREBASE_APP_CHECK_SITE_KEY` and `VITE_FIREBASE_APP_CHECK_DEBUG` (both are set to an invalid value).

## Accounts
- All data is keyed by user ID. Add more methods under **More → Sign-in methods** to keep one account.
- A phone number cannot be matched to an email: an existing user who first signs in by phone gets a new,
  empty account.

## Tests
`cd tests/firestore-rules && npm run test:auth` (Auth + Firestore emulators; needs Java).
Not covered: real Google/Apple redirect screens, reCAPTCHA, SMS and email delivery, real devices.
Check by hand: iPhone Safari, WhatsApp link, Android Chrome, desktop Chrome, Firefox, Safari —
sign in, reload (still signed in), sign out, sign in again and confirm your existing data.

## Install as an app
Android/desktop Chrome: "Install Book Genius app" button on the login page or the browser menu. iPhone: Safari → Share → Add to Home Screen. The installed iPhone app keeps its own sign-in (sign in once inside it). Google sign-in inside the installed iPhone app needs step 3 (redirect domain).

## Facebook

1. https://developers.facebook.com → My Apps → Create app (use case: authenticate users with Facebook Login). Copy the App ID and App Secret.
2. Firebase console → Authentication → Sign-in method → Facebook → enable, paste both, and copy the OAuth redirect URI shown there.
3. Meta app → Facebook Login → Settings → Valid OAuth Redirect URIs → paste that URI. Add the `email` permission to the use case.
4. Meta app → App settings → Basic: Privacy Policy URL `https://bookgeniusglobal.vercel.app/privacy.html`, data deletion URL `https://bookgeniusglobal.vercel.app/delete-account.html`, category, icon.
5. Publish the app (switch it to Live). Until then only the app's own admins and testers can sign in.
6. Deploy the Firestore rules: Facebook sign-ins are accepted without a verified email.
