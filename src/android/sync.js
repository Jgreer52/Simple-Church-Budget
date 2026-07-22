// ============================================================
// SYNC ENGINE
// ============================================================
// syncFromSheets()  — pull all Sheets data → SQLite cache
// flushQueue()      — push pending offline writes → Sheets
// syncAll()         — flushQueue() then syncFromSheets()
// isOnline()        — lightweight connectivity check
// ============================================================

import { getDb, cacheTransactions, cacheFunds, cacheAccounts, cacheFundAllocations,
         cacheRules, cacheReconciliation, setMeta, getMeta,
         getPendingChanges, deletePendingChange, markPendingChangeError } from './db.js'
import * as sheets from './sheets.js'
import { TAB, TXN } from '../shared/constants.js'

// ── Connectivity check ────────────────────────────────────────
// Result is cached for 30s and de-duplicated so concurrent IPC calls
// don't each make a separate network round-trip.

let _onlinePromise = null
let _onlineCacheTime = 0
const ONLINE_CACHE_TTL = 30_000

export async function isOnline() {
  if (_onlinePromise && Date.now() - _onlineCacheTime < ONLINE_CACHE_TTL) {
    return _onlinePromise
  }
  _onlineCacheTime = Date.now()
  _onlinePromise = (async () => {
    try {
      // no-cors: generate_204 sends no Access-Control-Allow-Origin header, so a
      // normal cors-mode fetch always throws from a WebView origin. We only need
      // to know the request completed, not read the (opaque) response.
      await fetch('https://www.googleapis.com/generate_204', {
        method: 'HEAD',
        mode: 'no-cors',
        signal: AbortSignal.timeout(3000)
      })
      return true
    } catch {
      return false
    }
  })()
  return _onlinePromise
}

// ── Pull: Sheets → SQLite ─────────────────────────────────────

export async function syncFromSheets(onProgress) {
  const progress = onProgress || (() => {})

  progress({ step: 'transactions', pct: 10 })
  await syncTransactions()

  progress({ step: 'funds', pct: 40 })
  await syncFunds()

  progress({ step: 'accounts', pct: 55 })
  await syncAccounts()

  progress({ step: 'fundAllocations', pct: 60 })
  await syncFundAllocations()

  progress({ step: 'rules', pct: 70 })
  await syncRules()

  progress({ step: 'reconciliation', pct: 85 })
  await syncReconciliation()

  setMeta('last_sync', Date.now().toString())
  progress({ step: 'done', pct: 100 })

  return { ok: true, syncedAt: Date.now() }
}

async function syncTransactions() {
  const rows = await sheets.readAllTransactions()
  const mapped = rows.map((r, i) => ({
    sheet_row:    i + 2,
    txn_id:       String(r[TXN.TXN_ID - 1] || ''),
    date:         String(r[TXN.DATE - 1] || ''),
    description:  String(r[TXN.DESCRIPTION - 1] || ''),
    check_num:    String(r[TXN.CHECK - 1] || ''),
    amount:       Number(r[TXN.AMOUNT - 1]) || 0,
    category:     String(r[TXN.CATEGORY - 1] || ''),
    category_name:String(r[TXN.CATEGORY_NAME - 1] || ''),
    status:       String(r[TXN.STATUS - 1] || ''),
    split_part:   Number(r[TXN.SPLIT_PART - 1]) || 0,
    source_file:  String(r[TXN.SOURCE_FILE - 1] || ''),
    imported_at:  String(r[TXN.IMPORTED_AT - 1] || ''),
    account:      String(r[TXN.ACCOUNT - 1] || '').trim() || 'CHECKING',
  }))
  cacheTransactions(mapped)
}

async function syncFunds() {
  const funds = await sheets.getFundList()
  // starting_balance/account are legacy SQLite columns from the single-account
  // era — real per-account data now lives in fund_allocations (syncFundAllocations).
  cacheFunds(funds.map((f, i) => ({
    sheet_row:        i + 2,
    code:             f.code,
    name:             f.name,
    type:             f.type,
    starting_balance: 0,
    account:          '',
  })))
}

async function syncAccounts() {
  const accounts = await sheets.getAccountList()
  cacheAccounts(accounts.map(a => ({
    sheet_row: a.sheetRow,
    code:      a.code,
    name:      a.name,
    type:      a.type,
    notes:     a.notes,
  })))
}

async function syncFundAllocations() {
  const allocations = await sheets.getAllFundAllocations()
  cacheFundAllocations(allocations.map(a => ({
    fund_code:        a.fundCode,
    account_code:     a.accountCode,
    starting_balance: a.startingBalance,
  })))
}

async function syncRules() {
  const rules = await sheets.getRules()
  cacheRules(rules.map(r => ({
    pattern:   r.pattern,
    category:  r.category,
    notes:     r.notes,
    last_used: r.lastUsed,
    valid:     r.valid,
  })))
}

async function syncReconciliation() {
  const rows = await sheets.getReconciliationList()
  cacheReconciliation(rows.map(r => ({
    year_month: r.yearMonth,
    date:       r.date,
    balance:    r.balance,
    notes:      r.notes,
  })))
}

// ── Flush: offline queue → Sheets ────────────────────────────

export async function flushQueue(onProgress) {
  const pending = getPendingChanges()
  if (!pending.length) return { flushed: 0, errors: 0 }

  let flushed = 0
  let errors  = 0
  const progress = onProgress || (() => {})

  for (const item of pending) {
    try {
      const payload = JSON.parse(item.payload_json)
      await dispatchSheetsFn(item.fn_name, payload)
      deletePendingChange(item.id)
      flushed++
      progress({ flushed, total: pending.length, errors })
    } catch (err) {
      markPendingChangeError(item.id, err.message)
      errors++
    }
  }

  return { flushed, errors }
}

// Maps queued function names → actual sheets.* functions
async function dispatchSheetsFn(fnName, payload) {
  switch (fnName) {
    case 'saveReviewDecision':
      return sheets.saveReviewDecision(payload.sheetRow, payload.categoryCode, payload.saveRule, payload.pattern)
    case 'saveEditTransaction':
      return sheets.saveEditTransaction(payload.sheetRow, payload.fields)
    case 'deleteTransaction':
      return sheets.deleteTransaction(payload.sheetRow)
    case 'addTransaction':
      return sheets.addTransaction(payload.fields)
    case 'saveSplit':
      return sheets.saveSplit(payload.sheetRow, payload.allocations)
    case 'importTransactions':
      return sheets.importTransactions(payload.rows)
    case 'saveReconciliation':
      return sheets.saveReconciliation(payload)
    case 'saveFund':
      return sheets.saveFund(payload)
    case 'deleteFund':
      return sheets.deleteFund(payload.sheetRow)
    case 'saveAccount':
      return sheets.saveAccount(payload)
    case 'consoleRecordTransfer':
      // Queued via dispatchOffline's generic `db.enqueueChange(fn, { args })`,
      // so payload here is { args: [...] } — the positional arguments
      // consoleRecordTransfer was originally called with.
      return sheets.consoleRecordTransfer(...payload.args)
    default:
      throw new Error(`Unknown queued function: ${fnName}`)
  }
}

// ── Full sync (flush then pull) ───────────────────────────────

export async function syncAll(onProgress) {
  const progress = onProgress || (() => {})

  // Step 1: flush any pending offline writes first
  const queueResult = await flushQueue((p) => {
    progress({ phase: 'flush', ...p })
  })

  // Step 2: pull fresh data from Sheets
  const syncResult = await syncFromSheets((p) => {
    progress({ phase: 'sync', ...p })
  })

  return { ...syncResult, ...queueResult }
}

export function getLastSyncTime() {
  const ts = getMeta('last_sync')
  return ts ? new Date(parseInt(ts)).toLocaleTimeString() : 'Never'
}
