// ============================================================
// SQLITE OFFLINE CACHE — Android
// Uses sql.js (pure WASM) running in the Android WebView.
// Database is persisted to IndexedDB between sessions.
// Same SQL schema and public API as src/main/db.js.
// ============================================================

const IDB_DB_NAME  = 'simple-church-budget'
const IDB_STORE    = 'sqliteDb'
const IDB_KEY      = 'main'
const IDB_VERSION  = 1

let db  = null
let SQL = null

// ── Open / persist ────────────────────────────────────────────

export async function openDatabase() {
  const initSqlJs = (await import('sql.js')).default
  SQL = await initSqlJs({ locateFile: file => file })

  const saved = await loadFromIndexedDB()
  if (saved) {
    db = new SQL.Database(saved)
  } else {
    db = new SQL.Database()
  }

  applyMigrations()
  return db
}

export function persistDatabase() {
  if (!db) return
  const data = db.export()
  saveToIndexedDB(data).catch(e => console.warn('persistDatabase failed:', e))
}

export function getDb() {
  if (!db) throw new Error('Database not initialized.')
  return db
}

// ── IndexedDB helpers ─────────────────────────────────────────

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_DB_NAME, IDB_VERSION)
    req.onupgradeneeded = e => {
      e.target.result.createObjectStore(IDB_STORE)
    }
    req.onsuccess = e => resolve(e.target.result)
    req.onerror   = e => reject(e.target.error)
  })
}

async function loadFromIndexedDB() {
  try {
    const idb = await openIdb()
    return new Promise((resolve) => {
      const tx    = idb.transaction(IDB_STORE, 'readonly')
      const store = tx.objectStore(IDB_STORE)
      const req   = store.get(IDB_KEY)
      req.onsuccess = () => resolve(req.result || null)
      req.onerror   = () => resolve(null)
    })
  } catch {
    return null
  }
}

async function saveToIndexedDB(data) {
  const idb = await openIdb()
  return new Promise((resolve, reject) => {
    const tx    = idb.transaction(IDB_STORE, 'readwrite')
    const store = tx.objectStore(IDB_STORE)
    store.put(data, IDB_KEY)
    tx.oncomplete = resolve
    tx.onerror    = e => reject(e.target.error)
  })
}

// ── Migrations ────────────────────────────────────────────────

function applyMigrations() {
  db.run(`
    CREATE TABLE IF NOT EXISTS meta (
      key   TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS transactions (
      sheet_row     INTEGER PRIMARY KEY,
      txn_id        TEXT,
      date          TEXT,
      description   TEXT,
      check_num     TEXT,
      amount        REAL,
      category      TEXT,
      category_name TEXT,
      status        TEXT,
      split_part    INTEGER,
      source_file   TEXT,
      imported_at   TEXT,
      account       TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_txn_status ON transactions(status);
    CREATE INDEX IF NOT EXISTS idx_txn_date   ON transactions(date);
    CREATE TABLE IF NOT EXISTS funds (
      sheet_row        INTEGER PRIMARY KEY,
      code             TEXT UNIQUE,
      name             TEXT,
      type             TEXT,
      starting_balance REAL,
      account          TEXT
    );
    CREATE TABLE IF NOT EXISTS accounts (
      sheet_row INTEGER PRIMARY KEY,
      code      TEXT UNIQUE,
      name      TEXT,
      type      TEXT,
      notes     TEXT
    );
    CREATE TABLE IF NOT EXISTS fund_allocations (
      fund_code        TEXT,
      account_code     TEXT,
      starting_balance REAL
    );
    CREATE TABLE IF NOT EXISTS rules (
      rowid     INTEGER PRIMARY KEY AUTOINCREMENT,
      pattern   TEXT,
      category  TEXT,
      notes     TEXT,
      last_used TEXT,
      valid     TEXT
    );
    CREATE TABLE IF NOT EXISTS reconciliation (
      year_month TEXT PRIMARY KEY,
      date       TEXT,
      balance    REAL,
      notes      TEXT
    );
    CREATE TABLE IF NOT EXISTS pending_changes (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at   INTEGER DEFAULT (strftime('%s','now')),
      fn_name      TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      retries      INTEGER DEFAULT 0,
      last_error   TEXT
    );
  `)

  // "account" was added to an already-shipped transactions table — CREATE
  // TABLE IF NOT EXISTS above is a no-op for existing installs, so add the
  // column explicitly if it isn't there yet.
  const txnCols = queryAll('PRAGMA table_info(transactions)').map(c => c.name)
  if (!txnCols.includes('account')) {
    db.run('ALTER TABLE transactions ADD COLUMN account TEXT')
  }

  persistDatabase()
}

// ── Query helpers ─────────────────────────────────────────────

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql)
  stmt.bind(params)
  const rows = []
  while (stmt.step()) rows.push(stmt.getAsObject())
  stmt.free()
  return rows
}

function queryOne(sql, params = []) {
  return queryAll(sql, params)[0] || null
}

// ── Cache: Transactions ───────────────────────────────────────

export function cacheTransactions(rows) {
  db.run('BEGIN TRANSACTION')
  try {
    for (const r of rows) {
      db.run(`
        INSERT INTO transactions
          (sheet_row,txn_id,date,description,check_num,amount,
           category,category_name,status,split_part,source_file,imported_at,account)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(sheet_row) DO UPDATE SET
          txn_id=excluded.txn_id, date=excluded.date,
          description=excluded.description, check_num=excluded.check_num,
          amount=excluded.amount, category=excluded.category,
          category_name=excluded.category_name, status=excluded.status,
          split_part=excluded.split_part, source_file=excluded.source_file,
          imported_at=excluded.imported_at, account=excluded.account`,
        [r.sheet_row, r.txn_id, r.date, r.description, r.check_num,
         r.amount, r.category, r.category_name, r.status,
         r.split_part, r.source_file, r.imported_at, r.account])
    }
    db.run('COMMIT')
  } catch (e) { db.run('ROLLBACK'); throw e }
  persistDatabase()
}

export function getCachedTransactions({ status, description, dateFrom, dateTo, amount, category } = {}) {
  let sql = 'SELECT * FROM transactions WHERE 1=1'
  const p = []
  if (status)      { sql += ' AND status = ?';              p.push(status) }
  if (description) { sql += ' AND description LIKE ?';      p.push(`%${description}%`) }
  if (dateFrom)    { sql += ' AND date >= ?';               p.push(dateFrom) }
  if (dateTo)      { sql += ' AND date <= ?';               p.push(dateTo) }
  if (amount)      { sql += ' AND ABS(amount - ?) < 0.005'; p.push(Number(amount)) }
  if (category)    { sql += ' AND category = ?';            p.push(category) }
  sql += ' ORDER BY date DESC, sheet_row DESC LIMIT 200'
  return queryAll(sql, p)
}

export function getCachedReviewQueue() {
  return queryAll(`SELECT * FROM transactions WHERE status='Needs Review' ORDER BY date ASC`)
}

export function getStatusSummaryFromCache() {
  const nr  = queryOne(`SELECT COUNT(*) as n FROM transactions WHERE status='Needs Review'`)
  const rec = queryOne(`SELECT * FROM reconciliation ORDER BY year_month DESC LIMIT 1`)
  return {
    needsReview:           nr?.n  || 0,
    lastReconciled:        rec?.year_month || 'Never',
    lastReconciledBalance: rec?.balance    || 0,
  }
}

// ── Cache: Funds ──────────────────────────────────────────────

export function cacheFunds(funds) {
  db.run('DELETE FROM funds')
  db.run('BEGIN TRANSACTION')
  try {
    for (const f of funds)
      db.run('INSERT INTO funds(sheet_row,code,name,type,starting_balance,account)VALUES(?,?,?,?,?,?)',
        [f.sheet_row, f.code, f.name, f.type, f.starting_balance, f.account])
    db.run('COMMIT')
  } catch (e) { db.run('ROLLBACK'); throw e }
  persistDatabase()
}

export function getCachedFunds() {
  return queryAll('SELECT * FROM funds ORDER BY code')
}

// ── Cache: Accounts ───────────────────────────────────────────

export function cacheAccounts(accounts) {
  db.run('DELETE FROM accounts')
  db.run('BEGIN TRANSACTION')
  try {
    for (const a of accounts)
      db.run('INSERT INTO accounts(sheet_row,code,name,type,notes)VALUES(?,?,?,?,?)',
        [a.sheet_row, a.code, a.name, a.type, a.notes])
    db.run('COMMIT')
  } catch (e) { db.run('ROLLBACK'); throw e }
  persistDatabase()
}

export function getCachedAccounts() {
  return queryAll('SELECT * FROM accounts ORDER BY code')
}

// ── Cache: Fund Allocations ────────────────────────────────────

export function cacheFundAllocations(allocations) {
  db.run('DELETE FROM fund_allocations')
  db.run('BEGIN TRANSACTION')
  try {
    for (const a of allocations)
      db.run('INSERT INTO fund_allocations(fund_code,account_code,starting_balance)VALUES(?,?,?)',
        [a.fund_code, a.account_code, a.starting_balance])
    db.run('COMMIT')
  } catch (e) { db.run('ROLLBACK'); throw e }
  persistDatabase()
}

export function getCachedFundAllocations() {
  return queryAll('SELECT * FROM fund_allocations ORDER BY fund_code, account_code')
}

// ── Cache: Rules ──────────────────────────────────────────────

export function cacheRules(rules) {
  db.run('DELETE FROM rules')
  db.run('BEGIN TRANSACTION')
  try {
    for (const r of rules)
      db.run('INSERT INTO rules(pattern,category,notes,last_used,valid)VALUES(?,?,?,?,?)',
        [r.pattern, r.category, r.notes, r.last_used, r.valid])
    db.run('COMMIT')
  } catch (e) { db.run('ROLLBACK'); throw e }
  persistDatabase()
}

// ── Cache: Reconciliation ─────────────────────────────────────

export function cacheReconciliation(rows) {
  db.run('DELETE FROM reconciliation')
  db.run('BEGIN TRANSACTION')
  try {
    for (const r of rows)
      db.run('INSERT INTO reconciliation(year_month,date,balance,notes)VALUES(?,?,?,?)',
        [r.year_month, r.date, r.balance, r.notes])
    db.run('COMMIT')
  } catch (e) { db.run('ROLLBACK'); throw e }
  persistDatabase()
}

// ── Meta ──────────────────────────────────────────────────────

export function setMeta(key, value) {
  db.run('INSERT INTO meta(key,value)VALUES(?,?)ON CONFLICT(key)DO UPDATE SET value=excluded.value',
    [key, String(value)])
  persistDatabase()
}

export function getMeta(key) {
  return queryOne('SELECT value FROM meta WHERE key=?', [key])?.value ?? null
}

// ── Pending changes queue ─────────────────────────────────────

export function enqueueChange(fnName, payload) {
  db.run('INSERT INTO pending_changes(fn_name,payload_json)VALUES(?,?)',
    [fnName, JSON.stringify(payload)])
  persistDatabase()
}

export function getPendingChanges() {
  return queryAll('SELECT * FROM pending_changes ORDER BY id ASC')
}

export function deletePendingChange(id) {
  db.run('DELETE FROM pending_changes WHERE id=?', [id])
  persistDatabase()
}

export function markPendingChangeError(id, error) {
  db.run('UPDATE pending_changes SET retries=retries+1,last_error=? WHERE id=?',
    [String(error), id])
  persistDatabase()
}

export function getPendingCount() {
  return queryOne('SELECT COUNT(*) as n FROM pending_changes')?.n ?? 0
}

// ── Cache wipe ────────────────────────────────────────────────

export function clearCache() {
  if (!db) return
  db.run('DELETE FROM transactions')
  db.run('DELETE FROM funds')
  db.run('DELETE FROM accounts')
  db.run('DELETE FROM fund_allocations')
  db.run('DELETE FROM rules')
  db.run('DELETE FROM reconciliation')
  db.run('DELETE FROM pending_changes')
  db.run('DELETE FROM meta')
  persistDatabase()
}
