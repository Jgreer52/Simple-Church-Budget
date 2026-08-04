// ============================================================
// SHARED CONSTANTS
// Used by both the main process and renderer.
// ============================================================

import {
  GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
  GOOGLE_ANDROID_CLIENT_ID,
} from './secrets.js';

export const GOOGLE_CLOUD = {
  PROJECT_ID: 'fcbc-budget-software',
  CLIENT_ID: GOOGLE_CLIENT_ID,
  CLIENT_SECRET: GOOGLE_CLIENT_SECRET,
  // Loopback redirect for desktop OAuth (RFC 8252)
  REDIRECT_URI: 'http://127.0.0.1',
  SCOPES: [
    'https://www.googleapis.com/auth/spreadsheets',
    // Narrow, per-file Drive scope — only grants access to spreadsheets this
    // app creates itself (via createSpreadsheet), just enough to let
    // deleteSpreadsheetFile() trash a budget's file when removed in-app.
    // Spreadsheets added via "Add Existing" before this scope existed are
    // NOT covered and must still be deleted manually in Google Sheets.
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
  ]
}

// Android OAuth — "Android" type OAuth 2.0 client in Google Cloud Console.
// Android clients have no client secret; they are identified by package name + SHA-1.
// Google assigns the redirect URI scheme automatically: com.googleusercontent.apps.{id-prefix}
function _androidRedirectUri(clientId) {
  if (!clientId || clientId.startsWith('YOUR_')) return ''
  const prefix = clientId.replace(/\.apps\.googleusercontent\.com$/, '')
  return `com.googleusercontent.apps.${prefix}:/oauth2redirect`
}
export const ANDROID_OAUTH = {
  CLIENT_ID:    GOOGLE_ANDROID_CLIENT_ID,
  REDIRECT_URI: _androidRedirectUri(GOOGLE_ANDROID_CLIENT_ID),
  // Duplicated (not re-exported from GOOGLE_CLOUD) so Android code never
  // needs to import GOOGLE_CLOUD, which carries the desktop client secret —
  // bundlers can't tree-shake individual object properties, so importing
  // GOOGLE_CLOUD at all would ship that secret inside the Android build.
  SCOPES: GOOGLE_CLOUD.SCOPES,
}

// Keytar service name — where tokens are stored in the OS keychain
export const KEYCHAIN_SERVICE = 'simple-church-budget'
export const KEYCHAIN_ACCOUNT = 'google-oauth-tokens'

// IPC channel names (main <-> renderer)
export const IPC = {
  // Auth
  AUTH_START:         'auth:start',
  AUTH_STATUS:        'auth:status',
  AUTH_LOGOUT:        'auth:logout',
  AUTH_GET_USER:      'auth:getUser',

  // Sync
  SYNC_NOW:           'sync:now',
  SYNC_STATUS:        'sync:status',

  // Sheets API (mirrors Apps Script function names exactly)
  SHEETS_CALL:        'sheets:call',

  // PDF export
  PRINT_TO_PDF:       'print:toPdf',

  // Budget file management
  BUDGET_LIST:        'budgets:list',
  BUDGET_SET_ACTIVE:  'budgets:setActive',
  BUDGET_CREATE:      'budgets:create',
  BUDGET_REMOVE:      'budgets:remove',

  // Offline queue
  QUEUE_FLUSH:        'queue:flush',

  // App
  APP_VERSION:        'app:version',
}

// Tab names — mirror TAB constants in code.gs
export const TAB = {
  TRANSACTIONS:  'Transactions',
  FUNDS:         'Funds',
  FUND_ALLOCATIONS: 'Fund Allocations',
  ACCOUNTS:      'Accounts',
  BANK_CONFIG:   'Bank Config',
  RECONCILIATION:'Reconciliation',
  REPORTS:       'Reports',
}

// Transaction column indices (1-based, mirrors TXN in code.gs)
export const TXN = {
  DATE:         1,
  DESCRIPTION:  2,
  CHECK:        3,
  AMOUNT:       4,
  CATEGORY:     5,
  CATEGORY_NAME:6,
  STATUS:       7,
  SPLIT_PART:   8,
  SOURCE_FILE:  9,
  IMPORTED_AT:  10,
  TXN_ID:       11,
  ACCOUNT:      12,
  N:            12,
}

export const STATUS = {
  NEEDS_REVIEW:  'Needs Review',
  CATEGORIZED:   'Categorized',
  SKIP:          'Skip',
}
