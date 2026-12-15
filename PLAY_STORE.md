# Google Play launch

The Android app is this website in a Trusted Web Activity (no second code base). Package name: **app.vercel.hisabpro_global.twa**
(it is in `src/lib/androidApp.ts`; once published it can never change).

## What the code already does
- Inside the app (opened with referrer `android-app://app.vercel.hisabpro_global.twa`) the price, "Buy" and payment steps are hidden and
  "Buy Subscription" becomes "About Us". The website is unchanged. Google Play does not allow selling a subscription inside
  the app with another payment method.
- Manifest, icons, privacy page (`/privacy.html`) and account deletion page (`/delete-account.html`) exist.

## Steps for the owner
1. Google Play Console account (one-time USD 25). A new personal account must run a closed test with 12 testers for 14 days
   before it can publish. A business (organisation) account does not have that rule.
2. Build the app at https://www.pwabuilder.com with the site address. Package ID `app.vercel.hisabpro_global.twa`, start URL `/`,
   let Play manage the signing key. Download the package, keep the signing key file and its passwords safe.
3. Put the SHA-256 fingerprint of the signing key (Play Console > App integrity) in `public/.well-known/assetlinks.json`:
   ```json
   [{"relation":["delegate_permission/common.handle_all_urls"],
     "target":{"namespace":"android_app","package_name":"app.vercel.hisabpro_global.twa",
               "sha256_cert_fingerprints":["AA:BB:...:FF"]}}]
   ```
   Without it the app shows a browser address bar.
4. Store listing: icon 512x512, feature graphic 1024x500, at least 2 phone screenshots, short and long description,
   category Business (or Finance), contact email, privacy policy `https://hisabpro-global.vercel.app/privacy.html`.
5. App content forms: Data safety (collects name, email, phone, financial info the user enters; encrypted in transit; user can
   request deletion), account deletion URL `https://hisabpro-global.vercel.app/delete-account.html`, target audience 18+,
   ads: none, "app access": give a test account.
6. Test on a real Android phone: sign in with Google, Facebook, email; check that no price or payment text shows.
