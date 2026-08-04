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
import { startOAuthFlow, logout, isAuthenticated, getUserInfo, getAccessToken } from './auth.js'
import { syncAll, isOnline } from '../shared/sync.js'
import * as sheets from '../shared/sheets.js'
import * as db from './db.js'
import * as budgetStore from './budgets.js'
import { IPC } from '../shared/constants.js'
import { createDispatchers } from '../shared/dispatch.js'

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

async function buildAppMenu() {
  const budgetList = await budgetStore.listBudgets()
  const activeId   = sheets.getActiveSpreadsheetId()

  const budgetItems = budgetList.map(b => ({
    label: (b.id === activeId ? '✓  ' : '    ') + b.name,
    async click() {
      if (b.id === activeId) return
      sheets.setActiveSpreadsheetId(b.id)
      db.clearCache()
      await budgetStore.setLastActive(b.id)
      mainWindow?.webContents.send('menu:action', { type: 'openBudget', id: b.id })
      await buildAppMenu()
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
        {
          label: 'Manage Budgets…',
          click() { mainWindow?.webContents.send('menu:action', { type: 'manageBudgets' }) },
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
  const lastId = await budgetStore.getLastActiveId()
  if (lastId) sheets.setActiveSpreadsheetId(lastId)

  await buildAppMenu()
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

sheets.setAccessTokenProvider(getAccessToken)
const { dispatchSheetsCall, dispatchOffline } = createDispatchers({ sheets, db })

// ── IPC: Budget file management ───────────────────────────────

ipcMain.handle('budgets:list', async () => {
  try { return { ok: true, data: await budgetStore.listBudgets() } }
  catch (err) { return { ok: false, error: err.message } }
})

ipcMain.handle('budgets:setActive', async (_, { id }) => {
  try {
    sheets.setActiveSpreadsheetId(id)
    db.clearCache()
    await budgetStore.setLastActive(id)
    await buildAppMenu()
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
    await budgetStore.addBudget({ id, name: name.trim() })
    await buildAppMenu()
    return { ok: true, budget: { id, name: name.trim() } }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('budgets:remove', async (_, { id }) => {
  let driveDeleted = false
  let warning = null
  try {
    await sheets.deleteSpreadsheetFile(id)
    driveDeleted = true
  } catch (err) {
    warning = `Removed from the app, but couldn't delete the Google Sheet file itself (${err.message}). ` +
      `This usually means it was added before Drive permission was granted — delete it manually in Google Sheets if you want it fully gone.`
  }
  try {
    await budgetStore.removeBudget(id)
    if (sheets.getActiveSpreadsheetId() === id) sheets.setActiveSpreadsheetId(null)
    return { ok: true, driveDeleted, warning }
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
    await budgetStore.addBudget({ id, name })
    await buildAppMenu()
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
