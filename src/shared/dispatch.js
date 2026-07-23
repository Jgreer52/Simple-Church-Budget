// Shared IPC dispatch logic used by both the Electron main process
// (src/main/main.js) and the Android WebView bridge (src/android/api.js).
// createDispatchers({ sheets, db }) closes over each platform's own
// sheets.js/db.js modules so call sites in main.js/api.js stay unchanged.

export function createDispatchers({ sheets, db }) {
  async function dispatchSheetsCall(fn, args) {
    const map = {
      // Status / setup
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
      // Categories
      getCategoryOptions:               () => sheets.getCategoryOptions(),
      consoleGetCategoryList:           () => sheets.consoleGetCategoryList(),
      getBankConfig:                    () => sheets.getBankConfig(),
      saveBankConfig:                   () => sheets.saveBankConfig(...args),
      // Transactions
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
      // Review
      consoleGetReviewItems:            () => sheets.consoleGetReviewItems(),
      consoleGetReviewQueue:            () => sheets.consoleGetReviewQueue(),
      getReviewQueue:                   () => sheets.getReviewQueue(),
      getIncomeReviewQueue:             () => sheets.getIncomeReviewQueue(),
      saveReviewDecision:               () => sheets.saveReviewDecision(...args),
      // Import
      consoleScanCsvForPeriods:         () => sheets.consoleScanCsvForPeriods(...args),
      consoleImportCsv:                 () => sheets.consoleImportCsv(...args),
      importTransactions:               () => sheets.importTransactions(...args),
      // Split — normally intercepted by the renderer shim before this IPC call
      // is ever made.  The shim renders SplitDialog.html inline as a modal
      // overlay.  This entry is a safe fallback in case the shim misses it.
      getSplitTarget:                   () => sheets.getSplitTarget(...args),
      saveSplit:                        () => sheets.saveSplit(...args),
      showSplitDialog:                  () => ({ ok: true }),
      showTreasurerConsole:             () => ({ ok: true }),
      // Funds
      consoleListFundsWithBalances:     () => sheets.consoleListFundsWithBalances(),
      consoleSaveFund:                  () => sheets.consoleSaveFund(...args),
      getFundList:                      () => sheets.getFundList(),
      saveFund:                         () => sheets.saveFund(...args),
      deleteFund:                       () => sheets.deleteFund(...args),
      consoleGetFundTypeAccountMatrix:  () => sheets.consoleGetFundTypeAccountMatrix(),
      consoleRecordTransfer:            () => sheets.consoleRecordTransfer(...args),
      // Accounts
      consoleListAccounts:              () => sheets.consoleListAccounts(),
      consoleSaveAccount:               () => sheets.consoleSaveAccount(...args),
      consoleDeleteAccount:             () => sheets.consoleDeleteAccount(...args),
      getAccountList:                   () => sheets.getAccountList(),
      saveAccount:                      () => sheets.saveAccount(...args),
      // Reconciliation
      consoleListReconciliations:           () => sheets.consoleListReconciliations(),
      consoleCalculatedCheckingBalance:     () => sheets.consoleCalculatedCheckingBalance(...args),
      consoleSaveReconciliation:            () => sheets.consoleSaveReconciliation(...args),
      getReconciliationList:                () => sheets.getReconciliationList(),
      saveReconciliation:                   () => sheets.saveReconciliation(...args),
      // Budget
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
      // Report
      consoleGenerateReport:            () => sheets.consoleGenerateReport(...args),
      consoleGenerateYtdReport:         () => sheets.consoleGenerateYtdReport(...args),
    }
    if (!map[fn]) throw new Error(`Unknown function: ${fn}`)
    return map[fn]()
  }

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

  return { dispatchSheetsCall, dispatchOffline }
}
