# Play Console — Store Listing Draft

Copy/paste starting points. Edit freely — these are drafts, not final copy.

## App details

**App name** (30 char max)
```
Simple Church Budget
```

**Short description** (80 char max)
```
Track church funds, categorize transactions, and reconcile — synced to Sheets
```
(78 chars)

**Full description** (4000 char max)
```
Simple Church Budget is a lightweight budgeting and bookkeeping tool built for
church treasurers. It uses a Google Sheet you already own as its data store —
there's no separate server and no separate account to manage.

FEATURES
• Import and categorize bank transactions
• Track multiple funds and accounts
• Reconcile against bank statements
• Split transactions across funds/categories
• Works offline — changes queue locally and sync automatically when you're
  back online
• Signs in with your existing Google account; your financial data stays in
  your own Google Sheet, under your own Google account

WHO IT'S FOR
Built for and used by Franklin Creek Baptist Church's treasurer team. Sharing
it publicly in case it's useful to other small churches managing their books
in Google Sheets.

PRIVACY
This app does not run its own server and does not collect, sell, or share
your data. See the privacy policy for details.
```

**App category**: Finance

**Contact details**: [website / email / phone — required fields in Play Console]

**Privacy policy URL**: [URL once docs/privacy-policy.html is hosted, e.g. via GitHub Pages]

---

## Data safety form (Play Console → App content → Data safety)

Based on what the app actually does (see `docs/privacy-policy.html`):

| Question | Answer |
|---|---|
| Does your app collect or share user data? | Yes |
| Data types collected | **Personal info**: Email address, Name. **Financial info**: none collected *by us* — the app writes financial data (transactions, amounts, categories) directly to the user's own Google Sheet via Google's APIs, not to any server we operate. Declare "Financial info" if Play Console's definitions require it for data the app *processes*, even if not collected server-side — check current Play Console wording before submitting. |
| Is data collected shared with third parties? | No (data goes only to Google APIs under the user's own account — this is the user acting through their own Google account, not a third-party share by you) |
| Is data encrypted in transit? | Yes (HTTPS to Google APIs) |
| Can users request data deletion? | Yes — describe as: user can revoke app access at myaccount.google.com and/or delete the Google Sheet; there is no separate server-side copy to delete |
| Is data collection required or optional? | Required (the app is non-functional without Google sign-in) |

## Content rating questionnaire

- Category: Finance / Utility, not a game
- No violence, sexual content, gambling, user-generated content, or in-app purchases
- No ads
- This should land in the lowest content rating tier across all rating boards (ESRB Everyone / PEGI 3 equivalent)

## Financial features declaration (Play Console → App content)

Play Console asks finance-category apps to declare specific features. This app:
- Is **not** a lending, crypto, or investment app
- **Does** handle financial transaction tracking/budgeting — declare "Personal finance management" if that option is offered, decline others (loans, crypto exchange, payment processing, etc.)

## Target audience

- Not directed at children. Recommend selecting the lowest applicable adult/general age target (13+ or 18+ per your church's preference) rather than any "designed for children" option — this avoids Play's stricter Families Policy requirements.

## Assets checklist

- [x] App icon (512x512): `store-assets/play-store-icon-512.png`
- [x] Feature graphic (1024x500): `store-assets/feature-graphic.png`
- [x] Phone screenshots (4, meets the 2-minimum): `store-assets/screenshots/`
      01-treasurer-console.png, 02-sign-in.png, 03-menu.png, 04-onboarding.png
- [ ] Optional: tablet screenshots if you want tablet listing support
