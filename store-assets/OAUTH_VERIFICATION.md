# Google OAuth — what changes when this app goes public

The app currently runs with the Google Cloud OAuth consent screen in
**Testing** mode (manually-added test users). Going public on the Play Store
requires two separate things in Google Cloud Console, independent of the Play
Console submission itself.

## 1. Publish the OAuth consent screen + verification

Project: `fcbc-budget-software` in [console.cloud.google.com](https://console.cloud.google.com).

- Go to **APIs & Services → OAuth consent screen**.
- The app requests `https://www.googleapis.com/auth/spreadsheets`, which
  Google classifies as a **sensitive scope**. Requesting a sensitive scope
  from more than 100 users, or moving out of Testing status, requires
  **verification**:
  - A working privacy policy URL (use `docs/privacy-policy.html` once hosted).
  - An accurate app name/logo on the consent screen.
  - Possibly a short demo video showing how the app uses the requested scopes
    (Google will tell you if one's needed after you submit).
- `drive.file` and `userinfo.email`/`userinfo.profile` are non-sensitive/
  recommended scopes and don't add extra verification burden on their own.
- Submit for verification from the consent screen page. This can take
  anywhere from a few days to a few weeks — **start this in parallel with the
  Play Console submission, not after it**, since Play Store review doesn't
  wait for it but real users signing in publicly will hit an "unverified app"
  warning screen until it's approved.

## 2. Register the Play App Signing certificate

This app now builds with a dedicated **upload keystore**
(`android/keystore/upload-keystore.jks`), separate from the debug keystore
your existing Android OAuth client was registered against.

Once Google Play re-signs your app with its own **Play App Signing** key
(automatic after your first production upload), API calls from the Play
Store-installed app will present a *third* SHA-1 fingerprint — different from
both your debug and upload keys. Google's OAuth server matches on
(package name, SHA-1) across all Android OAuth clients in the same GCP
project, so:

1. After your first upload, open **Play Console → your app → Setup → App
   integrity → App signing**, and copy the **SHA-1** under "App signing key
   certificate."
2. In Google Cloud Console, create a **new Android-type OAuth client**
   (`APIs & Services → Credentials → Create Credentials → OAuth client ID`),
   package name `com.franklincreek.simplebudget`, using that SHA-1.
3. Leave your existing debug-key client in place so local development builds
   keep working.

Skipping this step means sign-in will work in every build *except* the one
real users actually install from the Play Store.
