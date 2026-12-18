# Book Genius iPhone app

A small Capacitor shell that opens https://bookgeniusglobal.com inside the iPhone app. It lives in its own folder so the
website and the Android app are not affected.

- Google and Apple sign-in use the phone's own sign-in (Capacitor Firebase Authentication plugin); Facebook is left out on iPhone for now.
- No prices or payment steps are shown (same rule as the Play app, see `src/lib/appMode.ts`).
- Built in the cloud with Codemagic (`codemagic.yaml` in the repo root) and sent to TestFlight. No Mac is needed.
- `GoogleService-Info.plist` is the public Firebase app config for `com.bookgeniusglobal.app` (it holds no secrets).
