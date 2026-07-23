// ============================================================
// ELECTRON MAIN PROCESS
// Runs directly from src/ — no Vite bundling of main process.
// Dev mode: loads http://localhost:5175 (Vite dev server)
// Prod mode: loads dist/index.html (built by vite build)
// ============================================================

import { app, BrowserWindow, ipcMain, dialog, Menu } from 'electron'
import path from 'path'
import { fileURLToPath } from 'url'
import fs from 'fs'
import os from 'os'

import { openDatabase, getPendingCount } from './db.js'
import { startOAuthFlow, logout, isAuthenticated, getUserInfo } from './auth.js'
import { syncAll, isOnline } from './sync.js'
import * as sheets from './sheets.js'
import * as db from './db.js'
import * as budgetStore from './budgets.js'
import { IPC } from '../shared/constants.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// ── Dev vs prod URL detection ─────────────────────────────────
// In dev: Vite serves the renderer at localhost:5175.
// In prod: we load the built dist/index.html file.
// We detect dev by checking the NODE_ENV or by a simple port check.

const DEV_URL  = 'http://localhost:5175'
const isDev    = process.env.NODE_ENV !== 'production'

// ── Single instance lock ──────────────────────────────────────

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) { app.quit() }

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

// ── Window ────────────────────────────────────────────────────

let mainWindow = null

async function createWindow() {
  mainWindow = new BrowserWindow({
    width:     1100,
    height:    780,
    minWidth:  800,
    minHeight: 600,
    title:     'Simple Church Budget',
    show:      false,
    backgroundColor: '#1a1a2e',
    webPreferences: {
      preload:          path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration:  false,
      sandbox:          false,
    },
  })

  mainWindow.once('ready-to-show', () => mainWindow.show())
  mainWindow.on('closed', () => { mainWindow = null })

  if (!app.isPackaged && await isDevServerRunning()) {
    console.log('Loading dev server:', DEV_URL)
    await mainWindow.loadURL(DEV_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    const prodPath = path.join(app.getAppPath(), 'dist/index.html')
    console.log('Loading production build:', prodPath)
    await mainWindow.loadFile(prodPath)
  }
}

async function isDevServerRunning() {
  try {
    const res = await fetch(DEV_URL, { signal: AbortSignal.timeout(1000) })
    return res.ok || res.status < 500
  } catch {
    return false
  }
}

// ── Application menu ──────────────────────────────────────────

function buildAppMenu() {
  const budgetList = budgetStore.listBudgets()
  const activeId   = sheets.getActiveSpreadsheetId()

  const budgetItems = budgetList.map(b => ({
    label: (b.id === activeId ? '✓  ' : '    ') + b.name,
    click() {
      if (b.id === activeId) return
      sheets.setActiveSpreadsheetId(b.id)
      db.clearCache()
      budgetStore.setLastActive(b.id)
      mainWindow?.webContents.send('menu:action', { type: 'openBudget', id: b.id })
      buildAppMenu()
    },
  }))

  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'New Budget…',
          accelerator: 'CmdOrCtrl+N',
          click() { mainWindow?.webContents.send('menu:action', { type: 'newBudget' }) },
        },
        {
          label: 'Open from Google Drive URL…',
          accelerator: 'CmdOrCtrl+O',
          click() { mainWindow?.webContents.send('menu:action', { type: 'addExisting' }) },
        },
        ...(budgetList.length ? [
          { type: 'separator' },
          { label: 'Switch Budget', enabled: false },
          ...budgetItems,
        ] : []),
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ── App lifecycle ─────────────────────────────────────────────

app.whenReady().then(async () => {
  try { await openDatabase() }
  catch (err) { console.error('DB open failed:', err.message) }

  // Restore the last-used budget so sync and any early IPC calls have an active sheet.
  const lastId = budgetStore.getLastActiveId()
  if (lastId) sheets.setActiveSpreadsheetId(lastId)

  buildAppMenu()
  await createWindow()

  try {
    const [online, authed] = await Promise.all([isOnline(), isAuthenticated()])
    if (online && authed && sheets.getActiveSpreadsheetId()) {
      syncAll(p => mainWindow?.webContents.send(IPC.SYNC_STATUS, { type: 'progress', ...p }))
        .then(r  => mainWindow?.webContents.send(IPC.SYNC_STATUS, { type: 'complete', ...r }))
        .catch(e => mainWindow?.webContents.send(IPC.SYNC_STATUS, { type: 'error', message: e.message }))
    }
  } catch (err) { console.error('Startup sync check failed:', err.message) }
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('activate', () => { if (!mainWindow) createWindow() })

// ── IPC: Auth ─────────────────────────────────────────────────

ipcMain.handle(IPC.AUTH_STATUS, async () => {
  try {
    const authed = await isAuthenticated()
    const user   = authed ? await getUserInfo() : null
    const online = await isOnline()
    return { authenticated: authed, user, online, pendingChanges: getPendingCount() }
  } catch (err) {
    return { authenticated: false, user: null, online: false, pendingChanges: 0 }
  }
})

ipcMain.handle(IPC.AUTH_START, async () => {
  try {
    const user = await startOAuthFlow()
    setTimeout(() => {
      syncAll(p => mainWindow?.webContents.send(IPC.SYNC_STATUS, { type: 'progress', ...p }))
        .then(r  => mainWindow?.webContents.send(IPC.SYNC_STATUS, { type: 'complete', ...r }))
        .catch(e => mainWindow?.webContents.send(IPC.SYNC_STATUS, { type: 'error', message: e.message }))
    }, 500)
    return { ok: true, user }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle(IPC.AUTH_LOGOUT, async () => {
  try { await logout() } catch {}
  return { ok: true }
})

ipcMain.handle(IPC.AUTH_GET_USER, async () => {
  try { return getUserInfo() } catch { return null }
})

// ── IPC: Sync ─────────────────────────────────────────────────

ipcMain.handle(IPC.SYNC_NOW, async () => {
  if (!(await isOnline())) return { ok: false, error: 'No internet connection.' }
  try {
    const result = await syncAll(p => mainWindow?.webContents.send(IPC.SYNC_STATUS, { type: 'progress', ...p }))
    return { ok: true, ...result }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// ── IPC: Sheets API ───────────────────────────────────────────

ipcMain.handle(IPC.SHEETS_CALL, async (_, { fn, args }) => {
  // Status is always served from the local DB cache (instant). The cache is
  // kept up-to-date by syncAll(), so there's no need to hit the Sheets API
  // on every home-screen visit — doing so adds 3-10s of latency.
  if (fn === 'getConsoleStatus') {
    try { return await dispatchOffline(fn, args) }
    catch (err) { /* fall through to online path if cache read fails */ }
  }

  const online = await isOnline()
  if (online) {
    // Online: call Sheets directly. Return the real error — never silently
    // fall back to offline, which would hide the actual problem.
    try {
      return { ok: true, data: await dispatchSheetsCall(fn, args) }
    } catch (err) {
      console.error('Sheets call failed:', fn, err.message)
      return { ok: false, error: err.message }
    }
  } else {
    // Offline: serve from cache or queue the write.
    try {
      return await dispatchOffline(fn, args)
    } catch (err) {
      return { ok: false, error: err.message }
    }
  }
})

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

// ── IPC: Budget file management ───────────────────────────────

ipcMain.handle('budgets:list', async () => {
  try { return { ok: true, data: budgetStore.listBudgets() } }
  catch (err) { return { ok: false, error: err.message } }
})

ipcMain.handle('budgets:setActive', async (_, { id }) => {
  try {
    sheets.setActiveSpreadsheetId(id)
    db.clearCache()
    budgetStore.setLastActive(id)
    buildAppMenu()
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('budgets:create', async (_, { name }) => {
  try {
    const id = await sheets.createSpreadsheet(name.trim())
    sheets.setActiveSpreadsheetId(id)
    await sheets.initializeNewSpreadsheet()
    db.clearCache()
    budgetStore.addBudget({ id, name: name.trim() })
    buildAppMenu()
    return { ok: true, budget: { id, name: name.trim() } }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('budgets:remove', async (_, { id }) => {
  try {
    budgetStore.removeBudget(id)
    if (sheets.getActiveSpreadsheetId() === id) sheets.setActiveSpreadsheetId(null)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('budgets:getActiveId', async () => {
  return { ok: true, data: sheets.getActiveSpreadsheetId() }
})

ipcMain.handle('budgets:validate', async (_, { id }) => {
  try {
    const title = await sheets.validateSpreadsheetAccess(id)
    return { ok: true, title }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('budgets:addExisting', async (_, { id, name }) => {
  try {
    sheets.setActiveSpreadsheetId(id)
    db.clearCache()
    budgetStore.addBudget({ id, name })
    buildAppMenu()
    return { ok: true, budget: { id, name } }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// ── IPC: PDF Export ───────────────────────────────────────────

ipcMain.handle(IPC.PRINT_TO_PDF, async (_, { html, filename }) => {
  const tmpPath = path.join(os.tmpdir(), `scb-report-${Date.now()}.html`)
  try {
    await fs.promises.writeFile(tmpPath, html, 'utf8')

    const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } })
    await win.loadFile(tmpPath)

    const pdfBuffer = await win.webContents.printToPDF({
      printBackground: true,
      pageSize:        'Letter',
      margins:         { marginType: 'custom', top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 },
    })
    win.close()

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title:       'Save Report as PDF',
      defaultPath: filename + '.pdf',
      filters:     [{ name: 'PDF Files', extensions: ['pdf'] }],
    })

    if (canceled || !filePath) return { ok: false, canceled: true }

    await fs.promises.writeFile(filePath, pdfBuffer)
    return { ok: true, filePath }
  } catch (err) {
    return { ok: false, error: err.message }
  } finally {
    fs.promises.unlink(tmpPath).catch(() => {})
  }
})
