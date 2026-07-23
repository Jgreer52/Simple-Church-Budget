// ============================================================
// SQLITE OFFLINE CACHE — Android (IndexedDB) adapter
// Schema, migrations, and all cache/query functions live in
// src/shared/db.js; this file only supplies platform I/O.
// ============================================================

import { initDb } from '../shared/db.js'

export * from '../shared/db.js'

const IDB_DB_NAME  = 'simple-church-budget'
const IDB_STORE    = 'sqliteDb'
const IDB_KEY      = 'main'
const IDB_VERSION  = 1

export async function openDatabase() {
  return initDb({
    async loadSqlJs() {
      const initSqlJs = (await import('sql.js')).default
      return initSqlJs({ locateFile: file => `/${file}` })
    },
    loadBytes() {
      return loadFromIndexedDB()
    },
    persistBytes(data) {
      return saveToIndexedDB(data)
    },
  })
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
