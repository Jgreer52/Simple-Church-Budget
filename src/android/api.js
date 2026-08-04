// ============================================================
// ANDROID API BRIDGE
// Implements the same window.api interface as preload.cjs +
// ipcMain handlers, but runs entirely in the WebView.
// Called from src/renderer/android-init.js before boot().
// ============================================================

import * as auth    from './auth.js'
import * as sync    from '../shared/sync.js'
import * as sheets  from '../shared/sheets.js'
import * as db      from './db.js'
import * as budgets from './budgets.js'
import { createDispatchers } from '../shared/dispatch.js'

sheets.setAccessTokenProvider(auth.getAccessToken)
const { dispatchSheetsCall, dispatchOffline } = createDispatchers({ sheets, db })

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
          await budgets.removeBudget(id)
          if (sheets.getActiveSpreadsheetId() === id) sheets.setActiveSpreadsheetId(null)
          return { ok: true, driveDeleted, warning }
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

// ── Sheets/offline dispatchers ──────────────────────────────────
// See src/shared/dispatch.js.
