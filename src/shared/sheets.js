// ============================================================
// GOOGLE SHEETS REST API SERVICE LAYER
// Replaces every google.script.run.* call from the sidebar.
// All functions mirror the Apps Script server-side functions
// in code.gs and BudgetCode.gs by name and return shape.
// ============================================================

import { TAB, TXN, STATUS } from './constants.js'

let _activeSpreadsheetId = null
export function setActiveSpreadsheetId(id) { _activeSpreadsheetId = id }
export function getActiveSpreadsheetId()    { return _activeSpreadsheetId }

// Each platform's entry file supplies its own auth.js's getAccessToken here
// once at startup — sheets.js has no direct dependency on either auth.js,
// since those stay platform-split (loopback HTTP server vs Custom Tab flow).
let _getAccessToken = null
export function setAccessTokenProvider(fn) { _getAccessToken = fn }

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets'

// ── Low-level helpers ─────────────────────────────────────────

async function apiGet(path, params = {}) {
  const token = await _getAccessToken()
  const url = new URL(`${SHEETS_BASE}/${_activeSpreadsheetId}${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) {
    if (res.status === 429) throw new Error('Too many requests — please slow down and try again in a moment.')
    const err = await res.text()
    throw new Error(`Sheets GET failed (${res.status}): ${err}`)
  }
  return res.json()
}

async function apiPost(path, body) {
  const token = await _getAccessToken()
  const res = await fetch(`${SHEETS_BASE}/${_activeSpreadsheetId}${path}`, {
    method: 'POST',
    headers: {
      Authorization:  `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) {
    if (res.status === 429) throw new Error('Too many requests — please slow down and try again in a moment.')
    const err = await res.text()
    throw new Error(`Sheets POST failed (${res.status}): ${err}`)
  }
  return res.json()
}

async function apiPut(path, body) {
  const token = await _getAccessToken()
  const res = await fetch(`${SHEETS_BASE}/${_activeSpreadsheetId}${path}`, {
    method: 'PUT',
    headers: {
      Authorization:  `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) {
    if (res.status === 429) throw new Error('Too many requests — please slow down and try again in a moment.')
    const err = await res.text()
    throw new Error(`Sheets PUT failed (${res.status}): ${err}`)
  }
  return res.json()
}

async function apiBatchUpdate(requests) {
  return apiPost(':batchUpdate', { requests })
}

// ── Range read/write helpers ──────────────────────────────────

async function readRange(range) {
  const data = await apiGet(`/values/${encodeURIComponent(range)}`, {
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING',
  })
  return data.values || []
}

async function writeRange(range, values) {
  return apiPut(`/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, {
    range,
    majorDimension: 'ROWS',
    values,
  })
}

async function appendRows(sheetName, values) {
  // Ensure the target sheet exists before appending — the API returns 400
  // ("Unable to parse range") if the sheet tab doesn't exist yet.
  await ensureSheet(sheetName)
  return apiPost(
    `/values/${sheetName}!A1:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    { majorDimension: 'ROWS', values }
  )
}

// Create a sheet tab if it doesn't already exist.
async function ensureSheet(name) {
  const meta = await getSheetMeta()
  if (meta[name] != null) return  // already exists
  await apiPost(':batchUpdate', { requests: [{
    addSheet: { properties: { title: name } }
  }]})
  _sheetMeta = null  // invalidate cache so next getSheetMeta() re-fetches
}

// Get all sheet metadata (for finding sheet IDs by name)
let _sheetMeta = null
async function getSheetMeta() {
  if (_sheetMeta) return _sheetMeta
  const data = await apiGet('')
  _sheetMeta = {}
  for (const s of data.sheets || []) {
    _sheetMeta[s.properties.title] = s.properties.sheetId
  }
  return _sheetMeta
}

async function getSheetId(name) {
  const meta = await getSheetMeta()
  if (meta[name] == null) throw new Error(`Sheet "${name}" not found.`)
  return meta[name]
}

// ── Date helpers ──────────────────────────────────────────────

function toSheetDate(dateStr) {
  // Convert YYYY-MM-DD or MM/DD/YYYY to a serial number for Sheets
  // Using USER_ENTERED input so we can just pass the string directly
  return dateStr
}

function formatDateForClient(val) {
  if (!val) return ''
  if (typeof val === 'number') {
    // Serial date (shouldn't happen with FORMATTED_STRING but just in case)
    const d = new Date(Math.round((val - 25569) * 86400 * 1000))
    return d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' })
  }
  return String(val)
}

// ── TRANSACTIONS ──────────────────────────────────────────────


export async function readAllTransactions() {
  return readRange(`${TAB.TRANSACTIONS}!A2:L`).catch(() => [])
}

export async function getReviewQueue() {
  const rows = await readRange(`${TAB.TRANSACTIONS}!A2:K`)
  const queue = []
  rows.forEach((row, i) => {
    const status = String(row[TXN.STATUS - 1] || '')
    if (status !== STATUS.NEEDS_REVIEW) return
    const amount = Number(row[TXN.AMOUNT - 1]) || 0
    queue.push({
      sheetRow:    i + 2,
      date:        formatDateForClient(row[TXN.DATE - 1]),
      description: String(row[TXN.DESCRIPTION - 1] || ''),
      amount,
      category:    String(row[TXN.CATEGORY - 1] || ''),
      status,
      txnId:       String(row[TXN.TXN_ID - 1] || ''),
    })
  })
  return queue
}

export async function getIncomeReviewQueue() {
  const rows = await readRange(`${TAB.TRANSACTIONS}!A2:K`)
  const queue = []
  rows.forEach((row, i) => {
    const amount = Number(row[TXN.AMOUNT - 1]) || 0
    const status = String(row[TXN.STATUS - 1] || '')
    if (status !== STATUS.NEEDS_REVIEW) return
    if (amount >= 0) return // income rows are negative in this system
    queue.push({
      sheetRow:    i + 2,
      date:        formatDateForClient(row[TXN.DATE - 1]),
      description: String(row[TXN.DESCRIPTION - 1] || ''),
      amount,
      category:    String(row[TXN.CATEGORY - 1] || ''),
      status,
      txnId:       String(row[TXN.TXN_ID - 1] || ''),
    })
  })
  return queue
}

export async function saveReviewDecision(sheetRow, categoryCode) {
  const categoryName = await lookupCategoryName(categoryCode)
  const range = `${TAB.TRANSACTIONS}!E${sheetRow}:G${sheetRow}`
  await writeRange(range, [[categoryCode, categoryName, STATUS.CATEGORIZED]])

  await recalcRowBudget(sheetRow)
  return { ok: true }
}

export async function findTransactions({ dateFrom, dateTo, description, amount, category, status } = {}) {
  const rows = await readRange(`${TAB.TRANSACTIONS}!A2:K`)
  const results = []
  rows.forEach((row, i) => {
    if (!row[TXN.DATE - 1] && !row[TXN.DESCRIPTION - 1]) return

    const rowDate   = formatDateForClient(row[TXN.DATE - 1])
    const rowDesc   = String(row[TXN.DESCRIPTION - 1] || '').toLowerCase()
    const rowAmt    = Number(row[TXN.AMOUNT - 1]) || 0
    const rowCat    = String(row[TXN.CATEGORY - 1] || '')
    const rowStatus = String(row[TXN.STATUS - 1] || '')

    if (description && !rowDesc.includes(description.toLowerCase())) return
    if (amount      && Math.abs(rowAmt - Number(amount)) > 0.005) return
    if (category    && rowCat !== category) return
    if (status      && rowStatus !== status) return
    if (dateFrom    && rowDate < dateFrom) return
    if (dateTo      && rowDate > dateTo) return

    results.push({
      sheetRow:    i + 2,
      date:        rowDate,
      description: String(row[TXN.DESCRIPTION - 1] || ''),
      check:       String(row[TXN.CHECK - 1] || ''),
      amount:      rowAmt,
      category:    rowCat,
      categoryName:String(row[TXN.CATEGORY_NAME - 1] || ''),
      status:      rowStatus,
      splitPart:   row[TXN.SPLIT_PART - 1] || '',
      txnId:       String(row[TXN.TXN_ID - 1] || ''),
    })
    if (results.length >= 50) return
  })
  return results
}

export async function getTransactionByRow(sheetRow) {
  const rows = await readRange(`${TAB.TRANSACTIONS}!A${sheetRow}:K${sheetRow}`)
  if (!rows.length) throw new Error('Row not found.')
  const row = rows[0]
  return {
    sheetRow,
    date:        formatDateForClient(row[TXN.DATE - 1]),
    description: String(row[TXN.DESCRIPTION - 1] || ''),
    check:       String(row[TXN.CHECK - 1] || ''),
    amount:      Number(row[TXN.AMOUNT - 1]) || 0,
    category:    String(row[TXN.CATEGORY - 1] || ''),
    categoryName:String(row[TXN.CATEGORY_NAME - 1] || ''),
    status:      String(row[TXN.STATUS - 1] || ''),
    txnId:       String(row[TXN.TXN_ID - 1] || ''),
  }
}

export async function saveEditTransaction(sheetRow, { date, description, check, amount, type, category, account }) {
  const isCredit = type === 'credit'
  const finalAmount = isCredit ? -Math.abs(Number(amount)) : Math.abs(Number(amount))
  const categoryName = category ? await lookupCategoryName(category) : ''
  const status = category ? STATUS.CATEGORIZED : STATUS.NEEDS_REVIEW

  const range = `${TAB.TRANSACTIONS}!A${sheetRow}:G${sheetRow}`
  await writeRange(range, [[date, description, check || '', finalAmount, category || '', categoryName, status]])
  if (account) {
    await writeRange(`${TAB.TRANSACTIONS}!L${sheetRow}`, [[account]])
  }
  await recalcRowBudget(sheetRow)
  return { ok: true }
}

export async function deleteTransaction(sheetRow) {
  const sheetId = await getSheetId(TAB.TRANSACTIONS)
  await apiBatchUpdate([{
    deleteDimension: {
      range: {
        sheetId,
        dimension: 'ROWS',
        startIndex: sheetRow - 1,
        endIndex:   sheetRow,
      }
    }
  }])
  _sheetMeta = null // invalidate cache
  return { ok: true }
}

export async function addTransaction({ date, description, check, amount, type, category, account }) {
  const isCredit = type === 'credit'
  const finalAmount = isCredit ? -Math.abs(Number(amount)) : Math.abs(Number(amount))
  const categoryName = category ? await lookupCategoryName(category) : ''
  const status = category ? STATUS.CATEGORIZED : STATUS.NEEDS_REVIEW
  const txnId = `MANUAL-${Date.now()}`
  const now = new Date().toLocaleDateString('en-US')

  await appendRows(TAB.TRANSACTIONS, [[
    date, description, check || '', finalAmount,
    category || '', categoryName, status,
    '', 'Manual', now, txnId, account || 'CHECKING',
  ]])
  return { ok: true }
}

// ── SPLIT ─────────────────────────────────────────────────────

export async function getSplitTarget(sheetRow) {
  const row = (await readRange(`${TAB.TRANSACTIONS}!A${sheetRow}:K${sheetRow}`))[0] || []
  return {
    date:        formatDateForClient(row[TXN.DATE - 1]),
    description: String(row[TXN.DESCRIPTION - 1] || ''),
    amount:      Number(row[TXN.AMOUNT - 1]) || 0,
    txnId:       String(row[TXN.TXN_ID - 1] || ''),
    sheetRow,
  }
}

export async function saveSplit(sheetRow, allocations) {
  const original = (await readRange(`${TAB.TRANSACTIONS}!A${sheetRow}:L${sheetRow}`))[0] || []
  const originalAmount = Number(original[TXN.AMOUNT - 1]) || 0
  const sign = originalAmount < 0 ? -1 : 1

  const normalized = allocations.map(a => ({
    code: a.code,
    amount: sign * Math.abs(Number(a.amount))
  }))

  const sum = normalized.reduce((s, a) => s + a.amount, 0)
  if (Math.abs(sum - originalAmount) > 0.005) {
    throw new Error(`Allocations sum to ${sum.toFixed(2)} but transaction is ${originalAmount.toFixed(2)}.`)
  }

  const date       = original[TXN.DATE - 1]
  const desc       = original[TXN.DESCRIPTION - 1]
  const check      = original[TXN.CHECK - 1]
  const sourceFile = original[TXN.SOURCE_FILE - 1]
  const importedAt = original[TXN.IMPORTED_AT - 1]
  const txnId      = original[TXN.TXN_ID - 1]
  const account    = original[TXN.ACCOUNT - 1] || 'CHECKING'

  const sheetId = await getSheetId(TAB.TRANSACTIONS)

  // Write first allocation into existing row
  const first = normalized[0]
  const firstName = await lookupCategoryName(first.code)
  await writeRange(`${TAB.TRANSACTIONS}!A${sheetRow}:L${sheetRow}`, [[
    date, desc, check, first.amount, first.code, firstName,
    STATUS.CATEGORIZED, 1, sourceFile, importedAt, txnId, account
  ]])

  // Insert additional rows below if more than one allocation
  if (normalized.length > 1) {
    const extraRows = []
    for (let i = 1; i < normalized.length; i++) {
      const a = normalized[i]
      const name = await lookupCategoryName(a.code)
      extraRows.push([date, desc, check, a.amount, a.code, name,
        STATUS.CATEGORIZED, i + 1, sourceFile, importedAt, txnId, account])
    }
    // Insert rows after sheetRow
    await apiBatchUpdate([{
      insertDimension: {
        range: { sheetId, dimension: 'ROWS', startIndex: sheetRow, endIndex: sheetRow + extraRows.length },
        inheritFromBefore: true,
      }
    }])
    await writeRange(
      `${TAB.TRANSACTIONS}!A${sheetRow + 1}:L${sheetRow + extraRows.length}`,
      extraRows
    )
  }

  return { ok: true }
}

// ── IMPORT ────────────────────────────────────────────────────

export async function importTransactions(rows) {
  // rows: array of [date, description, check, amount, category, categoryName, status, splitPart, sourceFile, importedAt, txnId, account]
  if (!rows.length) return { imported: 0, skipped: 0 }

  // Load existing txnIds to skip duplicates
  const existing = await readRange(`${TAB.TRANSACTIONS}!K2:K`)
  const knownIds = new Set(existing.flat().map(String).filter(Boolean))

  const toImport = rows.filter(r => {
    const id = String(r[10] || '')
    return !id || !knownIds.has(id)
  })

  if (toImport.length) {
    await appendRows(TAB.TRANSACTIONS, toImport)
  }

  return { imported: toImport.length, skipped: rows.length - toImport.length }
}

// ── CATEGORIES / FUNDS ─────────────────────────────────────────

export async function getCategoryOptions() {
  const [fundsRows, budgetRows] = await Promise.all([
    readRange(`${TAB.FUNDS}!A2:B`).catch(() => []),
    readRange(`${new Date().getFullYear()}!A2:A`).catch(() => []),
  ])

  const funds = fundsRows
    .filter(r => String(r[0] || '').startsWith('FUND-'))
    .map(r => ({ code: String(r[0]), name: String(r[1] || r[0]) }))

  const expenses = []
  for (const row of budgetRows) {
    const cell = String(row[0] || '').trim()
    if (!cell) continue
    const match = cell.match(/^(\d+)\s+(.+)/)
    if (!match) continue
    const code = match[1]
    const name = match[2]
    if (code.endsWith('00')) continue // category headers
    expenses.push({ code, name })
  }

  return { funds, expenses }
}

let _catCache = null
let _catCacheTime = 0
export async function lookupCategoryName(code) {
  if (!code) return ''
  if (code.startsWith('FUND-')) {
    const rows = await readRange(`${TAB.FUNDS}!A2:B`)
    const row = rows.find(r => String(r[0]) === code)
    return row ? String(row[1] || code) : code
  }
  if (Date.now() - _catCacheTime > 60_000 || !_catCache) {
    const rows = await readRange(`${new Date().getFullYear()}!A2:A`)
    _catCache = {}
    for (const row of rows) {
      const cell = String(row[0] || '').trim()
      const match = cell.match(/^(\d+)\s+(.+)/)
      if (match) _catCache[match[1]] = match[2]
    }
    _catCacheTime = Date.now()
  }
  return _catCache[code] || code
}

// ── FUNDS ─────────────────────────────────────────────────────
//
// Columns D (Starting Balance) and E (Account) are legacy — a fund used to
// live in exactly one account. They're left in place in the sheet (never
// deleted) but are no longer read or written here; per-(fund,account)
// balances now live in the Fund Allocations tab. See getAllFundAllocations /
// replaceFundAllocations below and consoleMigrateFundAllocations, which
// seeds Fund Allocations from columns D/E once.

export async function getFundList() {
  const rows = await readRange(`${TAB.FUNDS}!A2:C`).catch(() => [])
  return rows
    .filter(r => r[0])
    .map(r => ({
      code: String(r[0] || ''),
      name: String(r[1] || ''),
      type: String(r[2] || ''),
    }))
}

export async function saveFund({ code, name, type, editRow }) {
  if (editRow) {
    await writeRange(`${TAB.FUNDS}!A${editRow}:C${editRow}`, [[code, name, type]])
  } else {
    await appendRows(TAB.FUNDS, [[code, name, type]])
  }
  return { ok: true }
}

export async function deleteFund(sheetRow) {
  const sheetId = await getSheetId(TAB.FUNDS)
  await apiBatchUpdate([{
    deleteDimension: {
      range: { sheetId, dimension: 'ROWS', startIndex: sheetRow - 1, endIndex: sheetRow }
    }
  }])
  return { ok: true }
}

// ── FUND ALLOCATIONS ──────────────────────────────────────────
// One row per (fund, account) that holds money: Fund Code | Account Code | Starting Balance.

// Writing the header row is required, not cosmetic: every reader here starts
// at A2, and appendRows() below picks its insertion point by scanning for the
// first empty row — on a brand-new, header-less tab that's row 1, which would
// silently swallow the first appended fund as if it were a header.
async function ensureFundAllocationsSheet() {
  await ensureSheet(TAB.FUND_ALLOCATIONS)
  await writeRange(`${TAB.FUND_ALLOCATIONS}!A1:C1`, [['Fund Code', 'Account Code', 'Starting Balance']])
}

export async function getAllFundAllocations() {
  const rows = await readRange(`${TAB.FUND_ALLOCATIONS}!A2:C`).catch(() => [])
  return rows
    .filter(r => r[0])
    .map(r => ({
      fundCode:        String(r[0] || ''),
      accountCode:     String(r[1] || '').trim() || 'CHECKING',
      startingBalance: Number(r[2]) || 0,
    }))
}

// Replaces every allocation row for one fund in a single rewrite of the
// whole tab. Simpler and safer than in-place row insert/delete bookkeeping
// given the small number of funds/accounts involved.
async function replaceFundAllocations(fundCode, allocations) {
  const all  = await getAllFundAllocations()
  const next = all
    .filter(a => a.fundCode !== fundCode)
    .map(a => [a.fundCode, a.accountCode, a.startingBalance])
    .concat((allocations || []).map(a => [
      fundCode,
      String(a.account || 'CHECKING').trim() || 'CHECKING',
      Number(a.startingBalance) || 0,
    ]))

  await ensureFundAllocationsSheet()
  if (next.length) {
    await writeRange(`${TAB.FUND_ALLOCATIONS}!A2:C${next.length + 1}`, next)
  }
  if (next.length < all.length) {
    const clearCount = all.length - next.length
    const startRow   = next.length + 2
    const blanks      = Array.from({ length: clearCount }, () => ['', '', ''])
    await writeRange(`${TAB.FUND_ALLOCATIONS}!A${startRow}:C${startRow + clearCount - 1}`, blanks)
  }
  return { ok: true }
}

// ── MIGRATION: single-account Funds -> Fund Allocations ───────
//
// Additive and idempotent — safe to call repeatedly (e.g. once per app
// boot from both the desktop and Android clients against the same Sheet).
export async function consoleMigrateFundAllocations() {
  await ensureFundAllocationsSheet()

  const [fundsRows, existingAlloc] = await Promise.all([
    readRange(`${TAB.FUNDS}!A2:E`).catch(() => []),
    readRange(`${TAB.FUND_ALLOCATIONS}!A2:A`).catch(() => []),
  ])
  const alreadySeeded = new Set(existingAlloc.filter(r => r[0]).map(r => String(r[0])))

  const seedRows    = []
  const renameRows  = []
  fundsRows.forEach((r, i) => {
    if (!r[0]) return
    const code            = String(r[0])
    const startingBalance = Number(r[3]) || 0
    const account          = String(r[4] || '').trim()
    if (!alreadySeeded.has(code) && (startingBalance || account)) {
      seedRows.push([code, account || 'CHECKING', startingBalance])
    }
    if (String(r[2] || '') === 'General') renameRows.push(i + 2)
  })

  if (seedRows.length) await appendRows(TAB.FUND_ALLOCATIONS, seedRows)
  for (const row of renameRows) {
    await writeRange(`${TAB.FUNDS}!C${row}`, [['Unrestricted']])
  }

  // Backfill any transaction with a blank Account cell to CHECKING — one
  // batched column write rather than one write per row.
  const txnRows = await readRange(`${TAB.TRANSACTIONS}!A2:L`).catch(() => [])
  if (txnRows.length) {
    const accountCol = txnRows.map(row => [String(row[TXN.ACCOUNT - 1] || '').trim() || 'CHECKING'])
    await writeRange(`${TAB.TRANSACTIONS}!L2:L${txnRows.length + 1}`, accountCol)
  }

  return { ok: true }
}

// ── ACCOUNTS ──────────────────────────────────────────────────
// Columns E—I hold CD terms (principal/open date/term/APY/months already
// accrued) and are blank for every non-CD account. See accrueCdInterest()
// for how they drive automatic interest posting.

export async function getAccountList() {
  const rows = await readRange(`${TAB.ACCOUNTS}!A2:I`).catch(() => [])
  return rows
    .filter(r => r[0])
    .map((r, i) => ({
      sheetRow: i + 2,
      code:  String(r[0] || ''),
      name:  String(r[1] || ''),
      type:  String(r[2] || ''),
      notes: String(r[3] || ''),
      cdPrincipal:     r[4] === undefined || r[4] === '' ? null : Number(r[4]),
      // Stored as forced text (see saveAccount) so it always round-trips as
      // the exact YYYY-MM-DD it was written as, never a locale-formatted date.
      cdOpenDate:      String(r[5] || '').replace(/^'/, ''),
      cdTermMonths:    r[6] === undefined || r[6] === '' ? null : Number(r[6]),
      cdApy:           r[7] === undefined || r[7] === '' ? null : Number(r[7]),
      cdMonthsAccrued: Number(r[8]) || 0,
    }))
}

export async function saveAccount({ code, name, type, notes, editRow, cd }) {
  // The leading apostrophe forces Sheets to store the open date as literal
  // text instead of auto-parsing it into a date cell — otherwise, once
  // consoleFormatSpreadsheet() applies a display format to the column, reads
  // come back as the locale-formatted string (e.g. "1/15/2026") instead of
  // the YYYY-MM-DD accrueCdInterest()'s parseIsoDate() expects.
  const cdCols = type === 'CD' && cd
    ? [cd.principal ?? '', cd.openDate ? `'${cd.openDate}` : '', cd.termMonths ?? '', cd.apy ?? '', cd.monthsAccrued ?? 0]
    : ['', '', '', '', '']
  const row = [code, name, type || '', notes || '', ...cdCols]
  if (editRow) {
    await writeRange(`${TAB.ACCOUNTS}!A${editRow}:I${editRow}`, [row])
  } else {
    await appendRows(TAB.ACCOUNTS, [row])
  }
  return { ok: true }
}

// ── RECONCILIATION ────────────────────────────────────────────

export async function getReconciliationList() {
  const rows = await readRange(`${TAB.RECONCILIATION}!A2:D`).catch(() => [])
  return rows
    .filter(r => r[0])
    .map(r => ({
      yearMonth: String(r[0] || ''),
      date:      String(r[1] || ''),
      balance:   Number(r[2]) || 0,
      notes:     String(r[3] || ''),
    }))
}

export async function saveReconciliation({ yearMonth, date, balance, notes }) {
  // Check if an entry for this month already exists.
  // Use .catch so a missing tab (400) is treated as empty rather than thrown.
  const rows = await readRange(`${TAB.RECONCILIATION}!A2:D`).catch(() => [])
  const existingIdx = rows.findIndex(r => String(r[0]) === yearMonth)

  if (existingIdx >= 0) {
    const row = existingIdx + 2
    await writeRange(`${TAB.RECONCILIATION}!A${row}:D${row}`,
      [[yearMonth, date, balance, notes || '']])
  } else {
    await appendRows(TAB.RECONCILIATION, [[yearMonth, date, balance, notes || '']])
  }
  return { ok: true }
}

// ── STATUS / SETUP CHECK ──────────────────────────────────────

// Fires the Fund Allocations migration at most once per app session, and
// only once a budget actually exists (nothing to migrate on a brand-new
// spreadsheet). Runs in the background — never blocks the setup check, and
// a failure just means it's retried on the next consoleCheckSetupNeeded()
// call (the migration itself is idempotent, so retrying is safe).
let _fundAllocationsMigrationStarted = false
function kickOffFundAllocationsMigration() {
  if (_fundAllocationsMigrationStarted) return
  _fundAllocationsMigrationStarted = true
  consoleMigrateFundAllocations().catch(err => {
    console.error('Fund allocations migration failed:', err.message)
    _fundAllocationsMigrationStarted = false // allow a retry on the next check
  })
}

// Fires the one-time formatting pass at most once per app session, and only
// once real tabs exist. Runs in the background — never blocks the setup
// check, and a failure just means it's retried on the next
// consoleCheckSetupNeeded() call (consoleFormatSpreadsheet is idempotent,
// so retrying is safe).
let _formattingCheckedThisSession = false
function kickOffAutoFormatting(sheets) {
  if (_formattingCheckedThisSession) return
  _formattingCheckedThisSession = true
  const txnSheet = sheets.find(s => s.properties.title === TAB.TRANSACTIONS)
  const alreadyFormatted = (txnSheet?.properties?.gridProperties?.frozenRowCount || 0) >= 1
  if (!alreadyFormatted) {
    consoleFormatSpreadsheet().catch(err => {
      console.error('Auto-formatting failed:', err.message)
      _formattingCheckedThisSession = false // allow a retry on the next check
    })
  }
}

// Runs CD interest accrual at most once per app session. Runs in the
// background — never blocks the setup check, and a failure just means it's
// retried on the next consoleCheckSetupNeeded() call (accrueCdInterest is
// idempotent per month, so retrying is always safe).
let _cdAccrualCheckedThisSession = false
function kickOffCdInterestAccrual() {
  if (_cdAccrualCheckedThisSession) return
  _cdAccrualCheckedThisSession = true
  accrueCdInterest().catch(err => {
    console.error('CD interest accrual failed:', err.message)
    _cdAccrualCheckedThisSession = false // allow a retry on the next check
  })
}

export async function consoleCheckSetupNeeded() {
  try {
    const data = await apiGet('')
    const sheets = data.sheets || []
    const names = sheets.map(s => s.properties.title)
    const yearTabs = names.filter(n => /^\d{4}$/.test(n)).sort()
    // In the desktop app, setup is considered complete once at least one
    // year tab exists. The Bank Config tab is optional (configured via
    // the Import screen). This prevents the setup banner from persisting
    // after the budget wizard completes.
    const setupNeeded = yearTabs.length === 0
    if (!setupNeeded) {
      kickOffCdInterestAccrual()
      kickOffFundAllocationsMigration()
      kickOffAutoFormatting(sheets)
    }
    return { setupNeeded, hasYearTabs: yearTabs.length > 0, yearTabs }
  } catch {
    return { setupNeeded: true, hasYearTabs: false, yearTabs: [] }
  }
}

export async function getStatusSummary() {
  const [txnRows, recRows] = await Promise.all([
    readRange(`${TAB.TRANSACTIONS}!G2:G`).catch(() => []),
    readRange(`${TAB.RECONCILIATION}!A2:C`).catch(() => []),
  ])

  const needsReview = txnRows.filter(r => String(r[0]) === STATUS.NEEDS_REVIEW).length
  const lastRec = recRows.filter(r => r[0]).slice(-1)[0]

  return {
    needsReview,
    lastReconciled: lastRec ? String(lastRec[0]) : 'Never',
    lastReconciledBalance: lastRec ? Number(lastRec[2]) || 0 : 0,
  }
}

// ── BUDGET (year tab) ─────────────────────────────────────────

export async function consoleBudgetGetStructure(year) {
  const rows = await readRange(`${year}!A2:N`).catch(() => [])
  if (!rows.length) return { exists: false, categories: [] }

  const categories = []
  let currentCat = null

  rows.forEach((row, i) => {
    const cell = String(row[0] || '').trim()
    if (!cell) return
    const match = cell.match(/^(\d+)\s+(.+)/)
    if (!match) return
    const code = match[1]
    const name = match[2]
    if (code.endsWith('00')) {
      currentCat = { code, name, row: i + 2, lineItems: [] }
      categories.push(currentCat)
    } else if (currentCat) {
      currentCat.lineItems.push({
        code, name, row: i + 2,
        budgeted: Number(row[3]) || 0,  // column D = BUDGETED_COL
      })
    }
  })

  return { exists: true, categories }
}

// ── BANK CONFIG ───────────────────────────────────────────────

export async function getBankConfig() {
  const rows = await readRange(`${TAB.BANK_CONFIG}!A1:J2`).catch(() => [])
  if (rows.length < 2) return null
  const headers = rows[0]
  const values  = rows[1]
  const cfg = {}
  headers.forEach((h, i) => { cfg[String(h)] = String(values[i] || '') })
  return cfg
}

// ── RECALC (best-effort, fire-and-forget from client) ─────────

async function recalcRowBudget(sheetRow) {
  // The budget year tabs are updated by summing transactions.
  // This is handled by the spreadsheet's own formulas, so no
  // server-side recalc is needed when writing via REST API.
  // If your sheet uses Apps Script triggers for recalc, those
  // will continue to fire — REST writes trigger onChange.
  return { ok: true }
}

export async function consoleRecalculateAll() {
  // Trigger a dummy write to force spreadsheet recalc if needed.
  // In practice, your year tab formulas using SUMIFS will
  // auto-recalculate when transactions are written.
  return { ok: true }
}

// ── CONSOLE STATUS (called by Console.html on load) ───────────

export async function getConsoleStatus() {
  const MONTH_NAMES = ['January','February','March','April','May','June',
    'July','August','September','October','November','December']
  const now = new Date()
  const base = {
    needsReview:       0,
    lastReconciled:    null,
    currentYear:       now.getFullYear(),
    currentMonthIndex: now.getMonth() + 1,
    currentMonthName:  MONTH_NAMES[now.getMonth()],
  }

  // Tabs may not exist yet (pre-setup). Read each independently so one
  // missing tab does not break the entire status load.
  const [txnRows, recRows] = await Promise.all([
    readRange(`${TAB.TRANSACTIONS}!G2:G`).catch(() => []),
    readRange(`${TAB.RECONCILIATION}!A2:B`).catch(() => []),
  ])

  base.needsReview = txnRows.filter(r => String(r[0]) === 'Needs Review').length

  const recEntries = recRows.filter(r => r[0])
  if (recEntries.length) {
    const keys  = recEntries.map(r => String(r[0])).sort()
    const latest = keys[keys.length - 1]
    const [y, m] = latest.split('-').map(Number)
    base.lastReconciled = MONTH_NAMES[m - 1] + ' ' + y
  }

  return base
}

// ============================================================
// CONSOLE-PREFIXED ALIASES
// Console.html calls these exact function names via
// google.script.run. Each maps to the REST implementation.
// ============================================================

const MONTH_NAMES = ['January','February','March','April','May','June',
  'July','August','September','October','November','December']

// ── Category list ─────────────────────────────────────────────

export async function consoleGetCategoryList() {
  return getCategoryOptions()
}

// ── Transactions ──────────────────────────────────────────────

export async function consoleAddTransaction(payload) {
  const isDebit = payload.isDebit !== false
  return addTransaction({
    date:        payload.dateStr || payload.date,
    description: payload.description,
    check:       payload.checkNum || '',
    amount:      payload.amount,
    type:        isDebit ? 'debit' : 'credit',
    category:    payload.categoryCode,
    account:     payload.accountCode || 'CHECKING',
  })
}

export async function consoleFindTransactions(criteria) {
  const c = criteria || {}
  const rows = await readRange(`${TAB.TRANSACTIONS}!A2:K`)
  const results = []
  rows.forEach((row, i) => {
    if (!row[0] && !row[1]) return
    const rawDate   = row[TXN.DATE - 1]
    const rowDate   = toIsoDate(String(rawDate || ''))  // normalize to ISO for reliable comparison
    const rowDesc   = String(row[TXN.DESCRIPTION - 1] || '')
    const rowAmt    = Number(row[TXN.AMOUNT - 1]) || 0
    const rowCat    = String(row[TXN.CATEGORY - 1] || '')
    const rowStatus = String(row[TXN.STATUS - 1] || '')

    if (c.descContains && !rowDesc.toLowerCase().includes(c.descContains.toLowerCase())) return
    if (c.amount != null && c.amount !== '' && Math.abs(Math.abs(rowAmt) - Math.abs(Number(c.amount))) > 0.005) return
    if (c.categoryCode && rowCat !== c.categoryCode) return
    if (c.status && rowStatus !== c.status) return
    if (c.dateFrom && rowDate < c.dateFrom) return
    if (c.dateTo   && rowDate > c.dateTo)   return
    if (results.length >= 50) return

    results.push({
      sheetRow:     i + 2,
      dateStr:      formatDateForClient(rawDate),
      description:  rowDesc,
      check:        String(row[TXN.CHECK - 1] || ''),
      amount:       rowAmt,
      categoryCode: rowCat,
      categoryName: String(row[TXN.CATEGORY_NAME - 1] || ''),
      status:       rowStatus,
      allocation:   row[TXN.SPLIT_PART - 1] || 1,
      txnId:        String(row[TXN.TXN_ID - 1] || ''),
    })
  })
  return { results, truncated: false, total: results.length }
}

export async function consoleGetTransaction(sheetRow) {
  const rows = await readRange(`${TAB.TRANSACTIONS}!A${sheetRow}:L${sheetRow}`)
  if (!rows.length) throw new Error('Row not found.')
  const row = rows[0]
  const amt = Number(row[TXN.AMOUNT - 1]) || 0
  return {
    sheetRow,
    dateStr:      formatDateForClient(row[TXN.DATE - 1]),
    dateIso:      toIsoDate(row[TXN.DATE - 1]),
    description:  String(row[TXN.DESCRIPTION - 1] || ''),
    check:        String(row[TXN.CHECK - 1] || ''),
    amount:       Math.abs(amt),
    categoryCode: String(row[TXN.CATEGORY - 1] || ''),
    categoryName: String(row[TXN.CATEGORY_NAME - 1] || ''),
    status:       String(row[TXN.STATUS - 1] || ''),
    isDebit:      amt >= 0,
    allocation:   row[TXN.SPLIT_PART - 1] || 1,
    txnId:        String(row[TXN.TXN_ID - 1] || ''),
    accountCode:  String(row[TXN.ACCOUNT - 1] || 'CHECKING'),
  }
}

export async function consoleUpdateTransaction(sheetRow, payload) {
  const isDebit = payload.isDebit !== false
  return saveEditTransaction(sheetRow, {
    date:        payload.dateStr || payload.dateIso,
    description: payload.description,
    check:       payload.checkNum || payload.check || '',
    amount:      payload.amount,
    type:        isDebit ? 'debit' : 'credit',
    category:    payload.categoryCode,
    account:     payload.accountCode,
  })
}

export async function consoleDeleteTransaction(sheetRow) {
  return deleteTransaction(sheetRow)
}

// ── Review ────────────────────────────────────────────────────

export async function consoleGetReviewItems() {
  const rows = await readRange(`${TAB.TRANSACTIONS}!A2:K`)
  const needs_review = []
  const offerings    = []
  rows.forEach((row, i) => {
    if (String(row[TXN.STATUS - 1]) !== 'Needs Review') return
    const amt = Number(row[TXN.AMOUNT - 1]) || 0
    const item = {
      sheetRow:    i + 2,
      dateStr:     formatDateForClient(row[TXN.DATE - 1]),
      description: String(row[TXN.DESCRIPTION - 1] || ''),
      amount:      amt,
      categoryCode:String(row[TXN.CATEGORY - 1] || ''),
      status:      'Needs Review',
      txnId:       String(row[TXN.TXN_ID - 1] || ''),
    }
    if (amt < 0) offerings.push(item)
    else needs_review.push(item)
  })
  return { needs_review, offerings }
}

export async function consoleGetReviewQueue() {
  const { needs_review } = await consoleGetReviewItems()
  return needs_review
}

// ── Funds ─────────────────────────────────────────────────────

export async function consoleListFundsWithBalances() {
  const [fundsRows, allocations, txnRows] = await Promise.all([
    readRange(`${TAB.FUNDS}!A2:C`).catch(() => []),
    getAllFundAllocations(),
    readRange(`${TAB.TRANSACTIONS}!A2:L`).catch(() => []),
  ])

  const funds = fundsRows.filter(r => r[0]).map(r => ({
    code: String(r[0]),
    name: String(r[1] || ''),
    type: String(r[2] || ''),
  }))

  // Activity per (fund, account) from categorized transactions
  const activity = {}
  txnRows.forEach(row => {
    if (String(row[TXN.STATUS - 1]) !== 'Categorized') return
    const code = String(row[TXN.CATEGORY - 1] || '')
    if (!code.startsWith('FUND-')) return
    const account = String(row[TXN.ACCOUNT - 1] || '').trim() || 'CHECKING'
    const key = code + ' ' + account
    activity[key] = (activity[key] || 0) + (Number(row[TXN.AMOUNT - 1]) || 0)
  })

  return funds.map(f => {
    const byAccount = allocations
      .filter(a => a.fundCode === f.code)
      .map(a => {
        const key = f.code + ' ' + a.accountCode
        return {
          account:         a.accountCode,
          startingBalance: a.startingBalance,
          balance:         a.startingBalance - (activity[key] || 0),
        }
      })
    return {
      ...f,
      allocations: byAccount,
      balance: byAccount.reduce((s, a) => s + a.balance, 0),
    }
  })
}

export async function consoleSaveFund(payload) {
  // Look up the existing row by code so this overwrites in place rather
  // than appending a duplicate fund (mirrors consoleSaveAccount above).
  const existing = await readRange(`${TAB.FUNDS}!A2:A`).catch(() => [])
  let code = payload.code ? String(payload.code).toUpperCase() : ''
  const idx = code ? existing.findIndex(r => String(r[0] || '').toUpperCase() === code) : -1
  const editRow = idx >= 0 ? idx + 2 : null

  if (!code) {
    // New fund — generate one. The first Unrestricted fund reserves FUND-GEN,
    // which reporting/review logic defaults to as "the" operating fund.
    const wantsGeneral = String(payload.type || '').toLowerCase() === 'unrestricted'
    code = (wantsGeneral && !existing.some(r => String(r[0] || '').toUpperCase() === 'FUND-GEN'))
      ? 'FUND-GEN'
      : uniqueCode('FUND-' + slugCode(payload.name, 16), existing.map(r => r[0]))
  }

  const result = await saveFund({
    code,
    name:    payload.name,
    type:    payload.type || 'Designated',
    editRow,
  })

  const allocations = (Array.isArray(payload.allocations) && payload.allocations.length)
    ? payload.allocations
    : [{ account: 'CHECKING', startingBalance: 0 }]
  await replaceFundAllocations(code, allocations)

  return { ...result, code }
}

// Restricted/Designated/Unrestricted totals, each broken down by account —
// generalizes the per-account grouping consoleGenerateReport already does
// (see fundAccounts there) by adding the fund-type axis.
export async function consoleGetFundTypeAccountMatrix() {
  const [fundsRows, allocations, txnRows] = await Promise.all([
    readRange(`${TAB.FUNDS}!A2:C`).catch(() => []),
    getAllFundAllocations(),
    readRange(`${TAB.TRANSACTIONS}!A2:L`).catch(() => []),
  ])

  const fundTypes = {}
  fundsRows.forEach(r => { if (r[0]) fundTypes[String(r[0])] = String(r[2] || '') || 'Designated' })

  const activity = {}
  txnRows.forEach(row => {
    if (String(row[TXN.STATUS - 1]) !== 'Categorized') return
    const code = String(row[TXN.CATEGORY - 1] || '')
    if (!code.startsWith('FUND-')) return
    const account = String(row[TXN.ACCOUNT - 1] || '').trim() || 'CHECKING'
    const key = code + ' ' + account
    activity[key] = (activity[key] || 0) + (Number(row[TXN.AMOUNT - 1]) || 0)
  })

  const TYPE_ORDER = ['Restricted', 'Designated', 'Unrestricted']
  const byType = {}
  TYPE_ORDER.forEach(t => { byType[t] = { type: t, total: 0, byAccount: {} } })
  const accountsSeen = new Set()

  allocations.forEach(a => {
    const type = fundTypes[a.fundCode] || 'Designated'
    if (!byType[type]) byType[type] = { type, total: 0, byAccount: {} }
    accountsSeen.add(a.accountCode)
    const key = a.fundCode + ' ' + a.accountCode
    const balance = a.startingBalance - (activity[key] || 0)
    byType[type].total += balance
    byType[type].byAccount[a.accountCode] = (byType[type].byAccount[a.accountCode] || 0) + balance
  })

  const accounts = [...accountsSeen].sort()
  const extraTypes = Object.keys(byType).filter(t => !TYPE_ORDER.includes(t))
  const types = TYPE_ORDER.concat(extraTypes).map(t => byType[t])
  const grandTotal = types.reduce((s, t) => s + t.total, 0)

  return { accounts, types, grandTotal }
}

// Two linked Transactions rows — reuses the existing category+account
// balance math for free. category_name gets a "Transfer: " prefix so
// consoleGenerateReport/consoleGenerateYtdReport can exclude these from
// income/expense totals while they still count for fund/account balances.
export async function consoleRecordTransfer(fromAccount, toAccount, fundCode, toFundCode, amount, date, memo) {
  const amt = Math.abs(Number(amount)) || 0
  if (!amt) throw new Error('Transfer amount must be greater than zero.')
  if (!fromAccount || !toAccount) throw new Error('Choose both a from and a to account.')
  if (!fundCode) throw new Error('Choose a fund.')
  const destFund = toFundCode || fundCode
  if (fromAccount === toAccount && fundCode === destFund) {
    throw new Error('Choose a different account or fund to transfer to.')
  }

  const fromFundName = await lookupCategoryName(fundCode)
  const toFundName   = await lookupCategoryName(destFund)
  const dateStr = date || new Date().toLocaleDateString('en-US')
  const now     = new Date().toLocaleDateString('en-US')
  const base    = Date.now()
  const note    = memo ? ` — ${memo}` : ''

  // Balance math is `startingBalance - amount`, with the same sign convention
  // as every other transaction: positive = debit/money-out (decreases the
  // balance it's tagged with), negative = credit/money-in (increases it).
  // So the row leaving fromAccount is positive and the row landing in
  // toAccount is negative — same shape as an expense paired with income.
  await appendRows(TAB.TRANSACTIONS, [
    [dateStr, `Transfer to ${toAccount}${note}`, '', amt, fundCode, `Transfer: ${fromFundName}`,
      STATUS.CATEGORIZED, 1, 'Transfer', now, `TRANSFER-${base}-OUT`, fromAccount],
    [dateStr, `Transfer from ${fromAccount}${note}`, '', -amt, destFund, `Transfer: ${toFundName}`,
      STATUS.CATEGORIZED, 1, 'Transfer', now, `TRANSFER-${base}-IN`, toAccount],
  ])
  return { ok: true }
}

// ── Accounts ──────────────────────────────────────────────────

// Codes are internal keys the user never types — generated here from the
// name so CHECKING/FUND-GEN (relied on throughout reconciliation and
// reporting as default/lookup keys) stay stable and predictable.
function slugCode(name, maxLen = 20) {
  const slug = String(name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return slug.slice(0, maxLen) || 'ITEM'
}

function uniqueCode(base, existingCodes) {
  const taken = new Set(existingCodes.map(c => String(c).toUpperCase()))
  if (!taken.has(base)) return base
  let i = 2
  while (taken.has(`${base}_${i}`)) i++
  return `${base}_${i}`
}

export async function consoleListAccounts() {
  return getAccountList()
}

export async function consoleSaveAccount(payload, originalCode) {
  // When editing an existing account, Console.html passes the original code
  // as the second argument. Look up the row so saveAccount overwrites in place
  // rather than appending a duplicate.
  const accounts = await getAccountList()
  let editRow = null
  let code = payload.code ? String(payload.code).toUpperCase() : ''
  if (originalCode) {
    const existing = accounts.find(a => a.code === String(originalCode).toUpperCase())
    if (existing) editRow = existing.sheetRow
    if (!code) code = String(originalCode).toUpperCase()
  }
  if (!code) {
    // New account — generate one. The first Checking-type account reserves
    // the CHECKING code that balance/reconciliation logic defaults to.
    const wantsChecking = String(payload.type || '').toLowerCase() === 'checking'
    code = (wantsChecking && !accounts.some(a => a.code === 'CHECKING'))
      ? 'CHECKING'
      : uniqueCode(slugCode(payload.name), accounts.map(a => a.code))
  }

  // CD terms: use whatever the caller sent, but if this is an edit of an
  // existing CD, preserve monthsAccrued unless the caller explicitly set it
  // (the UI never does — only accrueCdInterest()'s own direct saveAccount()
  // call does). Silently resetting it to 0 here would make the next accrual
  // run re-post interest that was already paid out.
  const existingForCd = editRow ? accounts.find(a => a.sheetRow === editRow) : null
  let cd = null
  if (payload.cd) {
    cd = { ...payload.cd }
    if (cd.monthsAccrued == null && existingForCd) cd.monthsAccrued = existingForCd.cdMonthsAccrued
  } else if (existingForCd && existingForCd.type === 'CD') {
    cd = {
      principal:     existingForCd.cdPrincipal,
      openDate:      existingForCd.cdOpenDate,
      termMonths:    existingForCd.cdTermMonths,
      apy:           existingForCd.cdApy,
      monthsAccrued: existingForCd.cdMonthsAccrued,
    }
  }

  const result = await saveAccount({
    code,
    name:    payload.name,
    type:    payload.type || '',
    notes:   payload.notes || '',
    editRow,
    cd,
  })
  return { ...result, code }
}

export async function consoleDeleteAccount(code) {
  const accounts = await getAccountList()
  const acct = accounts.find(a => a.code === String(code).toUpperCase())
  if (!acct) return { ok: true }
  // Delete the row from the Accounts tab (previously incorrectly called deleteFund)
  const sheetId = await getSheetId(TAB.ACCOUNTS)
  await apiBatchUpdate([{
    deleteDimension: {
      range: { sheetId, dimension: 'ROWS', startIndex: acct.sheetRow - 1, endIndex: acct.sheetRow }
    }
  }])
  return { ok: true }
}

// ── CD interest accrual ─────────────────────────────────────────
// CDs post real monthly "Interest Income" transactions (same as any other
// activity) rather than being a purely computed overlay, so they show up in
// P&L/YTD reports and reconciliation automatically. cdMonthsAccrued on the
// account row is the append-only watermark that makes this idempotent —
// re-running only ever posts months between it and today, capped at
// cdTermMonths (maturity), and is never rewound.

function parseIsoDate(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

function addMonths(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth() + n, date.getDate())
  return d
}

// Full calendar months completed between two dates (never negative).
function monthsBetween(from, to) {
  let months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth())
  if (to.getDate() < from.getDate()) months--
  return Math.max(0, months)
}

// APY (e.g. 4.5 for 4.5%) -> effective monthly rate, compounded monthly.
function monthlyRateFromApy(apy) {
  return Math.pow(1 + Number(apy) / 100, 1 / 12) - 1
}

// Splits `total` across fund weights, rounding to cents while keeping the
// parts summing exactly to `total` (remainder absorbed by the last fund).
function splitProportional(total, weights) {
  const sumWeights = weights.reduce((s, w) => s + w.weight, 0)
  if (sumWeights <= 0) return []
  const parts = weights.map(w => Math.round(total * (w.weight / sumWeights) * 100) / 100)
  const drift = Math.round((total - parts.reduce((s, p) => s + p, 0)) * 100) / 100
  if (parts.length) parts[parts.length - 1] = Math.round((parts[parts.length - 1] + drift) * 100) / 100
  return weights.map((w, i) => ({ fundCode: w.fundCode, amount: parts[i] })).filter(p => p.amount !== 0)
}

// Current balance of each fund's allocation to a given account, from the
// same startingBalance-minus-categorized-activity math consoleListFundsWithBalances
// uses — needed so multi-fund CDs split interest in proportion to who actually
// owns the money, not just evenly.
async function getFundBalancesForAccount(accountCode) {
  const [allocations, txnRows] = await Promise.all([
    getAllFundAllocations(),
    readRange(`${TAB.TRANSACTIONS}!A2:L`).catch(() => []),
  ])
  const activity = {}
  txnRows.forEach(row => {
    if (String(row[TXN.STATUS - 1]) !== 'Categorized') return
    const code = String(row[TXN.CATEGORY - 1] || '')
    if (!code.startsWith('FUND-')) return
    const account = String(row[TXN.ACCOUNT - 1] || '').trim() || 'CHECKING'
    if (account !== accountCode) return
    activity[code] = (activity[code] || 0) + (Number(row[TXN.AMOUNT - 1]) || 0)
  })
  return allocations
    .filter(a => a.accountCode === accountCode)
    .map(a => ({ fundCode: a.fundCode, balance: a.startingBalance - (activity[a.fundCode] || 0) }))
    .filter(f => f.balance > 0)
}

export async function accrueCdInterest() {
  const accounts = await getAccountList()
  const cds = accounts.filter(a =>
    a.type === 'CD' && a.cdPrincipal > 0 && a.cdTermMonths > 0 && a.cdApy != null && a.cdOpenDate)

  let postedCount = 0
  for (const acct of cds) {
    const openDate = parseIsoDate(acct.cdOpenDate)
    if (!openDate) continue
    const monthsElapsed = Math.min(acct.cdTermMonths, monthsBetween(openDate, new Date()))
    const alreadyAccrued = acct.cdMonthsAccrued || 0
    if (monthsElapsed <= alreadyAccrued) continue // fully caught up, or already matured

    const rate = monthlyRateFromApy(acct.cdApy)
    const fundBalances = await getFundBalancesForAccount(acct.code)
    const weights = fundBalances.length
      ? fundBalances.map(f => ({ fundCode: f.fundCode, weight: f.balance }))
      : [{ fundCode: 'FUND-GEN', weight: 1 }] // no allocation on record — best-effort fallback

    const rows = []
    const now = new Date().toLocaleDateString('en-US')
    for (let m = alreadyAccrued + 1; m <= monthsElapsed; m++) {
      const valueBefore = acct.cdPrincipal * Math.pow(1 + rate, m - 1)
      const valueAfter   = acct.cdPrincipal * Math.pow(1 + rate, m)
      const interest = Math.round((valueAfter - valueBefore) * 100) / 100
      if (interest <= 0) continue
      const postDate = addMonths(openDate, m).toLocaleDateString('en-US')
      for (const { fundCode, amount } of splitProportional(interest, weights)) {
        const fundName = await lookupCategoryName(fundCode)
        rows.push([
          postDate, `Interest Income (CD, month ${m} of ${acct.cdTermMonths})`, '', -amount,
          fundCode, fundName, STATUS.CATEGORIZED, 1, 'CD Interest', now,
          `CD-${acct.code}-M${m}`, acct.code,
        ])
      }
    }
    if (rows.length) {
      await appendRows(TAB.TRANSACTIONS, rows)
      postedCount += rows.length
    }
    await saveAccount({
      code: acct.code, name: acct.name, type: acct.type, notes: acct.notes, editRow: acct.sheetRow,
      cd: { principal: acct.cdPrincipal, openDate: acct.cdOpenDate, termMonths: acct.cdTermMonths,
        apy: acct.cdApy, monthsAccrued: monthsElapsed },
    })
  }
  return { ok: true, postedCount, checked: cds.length }
}

export async function consoleAccrueCdInterest() {
  return accrueCdInterest()
}

// ── Reconciliation ────────────────────────────────────────────

export async function consoleSaveReconciliation(payload) {
  const now = new Date()
  const [y, m] = payload.ym.split('-').map(Number)
  const monthEnd = new Date(y, m, 0).toLocaleDateString('en-US')
  return saveReconciliation({
    yearMonth: payload.ym,
    date:      monthEnd,
    balance:   payload.balance,
    notes:     payload.notes || '',
  })
}

// ── Import / Scan CSV ─────────────────────────────────────────

export async function consoleScanCsvForPeriods(csvText) {
  // Parse CSV and find all year-month periods present
  const lines = csvText.split(/\r?\n/).filter(l => l.trim())
  if (lines.length < 2) return { error: 'CSV is empty or only has a header row.' }

  // Try to find dates in the data — look at first few rows for a date column
  const periods = new Set()
  const datePattern = /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})|(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/

  lines.slice(1, 500).forEach(line => {
    const match = line.match(datePattern)
    if (!match) return
    try {
      const d = new Date(match[0])
      if (isNaN(d.getTime())) return
      const ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
      if (d.getFullYear() >= 2024) periods.add(ym)
    } catch {}
  })

  const sorted = [...periods].sort()
  return {
    periods: sorted.map(ym => {
      const [y, m] = ym.split('-').map(Number)
      return { ym, label: MONTH_NAMES[m - 1] + ' ' + y }
    }),
    total: lines.length - 1,
  }
}

export async function consoleImportCsv(csvText, filename, options) {
  const accountCode = (options && options.accountCode) ? String(options.accountCode).trim() : ''
  if (!accountCode) return { error: 'Choose which account this statement is for.' }

  // Parse CSV using the bank config column mapping
  const cfg = await getBankConfig()
  if (!cfg) return { error: 'Bank config not found. Complete setup first.' }

  const lines = csvText.split(/\r?\n/)
  const headers = lines[0].split(',').map(h => h.replace(/^"|"$/g, '').trim())

  const dateCol   = headers.indexOf(cfg['Date Column']   || 'Post Date')
  const descCol   = headers.indexOf(cfg['Description Column'] || 'Description')
  const debitCol  = headers.indexOf(cfg['Debit Column']  || 'Debit')
  const creditCol = headers.indexOf(cfg['Credit Column'] || 'Credit')
  const checkCol  = headers.indexOf(cfg['Check Column']  || 'Check')

  if (dateCol < 0 || descCol < 0) {
    return { error: `Could not find required columns. Found: ${headers.join(', ')}` }
  }

  const filterYM = (options && options.filterYM) ? options.filterYM : null
  const rows = []

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    // Simple CSV split (handles basic quoted fields)
    const cols = line.match(/("([^"]*)"|[^,]*)(,|$)/g)
      .map(c => c.replace(/,$/,'').replace(/^"|"$/g,'').trim())

    const rawDate = cols[dateCol] || ''
    if (!rawDate) continue

    let d
    try { d = new Date(rawDate); if (isNaN(d.getTime())) continue } catch { continue }

    const ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    if (filterYM && ym !== filterYM) continue
    if (d.getFullYear() < 2024) continue

    const debit  = parseFloat(String(cols[debitCol]  || '').replace(/[$,]/g,'')) || 0
    const credit = parseFloat(String(cols[creditCol] || '').replace(/[$,]/g,'')) || 0
    const amount = debit > 0 ? debit : -Math.abs(credit)
    if (amount === 0) continue

    const desc    = cols[descCol] || ''
    const check   = checkCol >= 0 ? (cols[checkCol] || '') : ''
    const txnId   = `IMPORT-${d.toISOString().slice(0,10)}-${Math.abs(amount).toFixed(2)}-${desc.slice(0,20)}`
    const dateStr = d.toLocaleDateString('en-US')
    const now     = new Date().toLocaleDateString('en-US')

    rows.push([dateStr, desc, check, amount, '', '', 'Needs Review', 1, filename, now, txnId, accountCode])
  }

  if (!rows.length) return { imported: 0, skipped: 0, inferredYM: filterYM }

  const result = await importTransactions(rows)
  const dates = rows.map(r => new Date(r[0])).filter(d => !isNaN(d)).sort((a,b) => b-a)
  const inferredYM = dates.length
    ? dates[0].getFullYear() + '-' + String(dates[0].getMonth()+1).padStart(2,'0')
    : filterYM

  return { ...result, inferredYM }
}

export async function saveBankConfig(cfg) {
  const headers = ['Date Column', 'Description Column', 'Debit Column', 'Credit Column', 'Check Column']
  const values  = headers.map(h => String(cfg[h] || ''))
  await ensureSheet(TAB.BANK_CONFIG)
  await writeRange(`${TAB.BANK_CONFIG}!A1:E2`, [headers, values])
  return { ok: true }
}

// ── Spreadsheet creation ──────────────────────────────────────

export async function createSpreadsheet(name) {
  const token = await _getAccessToken()
  // Create the file with all core tabs pre-built so range reads never get 400.
  const res = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization:  `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title: name },
      sheets: Object.values(TAB).map((title, i) => ({
        properties: { sheetId: i + 1, title, index: i },
      })),
    }),
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Failed to create Google Sheet (${res.status}): ${text}`)
  }
  return (await res.json()).spreadsheetId
}

// Moves a budget's spreadsheet to Drive trash (not a permanent delete —
// recoverable from Drive's trash like the Sheets UI's own delete button).
// Only works under the drive.file scope for spreadsheets this app created
// via createSpreadsheet(); anything added via "Add Existing" before that
// scope was granted will 403 here — callers should treat that as non-fatal
// and fall back to just removing the local budget entry.
export async function deleteSpreadsheetFile(fileId) {
  const token = await _getAccessToken()
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: 'PATCH',
    headers: {
      Authorization:  `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ trashed: true }),
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok && res.status !== 404) {
    const text = await res.text()
    throw new Error(`Failed to delete spreadsheet file (${res.status}): ${text}`)
  }
}

// Validate that a spreadsheet ID is accessible and return its title.
// Temporarily sets the active ID, reads metadata, then restores the previous ID.
export async function validateSpreadsheetAccess(id) {
  const prev = _activeSpreadsheetId
  _activeSpreadsheetId = id
  try {
    const data = await apiGet('')
    return data.properties?.title || ''
  } finally {
    _activeSpreadsheetId = prev
  }
}

// Write the Transactions header row on a freshly created spreadsheet.
// Call this once after setActiveSpreadsheetId() has been set to the new ID.
export async function initializeNewSpreadsheet() {
  await writeRange(`${TAB.TRANSACTIONS}!A1:L1`, [[
    'Date', 'Description', 'Check #', 'Amount', 'Category Code',
    'Category Name', 'Status', 'Split Part', 'Source File', 'Imported At', 'Transaction ID', 'Account',
  ]])
}

// ── FORMATTING ──────────────────────────────────────────────────
//
// No tab/cell formatting existed anywhere before this — every tab was a
// plain, unstyled grid, and several tabs (Funds/Accounts/Rules/
// Reconciliation) never even got header text written. consoleFormatSpreadsheet
// applies bold/frozen headers, column widths, currency/date number formats,
// and status-based color coding to every known tab in one batchUpdate call.
//
// It's safe to call repeatedly: updateSheetProperties/repeatCell/
// updateDimensionProperties are all "set to X" operations, naturally
// idempotent. addConditionalFormatRule and addBanding are NOT — re-adding
// them accumulates duplicate rules (and a second addBanding on an
// already-banded range throws outright) — so those two are only issued for
// a tab when the metadata already fetched shows it doesn't have them yet.

const FMT_HEADER_BG   = { red: 0.102, green: 0.451, blue: 0.910 } // matches the app's own #1a73e8
const FMT_HEADER_TEXT = { red: 1, green: 1, blue: 1 }
const FMT_RED_BG      = { red: 0.988, green: 0.910, blue: 0.902 } // matches the app's #fce8e6
const FMT_GREEN_BG    = { red: 0.902, green: 0.965, blue: 0.918 } // matches the app's #e6f4ea
const FMT_RED_TEXT    = { red: 0.773, green: 0.133, blue: 0.122 } // matches the app's #c5221f
const FMT_STRIPE_BG   = { red: 0.973, green: 0.976, blue: 0.980 }
const FMT_CURRENCY    = { type: 'CURRENCY', pattern: '$#,##0.00;[RED]-$#,##0.00' }
const FMT_DATE        = { type: 'DATE', pattern: 'M/d/yyyy' }

function fmtColLetter(index0) {
  let n = index0 + 1, s = ''
  while (n > 0) { const rem = (n - 1) % 26; s = String.fromCharCode(65 + rem) + s; n = Math.floor((n - 1) / 26) }
  return s
}

function fmtHeaderRequests(sheetId, frozenRowCount, numCols) {
  return [
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount } },
        fields: 'gridProperties.frozenRowCount',
      },
    },
    {
      repeatCell: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: numCols },
        cell: { userEnteredFormat: { backgroundColor: FMT_HEADER_BG, textFormat: { bold: true, foregroundColor: FMT_HEADER_TEXT } } },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    },
  ]
}

function fmtColumnWidthRequests(sheetId, widths) {
  return widths.map((pixelSize, i) => ({
    updateDimensionProperties: {
      range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
      properties: { pixelSize },
      fields: 'pixelSize',
    },
  }))
}

function fmtNumberFormatRequest(sheetId, colIndex0, startRowIndex, numberFormat) {
  return {
    repeatCell: {
      range: { sheetId, startRowIndex, startColumnIndex: colIndex0, endColumnIndex: colIndex0 + 1 },
      cell: { userEnteredFormat: { numberFormat } },
      fields: 'userEnteredFormat.numberFormat',
    },
  }
}

function fmtConditionalRequest(sheetId, startRowIndex, endColumnIndex, formula, index, background, extraFormat) {
  return {
    addConditionalFormatRule: {
      rule: {
        ranges: [{ sheetId, startRowIndex, startColumnIndex: 0, endColumnIndex }],
        booleanRule: {
          condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: formula }] },
          format: { backgroundColor: background, ...(extraFormat || {}) },
        },
      },
      index,
    },
  }
}

function fmtBandingRequest(sheetId, startRowIndex, endColumnIndex) {
  return {
    addBanding: {
      bandedRange: {
        range: { sheetId, startRowIndex, startColumnIndex: 0, endColumnIndex },
        rowProperties: {
          firstBandColor:  { red: 1, green: 1, blue: 1 },
          secondBandColor: FMT_STRIPE_BG,
        },
      },
    },
  }
}

// Writes header VALUES (not formatting) into row 1 only if it's currently
// blank — never overwrites a real, already-present header. Also closes a
// latent bug: appendRows() inserts at row 1 on a truly empty tab, but every
// reader in this file starts at row 2, so a virgin tab's first-ever data
// row would otherwise silently become invisible to the app.
async function ensureHeaderText(tab, headerArray) {
  const endCol = fmtColLetter(headerArray.length - 1)
  const existing = await readRange(`${tab}!A1:${endCol}1`).catch(() => [])
  const isBlank = !existing.length || existing[0].every(c => c === '' || c == null)
  if (isBlank) await writeRange(`${tab}!A1:${endCol}1`, [headerArray])
}

export async function consoleFormatSpreadsheet() {
  const data = await apiGet('')
  const byTitle = {}
  // conditionalFormats/bandedRanges are siblings of `properties` on the Sheet
  // resource, not nested inside it — merge them in so hasBanding/hasCondFormat
  // below can actually see them.
  ;(data.sheets || []).forEach(s => {
    byTitle[s.properties.title] = {
      ...s.properties,
      conditionalFormats: s.conditionalFormats,
      bandedRanges: s.bandedRanges,
    }
  })

  const hasBanding    = (props) => (props.bandedRanges || []).length > 0
  const hasCondFormat = (props) => (props.conditionalFormats || []).length > 0

  const requests = []

  // ── Transactions — the one large/growing tab ──
  const txn = byTitle[TAB.TRANSACTIONS]
  if (txn) {
    const id = txn.sheetId
    requests.push(
      ...fmtHeaderRequests(id, 1, TXN.N),
      ...fmtColumnWidthRequests(id, [100, 260, 70, 100, 110, 160, 110, 70, 140, 100, 160]),
      fmtNumberFormatRequest(id, TXN.DATE - 1, 1, FMT_DATE),
      fmtNumberFormatRequest(id, TXN.AMOUNT - 1, 1, FMT_CURRENCY),
    )
    if (!hasCondFormat(txn)) {
      const statusCol = fmtColLetter(TXN.STATUS - 1)
      requests.push(
        fmtConditionalRequest(id, 1, TXN.N, `=$${statusCol}2="${STATUS.NEEDS_REVIEW}"`, 0, FMT_RED_BG),
        fmtConditionalRequest(id, 1, TXN.N, `=$${statusCol}2="${STATUS.CATEGORIZED}"`, 1, FMT_GREEN_BG),
      )
    }
    if (!hasBanding(txn)) requests.push(fmtBandingRequest(id, 1, TXN.N))
  }

  // ── Funds ──
  const funds = byTitle[TAB.FUNDS]
  if (funds) {
    await ensureHeaderText(TAB.FUNDS, ['Code', 'Name', 'Type', 'Starting Balance', 'Account'])
    const id = funds.sheetId
    requests.push(
      ...fmtHeaderRequests(id, 1, 5),
      ...fmtColumnWidthRequests(id, [120, 200, 140, 130, 120]),
      fmtNumberFormatRequest(id, 3, 1, FMT_CURRENCY),
    )
    if (!hasCondFormat(funds)) {
      requests.push(fmtConditionalRequest(id, 1, 5, '=$D2<0', 0, FMT_RED_BG, { textFormat: { foregroundColor: FMT_RED_TEXT } }))
    }
  }

  // ── Accounts ── (E—I are CD terms, blank for every non-CD account. CD
  // Open Date is stored as forced text — see saveAccount() — so it's left
  // unformatted here rather than given FMT_DATE, which only affects real
  // date-typed cells.)
  const accounts = byTitle[TAB.ACCOUNTS]
  if (accounts) {
    await ensureHeaderText(TAB.ACCOUNTS,
      ['Code', 'Name', 'Type', 'Notes', 'CD Principal', 'CD Open Date', 'CD Term (mo)', 'CD APY %', 'CD Months Accrued'])
    requests.push(
      ...fmtHeaderRequests(accounts.sheetId, 1, 9),
      ...fmtColumnWidthRequests(accounts.sheetId, [120, 200, 140, 220, 110, 110, 100, 90, 130]),
      fmtNumberFormatRequest(accounts.sheetId, 4, 1, FMT_CURRENCY),
    )
  }

  // ── Reconciliation ──
  const reconciliation = byTitle[TAB.RECONCILIATION]
  if (reconciliation) {
    await ensureHeaderText(TAB.RECONCILIATION, ['Year-Month', 'Date', 'Balance', 'Notes'])
    const id = reconciliation.sheetId
    requests.push(
      ...fmtHeaderRequests(id, 1, 4),
      ...fmtColumnWidthRequests(id, [110, 110, 120, 220]),
      fmtNumberFormatRequest(id, 1, 1, FMT_DATE),
      fmtNumberFormatRequest(id, 2, 1, FMT_CURRENCY),
    )
    if (!hasCondFormat(reconciliation)) {
      requests.push(fmtConditionalRequest(id, 1, 4, '=$C2<0', 0, FMT_RED_BG, { textFormat: { foregroundColor: FMT_RED_TEXT } }))
    }
  }

  // ── Bank Config — already gets real header text written every saveBankConfig() call ──
  const bankConfig = byTitle[TAB.BANK_CONFIG]
  if (bankConfig) {
    requests.push(
      ...fmtHeaderRequests(bankConfig.sheetId, 1, 5),
      ...fmtColumnWidthRequests(bankConfig.sheetId, [160, 160, 160, 160, 160]),
    )
  }

  // ── Budget year tabs (e.g. "2026") — different shape, discovered dynamically ──
  for (const s of (data.sheets || [])) {
    const title = s.properties.title
    if (!/^\d{4}$/.test(title)) continue
    const id = s.properties.sheetId
    requests.push(
      { updateSheetProperties: { properties: { sheetId: id, gridProperties: { frozenRowCount: YEAR_TAB_FIRST_DATA_ROW - 1 } }, fields: 'gridProperties.frozenRowCount' } },
      ...fmtColumnWidthRequests(id, [260, 90, 90, 120]),
      fmtNumberFormatRequest(id, BUDGETED_COL - 1, YEAR_TAB_FIRST_DATA_ROW - 1, FMT_CURRENCY),
    )
    if (!hasCondFormat(s)) {
      // Category-header rows are only distinguished by convention (their code ends
      // in "00") — this is display-only and never touches the values
      // consoleBudgetGetStructure's own parsing depends on.
      requests.push(fmtConditionalRequest(
        id, YEAR_TAB_FIRST_DATA_ROW - 1, 4,
        `=REGEXMATCH($A${YEAR_TAB_FIRST_DATA_ROW}, "^\\d*00 ")`, 0,
        FMT_STRIPE_BG, { textFormat: { bold: true } }
      ))
    }
  }

  if (requests.length) await apiBatchUpdate(requests)
  return { ok: true }
}

// ── Settings ────────────────────────────────────────────────────

export async function consoleFirstTimeSetup()   { return { ok: true } }
export async function consoleApplyColorCoding() { return consoleFormatSpreadsheet() }
export async function consoleShowAllTabs()      { return { ok: true, shown: 0 } }
export async function consoleHideUtilityTabs()  { return { ok: true, hidden: 0 } }
export async function consoleGetSettingsState() {
  return { buildVersion: null, hiddenCount: 0 }
}
export async function consoleRefreshReadme()    { return { ok: true } }
export async function showImportSidebar()       { return { ok: true } }
export async function showReviewSidebar()       { return { ok: true } }

// ── Budget (already implemented, add console* aliases) ────────────────────────

export async function consoleBudgetListYears() {
  const data = await apiGet('')
  const sheets = data.sheets || []
  return sheets.map(s => s.properties.title).filter(n => /^\d{4}$/.test(n)).sort()
}

// Console.html calls consoleListYears() (without the "Budget" infix) in the
// Generate Report screen's loadReportDropdowns() function.
export async function consoleListYears() {
  return consoleBudgetListYears()
}

export async function consoleGenerateReport(year, month) {
  const MONTH_NAMES = ['January','February','March','April','May','June',
    'July','August','September','October','November','December']
  const m = parseInt(month, 10)
  const monthName = MONTH_NAMES[m - 1] || month
  const ym = `${year}-${String(m).padStart(2, '0')}`

  const [txnRows, struct, fundsRows, allocations] = await Promise.all([
    readRange(`${TAB.TRANSACTIONS}!A2:L`).catch(() => []),
    consoleBudgetGetStructure(year).catch(() => ({ exists: false, categories: [] })),
    readRange(`${TAB.FUNDS}!A2:C`).catch(() => []),
    getAllFundAllocations(),
  ])

  // Fund name lookup (for income lines and the reserve section)
  const fundNames = {}
  fundsRows.forEach(r => { if (r[0]) fundNames[String(r[0])] = String(r[1] || r[0]) })

  // Filter to this month's categorized transactions (normalize date to ISO first)
  const monthTxns = txnRows.filter(r => {
    if (String(r[TXN.STATUS - 1]) !== 'Categorized') return false
    return toIsoDate(String(r[TXN.DATE - 1] || '')).startsWith(ym)
  })

  // Separate income (negative = credit) and expenses (positive = debit) by category.
  // Transfers between accounts/funds are excluded — they're not real income or expense.
  const incomeByCat  = {}
  const expenseByCat = {}
  for (const r of monthTxns) {
    if (String(r[TXN.CATEGORY_NAME - 1] || '').startsWith('Transfer: ')) continue
    const cat = String(r[TXN.CATEGORY - 1] || 'UNCATEGORIZED')
    const amt = Number(r[TXN.AMOUNT - 1]) || 0
    if (amt < 0) incomeByCat[cat]  = (incomeByCat[cat]  || 0) + Math.abs(amt)
    else         expenseByCat[cat] = (expenseByCat[cat] || 0) + amt
  }

  // Income lines sorted largest first
  const incomeLines = Object.entries(incomeByCat)
    .map(([code, amount]) => ({ code, name: fundNames[code] || code, amount }))
    .sort((a, b) => b.amount - a.amount)

  // Group expenses under budget category headers; anything unrecognised goes to "Other"
  const remaining = { ...expenseByCat }
  const categoryGroups = []
  if (struct.exists) {
    for (const cat of struct.categories) {
      const items = []
      for (const li of cat.lineItems) {
        if (remaining[li.code] != null) {
          items.push({ code: li.code, name: li.name, actual: remaining[li.code] })
          delete remaining[li.code]
        }
      }
      if (items.length) {
        categoryGroups.push({
          name: cat.name,
          items,
          subtotal: items.reduce((s, i) => s + i.actual, 0),
        })
      }
    }
  }
  const unmatched = Object.entries(remaining)
    .map(([code, actual]) => ({ code, name: code, actual }))
  if (unmatched.length) {
    categoryGroups.push({ name: 'Other', items: unmatched, subtotal: unmatched.reduce((s, i) => s + i.actual, 0) })
  }

  const totalIncome   = incomeLines.reduce((s, l) => s + l.amount, 0)
  const totalExpenses = categoryGroups.reduce((s, g) => s + g.subtotal, 0)

  // Fund balances as of the end of the report month, grouped by account.
  // Activity = net of all categorized fund transactions through month-end,
  // per (fund, account) — transfers are included here since they really do
  // move money between accounts/funds, unlike in the income/expense totals above.
  const fundActivity = {}
  txnRows.forEach(row => {
    if (String(row[TXN.STATUS - 1]) !== 'Categorized') return
    const iso = toIsoDate(String(row[TXN.DATE - 1] || ''))
    if (iso.slice(0, 7) > ym) return  // after report month
    const cat = String(row[TXN.CATEGORY - 1] || '')
    if (!cat.startsWith('FUND-')) return
    const account = String(row[TXN.ACCOUNT - 1] || '').trim() || 'CHECKING'
    const key = cat + ' ' + account
    fundActivity[key] = (fundActivity[key] || 0) + (Number(row[TXN.AMOUNT - 1]) || 0)
  })

  const accountMap = {}
  allocations.forEach(a => {
    const key = a.fundCode + ' ' + a.accountCode
    if (!accountMap[a.accountCode]) accountMap[a.accountCode] = []
    accountMap[a.accountCode].push({
      name:    fundNames[a.fundCode] || a.fundCode,
      balance: a.startingBalance - (fundActivity[key] || 0),
    })
  })
  const fundAccounts = Object.entries(accountMap).map(([account, funds]) => ({
    account,
    funds,
    total: funds.reduce((s, f) => s + f.balance, 0),
  }))
  const totalFunds = fundAccounts.reduce((s, a) => s + a.total, 0)

  return {
    ok: true,
    year, month: monthName, ym,
    incomeLines, categoryGroups,
    totalIncome, totalExpenses,
    net: totalIncome - totalExpenses,
    txnCount: monthTxns.length,
    fundAccounts, totalFunds,
  }
}

export async function consoleGenerateYtdReport(year) {
  const MONTH_NAMES = ['January','February','March','April','May','June',
    'July','August','September','October','November','December']
  const now = new Date()
  const throughMonth = (parseInt(year) === now.getFullYear()) ? now.getMonth() + 1 : 12
  const throughMonthName = MONTH_NAMES[throughMonth - 1]

  const [struct, txnRows] = await Promise.all([
    consoleBudgetGetStructure(year),
    readRange(`${TAB.TRANSACTIONS}!A2:L`).catch(() => []),
  ])

  if (!struct.exists) return { ok: true, noBudget: true, year, throughMonthName }

  // Sum YTD expense actuals by category code
  const actuals = {}
  txnRows.forEach(row => {
    if (String(row[TXN.STATUS - 1]) !== 'Categorized') return
    if (String(row[TXN.CATEGORY_NAME - 1] || '').startsWith('Transfer: ')) return
    const iso = toIsoDate(String(row[TXN.DATE - 1] || ''))
    if (!iso.startsWith(String(year))) return
    if (parseInt(iso.slice(5, 7)) > throughMonth) return
    const amt = Number(row[TXN.AMOUNT - 1]) || 0
    if (amt <= 0) return  // skip income/credits
    const cat = String(row[TXN.CATEGORY - 1] || '')
    actuals[cat] = (actuals[cat] || 0) + amt
  })

  let grandBudgeted = 0, grandActual = 0
  const categories = struct.categories.map(cat => {
    let catBudgeted = 0, catActual = 0
    const lineItems = cat.lineItems.map(li => {
      const actual   = actuals[li.code] || 0
      const budgeted = li.budgeted || 0
      catBudgeted += budgeted
      catActual   += actual
      return { code: li.code, name: li.name, budgeted, actual, remaining: budgeted - actual }
    })
    grandBudgeted += catBudgeted
    grandActual   += catActual
    return { code: cat.code, name: cat.name, lineItems, totalBudgeted: catBudgeted, totalActual: catActual }
  })

  return {
    ok: true,
    year, throughMonth, throughMonthName,
    categories,
    grandBudgeted, grandActual,
    grandRemaining: grandBudgeted - grandActual,
  }
}

// ── Helpers ───────────────────────────────────────────────────

function toIsoDate(val) {
  if (!val) return ''
  const s = String(val)
  // Already ISO
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  // MM/DD/YYYY
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (m) return `${m[3]}-${m[1].padStart(2,'0')}-${m[2].padStart(2,'0')}`
  return s
}

// ============================================================
// BUDGET WRITE FUNCTIONS
// ============================================================

const YEAR_TAB_FIRST_DATA_ROW = 6   // row where budget data starts (after headers)
const BUDGETED_COL = 4              // column D

export async function consoleBudgetSetupNew(payload) {
  const { year, categories } = payload || {}
  if (!year) throw new Error('Year is required.')
  if (!categories || !categories.length) throw new Error('Add at least one category.')

  // Ensure the year tab exists; create it if not
  const meta = await getSheetMeta()
  if (!meta[String(year)]) {
    await apiPost(':batchUpdate', { requests: [{
      addSheet: { properties: { title: String(year) } }
    }]})
    _sheetMeta = null  // invalidate cache
  }

  // Build all rows: each must be a full 4-element array (A through D)
  // so that writeRange correctly places budgeted amounts in column D.
  const allRows = []
  for (const cat of categories) {
    // Category header — col A only, B/C/D blank
    allRows.push([cat.code + ' ' + cat.name, '', '', ''])
    for (const item of (cat.items || [])) {
      // Line item — col A = label, col D = budgeted amount
      allRows.push([
        item.code + ' ' + item.name,
        '',
        '',
        Number(item.budgeted) || '',
      ])
    }
    allRows.push(['', '', '', ''])  // blank separator
  }

  // Clear existing data area and write all rows at once
  const endRow = YEAR_TAB_FIRST_DATA_ROW + allRows.length - 1
  await writeRange(
    `${year}!A${YEAR_TAB_FIRST_DATA_ROW}:D${endRow}`,
    allRows
  )

  return { ok: true, year }
}

export async function consoleBudgetAddCategory(payload) {
  const { year, code, name } = payload || {}
  if (!code || !name) throw new Error('Code and name are required.')

  const struct = await consoleBudgetGetStructure(year)
  if (struct.categories.some(c => c.code === code)) {
    throw new Error(`Code ${code} is already in use in ${year}.`)
  }

  // Find insertion row (maintain numeric order)
  const newNum = parseInt(code, 10)
  let insertBefore = null
  for (const cat of struct.categories) {
    if (parseInt(cat.code, 10) > newNum) { insertBefore = cat.row; break }
  }

  if (insertBefore) {
    const sheetId = await getSheetId(String(year))
    await apiBatchUpdate([{ insertDimension: {
      range: { sheetId, dimension: 'ROWS', startIndex: insertBefore - 1, endIndex: insertBefore },
      inheritFromBefore: false,
    }}])
    await writeRange(`${year}!A${insertBefore}:D${insertBefore}`, [[code + ' ' + name.trim(), '', '', '']])
  } else {
    await appendRows(String(year), [[code + ' ' + name.trim(), '', '', '']])
  }

  return { ok: true, structure: await consoleBudgetGetStructure(year) }
}

export async function consoleBudgetAddLineItem(payload) {
  const { year, parentCategoryCode, code, name, budgeted } = payload || {}
  if (!code || !name) throw new Error('Code and name are required.')

  const struct = await consoleBudgetGetStructure(year)
  for (const cat of struct.categories) {
    if (cat.lineItems.some(li => li.code === code)) {
      throw new Error(`Code ${code} is already in use in ${year}.`)
    }
  }

  const parentCat = struct.categories.find(c => c.code === parentCategoryCode)
  let insertRow
  if (parentCat) {
    insertRow = parentCat.lineItems.length
      ? parentCat.lineItems[parentCat.lineItems.length - 1].row + 1
      : parentCat.row + 1
  } else {
    // Append to end
    const rows = await readRange(`${year}!A:A`)
    insertRow = rows.length + 2
  }

  const sheetId = await getSheetId(String(year))
  await apiBatchUpdate([{ insertDimension: {
    range: { sheetId, dimension: 'ROWS', startIndex: insertRow - 1, endIndex: insertRow },
    inheritFromBefore: true,
  }}])

  const rowData = [
    code + ' ' + name.trim(),
    '',
    '',
    Number(budgeted) || '',
  ]
  await writeRange(`${year}!A${insertRow}:D${insertRow}`, [rowData])

  return { ok: true, structure: await consoleBudgetGetStructure(year) }
}

export async function consoleBudgetUpdateItem(payload) {
  const { year, sheetRow, newName, newBudgeted, newCode, isCategory } = payload || {}
  const row = parseInt(sheetRow, 10)
  if (!row) throw new Error('Invalid row.')
  if (!newName) throw new Error('Name is required.')

  const existing = await readRange(`${year}!A${row}:D${row}`)
  if (!existing.length) throw new Error('Row not found.')

  const cell = String(existing[0][0] || '').trim()
  const m = cell.match(/^(\d+)\s+/)
  if (!m) throw new Error('Row does not appear to be a budget item.')
  const code = (newCode && newCode.trim()) ? newCode.trim() : m[1]

  const rowData = [
    code + ' ' + newName.trim(),
    '',
    '',
    isCategory ? '' : (Number(newBudgeted) || ''),
  ]
  await writeRange(`${year}!A${row}:D${row}`, [rowData])
  return { ok: true, structure: await consoleBudgetGetStructure(year) }
}

export async function consoleBudgetDeleteItem(payload) {
  const { year, sheetRow } = payload || {}
  const row = parseInt(sheetRow, 10)
  if (!row) throw new Error('Invalid row.')

  const sheetId = await getSheetId(String(year))
  await apiBatchUpdate([{ deleteDimension: {
    range: { sheetId, dimension: 'ROWS', startIndex: row - 1, endIndex: row }
  }}])
  _sheetMeta = null
  return { ok: true, structure: await consoleBudgetGetStructure(year) }
}

export async function consoleBudgetSuggestCategoryCode(year) {
  const struct = await consoleBudgetGetStructure(year)
  if (!struct.exists || !struct.categories.length) return '1000'
  const codes = struct.categories
    .filter(c => /^\d+$/.test(c.code) && c.code.length >= 4 && c.code.endsWith('00'))
    .map(c => parseInt(c.code, 10))
  return codes.length ? String(Math.max(...codes) + 1000) : '1000'
}

export async function consoleBudgetSuggestLineCode(year, parentCategoryCode) {
  const struct = await consoleBudgetGetStructure(year)
  const cat = struct.categories.find(c => c.code === parentCategoryCode)
  const base = parseInt(parentCategoryCode, 10)
  if (!cat || !cat.lineItems.length) return String(base + 10)
  const codes = cat.lineItems.map(li => parseInt(li.code, 10)).filter(n => !isNaN(n) && n > 0)
  return codes.length ? String(Math.max(...codes) + 10) : String(base + 10)
}

// ── BUDGET VIEW DATA ──────────────────────────────────────────

export async function consoleBudgetGetViewData(year) {
  const [struct, txnRows] = await Promise.all([
    consoleBudgetGetStructure(year),
    readRange(`${TAB.TRANSACTIONS}!A2:K`).catch(() => []),
  ])
  const yearStr = String(year)
  const txns = []
  txnRows.forEach((r, idx) => {
    if (String(r[TXN.STATUS - 1]) !== 'Categorized') return
    const iso = toIsoDate(String(r[TXN.DATE - 1] || ''))
    if (!iso.startsWith(yearStr)) return
    const month = parseInt(iso.slice(5, 7), 10)
    txns.push({
      sheetRow: idx + 2,
      date:        formatDateForClient(r[TXN.DATE - 1]),
      month,
      description: String(r[TXN.DESCRIPTION - 1] || ''),
      amount:      Number(r[TXN.AMOUNT - 1]) || 0,
      category:    String(r[TXN.CATEGORY - 1] || ''),
    })
  })
  return { structure: struct, transactions: txns, year: yearStr }
}

// ── MISSING RECONCILIATION FUNCTIONS ─────────────────────────

export async function consoleListReconciliations() {
  const rows = await readRange(`${TAB.RECONCILIATION}!A2:C`).catch(() => [])
  const entries = rows
    .filter(r => r[0])
    .map(r => ({
      ym:      String(r[0] || ''),
      balance: Number(r[2]) || 0,
    }))
    .sort((a, b) => b.ym.localeCompare(a.ym))

  // Suggest next unreconciled month
  let nextYM
  if (!entries.length) {
    const now = new Date()
    nextYM = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0')
  } else {
    const [y, m] = entries[0].ym.split('-').map(Number)
    const ny = m === 12 ? y + 1 : y
    const nm = m === 12 ? 1 : m + 1
    nextYM = ny + '-' + String(nm).padStart(2, '0')
  }

  return { rows: entries, nextYM }
}

export async function consoleCalculatedCheckingBalance(ym) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) {
    throw new Error('Invalid year-month: ' + ym)
  }
  const [y, m] = ym.split('-').map(Number)
  const eomDate = new Date(y, m, 0)  // last day of month

  const [allocations, txnRows] = await Promise.all([
    getAllFundAllocations(),
    readRange(`${TAB.TRANSACTIONS}!A2:L`).catch(() => []),
  ])

  // Sum starting balances of all fund allocations linked to the CHECKING account
  let startingBalance = 0
  allocations.forEach(a => {
    if (a.accountCode.toUpperCase() === 'CHECKING') startingBalance += a.startingBalance
  })

  // Sum categorized transaction amounts on the CHECKING account up through end of month
  let activitySum = 0
  txnRows.forEach(r => {
    if (String(r[TXN.STATUS - 1]) !== 'Categorized') return
    if ((String(r[TXN.ACCOUNT - 1] || '').trim() || 'CHECKING').toUpperCase() !== 'CHECKING') return
    const d = new Date(String(r[TXN.DATE - 1]))
    if (isNaN(d.getTime()) || d > eomDate) return
    activitySum += Number(r[TXN.AMOUNT - 1]) || 0
  })

  // Debits are positive, credits negative — subtract activity from starting balance
  return startingBalance - activitySum
}
