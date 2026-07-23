// ============================================================
// ANDROID API BRIDGE
// Implements the same window.api interface as preload.cjs +
// ipcMain handlers, but runs entirely in the WebView.
// Called from src/renderer/android-init.js before boot().
// ============================================================

import * as auth    from './auth.js'
import * as sync    from './sync.js'
import * as sheets  from './sheets.js'
import * as db      from './db.js'
import * as budgets from './budgets.js'

let _syncStatusListeners = []

function notifySyncStatus(msg) {
  for (const cb of _syncStatusListeners) cb(msg)
}

// ── Initialize (called once on app start) ─────────────────────

export async function initialize() {
  await db.openDatabase()

  const lastId = await budgets.getLastActiveId()
  if (lastId) sheets.setActiveSpreadsheetId(lastId)

  window.api = {

    // ── Auth ────────────────────────────────────────────────

    auth: {
      status: async () => {
        try {
          const authed = await auth.isAuthenticated()
          const user   = authed ? await auth.getUserInfo() : null
          const online = await sync.isOnline()
          return { authenticated: authed, user, online, pendingChanges: db.getPendingCount() }
        } catch {
          return { authenticated: false, user: null, online: false, pendingChanges: 0 }
        }
      },
      login: async () => {
        try {
          const result = await auth.startOAuthFlow()
          // Kick off background sync after sign-in
          sync.syncAll(msg => notifySyncStatus(msg))
            .then(r  => notifySyncStatus({ type: 'complete', ...r }))
            .catch(e => notifySyncStatus({ type: 'error', message: e.message }))
          return result  // { ok: true, user }
        } catch (err) {
          return { ok: false, error: err.message }
        }
      },
      logout: async () => {
        try { await auth.logout() } catch {}
        return { ok: true }
      },
      getUser: () => auth.getUserInfo(),
    },

    // ── Sync ────────────────────────────────────────────────

    sync: {
      now: async () => {
        if (!(await sync.isOnline())) return { ok: false, error: 'No internet connection.' }
        try {
          const result = await sync.syncAll(msg => notifySyncStatus(msg))
          notifySyncStatus({ type: 'complete', ...result })
          return { ok: true, ...result }
        } catch (err) {
          notifySyncStatus({ type: 'error', message: err.message })
          return { ok: false, error: err.message }
        }
      },
      onStatus: (cb) => {
        _syncStatusListeners.push(cb)
        return () => {
          _syncStatusListeners = _syncStatusListeners.filter(l => l !== cb)
        }
      },
    },

    // ── Sheets ──────────────────────────────────────────────
    //
    // getConsoleStatus is always served from the local DB cache (instant).
    // All other reads go online if available; writes queue offline.

    sheets: async (fn, ...args) => {
      if (fn === 'getConsoleStatus') {
        try { return await dispatchOffline(fn, args) }
        catch { /* fall through to online path */ }
      }

      const online = await sync.isOnline()
      if (online) {
        try {
          return { ok: true, data: await dispatchSheetsCall(fn, args) }
        } catch (err) {
          console.error('Sheets call failed:', fn, err.message)
          return { ok: false, error: err.message }
        }
      } else {
        try {
          return await dispatchOffline(fn, args)
        } catch (err) {
          return { ok: false, error: err.message }
        }
      }
    },

    // ── Menu actions (no native menu on Android — no-op) ────

    onMenuAction: (_cb) => () => {},

    // ── Budgets ─────────────────────────────────────────────

    budgets: {
      list: () => budgets.listBudgets(),

      setActive: async (id) => {
        try {
          sheets.setActiveSpreadsheetId(id)
          db.clearCache()
          await budgets.setLastActive(id)
          return { ok: true }
        } catch (err) {
          return { ok: false, error: err.message }
        }
      },

      create: async (name) => {
        try {
          const id = await sheets.createSpreadsheet(name.trim())
          sheets.setActiveSpreadsheetId(id)
          await sheets.initializeNewSpreadsheet()
          db.clearCache()
          await budgets.addBudget({ id, name: name.trim() })
          return { ok: true, budget: { id, name: name.trim() } }
        } catch (err) {
          return { ok: false, error: err.message }
        }
      },

      remove: async (id) => {
        try {
          await budgets.removeBudget(id)
          if (sheets.getActiveSpreadsheetId() === id) sheets.setActiveSpreadsheetId(null)
          return { ok: true }
        } catch (err) {
          return { ok: false, error: err.message }
        }
      },

      getActiveId: async () => ({ ok: true, data: sheets.getActiveSpreadsheetId() }),

      validate: async (id) => {
        try {
          const title = await sheets.validateSpreadsheetAccess(id)
          return { ok: true, title }
        } catch (err) {
          return { ok: false, error: err.message }
        }
      },

      addExisting: async ({ id, name }) => {
        try {
          sheets.setActiveSpreadsheetId(id)
          db.clearCache()
          await budgets.addBudget({ id, name })
          return { ok: true, budget: { id, name } }
        } catch (err) {
          return { ok: false, error: err.message }
        }
      },
    },

    // ── PDF / Print ──────────────────────────────────────────
    //
    // Opens Android's print dialog. User can save as PDF or print
    // wirelessly. The hidden iframe approach avoids navigating away.

    printToPdf: async (html, _filename) => {
      try {
        const iframe = document.createElement('iframe')
        iframe.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;'
        document.body.appendChild(iframe)
        iframe.contentDocument.open()
        iframe.contentDocument.write(html)
        iframe.contentDocument.close()
        // Small delay lets the iframe render before the print dialog opens
        await new Promise(r => setTimeout(r, 400))
        iframe.contentWindow.print()
        setTimeout(() => document.body.removeChild(iframe), 2000)
        return { ok: true }
      } catch (err) {
        return { ok: false, error: err.message }
      }
    },
  }

  // Background sync on startup (same as desktop)
  sync.isOnline().then(online => {
    if (online && sheets.getActiveSpreadsheetId()) {
      auth.isAuthenticated().then(authed => {
        if (!authed) return
        sync.syncAll(msg => notifySyncStatus({ type: 'progress', ...msg }))
          .then(r  => notifySyncStatus({ type: 'complete', ...r }))
          .catch(e => notifySyncStatus({ type: 'error', message: e.message }))
      })
    }
  })
}

// ── Sheets call dispatcher ────────────────────────────────────
// Mirrors dispatchSheetsCall in src/main/main.js.

async function dispatchSheetsCall(fn, args) {
  const map = {
    consoleCheckSetupNeeded:          () => sheets.consoleCheckSetupNeeded(),
    getConsoleStatus:                 () => sheets.getConsoleStatus(),
    getStatusSummary:                 () => sheets.getStatusSummary(),
    consoleRecalculateAll:            () => sheets.consoleRecalculateAll(),
    consoleFirstTimeSetup:            () => sheets.consoleFirstTimeSetup(),
    consoleApplyColorCoding:          () => sheets.consoleApplyColorCoding(),
    consoleFormatSpreadsheet:         () => sheets.consoleFormatSpreadsheet(),
    consoleShowAllTabs:               () => sheets.consoleShowAllTabs(),
    consoleHideUtilityTabs:           () => sheets.consoleHideUtilityTabs(),
    consoleSetGoLiveMonth:            () => sheets.consoleSetGoLiveMonth(...args),
    consoleValidateRules:             () => sheets.consoleValidateRules(),
    consoleGetSettingsState:          () => sheets.consoleGetSettingsState(),
    consoleRefreshReadme:             () => sheets.consoleRefreshReadme(),
    showImportSidebar:                () => sheets.showImportSidebar(),
    showReviewSidebar:                () => sheets.showReviewSidebar(),
    getCategoryOptions:               () => sheets.getCategoryOptions(),
    consoleGetCategoryList:           () => sheets.consoleGetCategoryList(),
    getBankConfig:                    () => sheets.getBankConfig(),
    saveBankConfig:                   () => sheets.saveBankConfig(...args),
    consoleAddTransaction:            () => sheets.consoleAddTransaction(...args),
    consoleFindTransactions:          () => sheets.consoleFindTransactions(...args),
    consoleGetTransaction:            () => sheets.consoleGetTransaction(...args),
    consoleUpdateTransaction:         () => sheets.consoleUpdateTransaction(...args),
    consoleDeleteTransaction:         () => sheets.consoleDeleteTransaction(...args),
    findTransactions:                 () => sheets.findTransactions(...args),
    getTransactionByRow:              () => sheets.getTransactionByRow(...args),
    saveEditTransaction:              () => sheets.saveEditTransaction(...args),
    deleteTransaction:                () => sheets.deleteTransaction(...args),
    addTransaction:                   () => sheets.addTransaction(...args),
    consoleGetReviewItems:            () => sheets.consoleGetReviewItems(),
    consoleGetReviewQueue:            () => sheets.consoleGetReviewQueue(),
    getReviewQueue:                   () => sheets.getReviewQueue(),
    getIncomeReviewQueue:             () => sheets.getIncomeReviewQueue(),
    saveReviewDecision:               () => sheets.saveReviewDecision(...args),
    consoleScanCsvForPeriods:         () => sheets.consoleScanCsvForPeriods(...args),
    consoleImportCsv:                 () => sheets.consoleImportCsv(...args),
    importTransactions:               () => sheets.importTransactions(...args),
    getSplitTarget:                   () => sheets.getSplitTarget(...args),
    saveSplit:                        () => sheets.saveSplit(...args),
    showSplitDialog:                  () => ({ ok: true }),
    showTreasurerConsole:             () => ({ ok: true }),
    consoleListFundsWithBalances:     () => sheets.consoleListFundsWithBalances(),
    consoleSaveFund:                  () => sheets.consoleSaveFund(...args),
    getFundList:                      () => sheets.getFundList(),
    saveFund:                         () => sheets.saveFund(...args),
    deleteFund:                       () => sheets.deleteFund(...args),
    consoleGetFundTypeAccountMatrix:  () => sheets.consoleGetFundTypeAccountMatrix(),
    consoleRecordTransfer:            () => sheets.consoleRecordTransfer(...args),
    consoleListAccounts:              () => sheets.consoleListAccounts(),
    consoleSaveAccount:               () => sheets.consoleSaveAccount(...args),
    consoleDeleteAccount:             () => sheets.consoleDeleteAccount(...args),
    getAccountList:                   () => sheets.getAccountList(),
    saveAccount:                      () => sheets.saveAccount(...args),
    consoleListReconciliations:       () => sheets.consoleListReconciliations(),
    consoleCalculatedCheckingBalance: () => sheets.consoleCalculatedCheckingBalance(...args),
    consoleSaveReconciliation:        () => sheets.consoleSaveReconciliation(...args),
    getReconciliationList:            () => sheets.getReconciliationList(),
    saveReconciliation:               () => sheets.saveReconciliation(...args),
    consoleBudgetGetStructure:        () => sheets.consoleBudgetGetStructure(...args),
    consoleBudgetListYears:           () => sheets.consoleBudgetListYears(),
    consoleListYears:                 () => sheets.consoleListYears(),
    consoleBudgetAddCategory:         () => sheets.consoleBudgetAddCategory(...args),
    consoleBudgetAddLineItem:         () => sheets.consoleBudgetAddLineItem(...args),
    consoleBudgetDeleteItem:          () => sheets.consoleBudgetDeleteItem(...args),
    consoleBudgetSetupNew:            () => sheets.consoleBudgetSetupNew(...args),
    consoleBudgetSuggestCategoryCode: () => sheets.consoleBudgetSuggestCategoryCode(...args),
    consoleBudgetSuggestLineCode:     () => sheets.consoleBudgetSuggestLineCode(...args),
    consoleBudgetUpdateItem:          () => sheets.consoleBudgetUpdateItem(...args),
    consoleBudgetGetViewData:         () => sheets.consoleBudgetGetViewData(...args),
    consoleGenerateReport:            () => sheets.consoleGenerateReport(...args),
    consoleGenerateYtdReport:         () => sheets.consoleGenerateYtdReport(...args),
  }
  if (!map[fn]) throw new Error(`Unknown function: ${fn}`)
  return map[fn]()
}

// ── Offline dispatcher ────────────────────────────────────────
// Mirrors dispatchOffline in src/main/main.js.

async function dispatchOffline(fn, args) {
  const reads = {
    getReviewQueue:          () => db.getCachedReviewQueue(),
    getIncomeReviewQueue:    () => db.getCachedReviewQueue().filter(r => r.amount < 0),
    findTransactions:        () => db.getCachedTransactions(args[0] || {}),
    getFundList:             () => db.getCachedFunds(),
    getAccountList:          () => db.getCachedAccounts(),
    getStatusSummary:        () => db.getStatusSummaryFromCache(),
    consoleCheckSetupNeeded: () => ({ setupNeeded: false, hasYearTabs: true, yearTabs: [] }),
    getConsoleStatus: () => ({
      ...db.getStatusSummaryFromCache(),
      currentYear:       new Date().getFullYear(),
      currentMonthIndex: new Date().getMonth() + 1,
      currentMonthName:  ['January','February','March','April','May','June',
        'July','August','September','October','November','December'][new Date().getMonth()],
    }),
  }
  if (reads[fn]) return { ok: true, data: reads[fn]() }

  const writes = [
    'saveReviewDecision',
    'saveEditTransaction', 'deleteTransaction', 'addTransaction',
    'consoleAddTransaction', 'consoleUpdateTransaction', 'consoleDeleteTransaction',
    'importTransactions', 'consoleImportCsv',
    'saveSplit',
    'saveReconciliation', 'consoleSaveReconciliation',
    'saveFund', 'deleteFund', 'consoleSaveFund',
    'saveAccount', 'consoleSaveAccount', 'consoleDeleteAccount',
    'consoleBudgetSetupNew', 'consoleBudgetAddCategory', 'consoleBudgetAddLineItem',
    'consoleBudgetUpdateItem', 'consoleBudgetDeleteItem',
    'consoleRecordTransfer',
  ]
  if (writes.includes(fn)) {
    db.enqueueChange(fn, { args })
    return { ok: true, data: { queued: true }, offline: true }
  }

  return { ok: false, error: `"${fn}" not available offline.` }
}
