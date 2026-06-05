# Simple Church Budget — Desktop App

Electron desktop app for Franklin Creek Baptist Church.  
Syncs live with Google Sheets. Works offline. Auto-syncs on reconnect.

## Dependencies — no compilation required

All dependencies are pure JavaScript:
- **sql.js** — SQLite compiled to WebAssembly (no C++ build tools needed)
- **electron-store** — simple encrypted config storage
- No `better-sqlite3`, no `keytar`, no Visual Studio required

Token storage uses **Electron safeStorage** (Windows DPAPI) — built into Electron itself.

---

## Setup

### Step 1: Fill in your Google Cloud credentials

Open `src/shared/constants.js` and replace:
```js
CLIENT_ID:     'YOUR_CLIENT_ID.apps.googleusercontent.com',
CLIENT_SECRET: 'YOUR_CLIENT_SECRET',
```

### How to get those values (5 minutes):
1. Go to [console.cloud.google.com](https://console.cloud.google.com)
2. Select project **fcbc-budget-software** (or create it)
3. APIs & Services → Library → search **Google Sheets API** → Enable
4. APIs & Services → Credentials → **Create Credentials** → **OAuth client ID**
   - Application type: **Desktop app**
   - Name: `Simple Church Budget`
   - Click Create → note the Client ID and Client Secret
5. APIs & Services → **OAuth consent screen**
   - Add your email (and any staff emails) as **Test users**

### Step 2: Add Console.html

Copy your `Console.html` (from the Google Apps Script project) into:
```
src/renderer/Console.html
```

### Step 3: Install and run

```bash
npm install       # should complete without errors now
npm start         # opens the app in dev mode
```

### Step 4: Build Windows installer

```bash
npm run dist
```
Produces a `.exe` installer in the `dist/` folder.

---

## Distributing to staff

1. Build the installer: `npm run dist`
2. Share the `.exe` with staff
3. They run the installer, click "Sign in with Google"
4. Their browser opens, they sign in, tab says "Signed in successfully!"
5. App syncs and opens

**Note:** Add each staff member's Google email as a Test User in your OAuth consent screen before they try to log in, or publish the app to Production (requires a privacy policy URL).

---

## Offline behavior

| Action | Online | Offline |
|--------|--------|---------|
| View transactions / queue | Live from Sheets | SQLite cache |
| Categorize / edit / add | Writes to Sheets | Queued locally |
| Import CSV | Writes to Sheets | Queued locally |
| Reconcile | Writes to Sheets | Queued locally |

Pending offline writes flush automatically on next app open when WiFi is present.

---

## File structure

```
src/
  main/
    main.js       ← Electron main process + IPC handlers
    preload.js    ← Context bridge (window.api.*)
    auth.js       ← OAuth 2.0 PKCE + Electron safeStorage
    sheets.js     ← Google Sheets REST API (replaces Apps Script)
    db.js         ← sql.js SQLite cache + offline write queue
    sync.js       ← Sync engine
  renderer/
    index.html    ← Entry point
    app.js        ← Login screen + Console loader + google.script.run shim
    app.css       ← Desktop chrome styles
    Console.html  ← ← ← COPY YOUR SIDEBAR HERE
  shared/
    constants.js  ← Credentials + shared constants (edit this first)
```
