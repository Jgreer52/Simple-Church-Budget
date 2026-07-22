// Copy this file to secrets.js and fill in your credentials from Google Cloud Console.
// secrets.js is gitignored — never commit the real values.

// Desktop (Windows/Mac) — "Desktop app" OAuth 2.0 client
export const GOOGLE_CLIENT_ID = 'YOUR_CLIENT_ID_HERE.apps.googleusercontent.com';
export const GOOGLE_CLIENT_SECRET = 'YOUR_CLIENT_SECRET_HERE';

// Android — "Android" type OAuth 2.0 client (NOT Web application).
// Create it in Google Cloud Console → APIs & Services → Credentials.
// Requires: Package name = com.franklincreek.simplebudget
//           SHA-1 fingerprint = (from your signing keystore — see README)
// Android clients have NO client secret.
export const GOOGLE_ANDROID_CLIENT_ID = 'YOUR_ANDROID_CLIENT_ID_HERE.apps.googleusercontent.com';
