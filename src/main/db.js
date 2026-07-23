// ============================================================
// SQLITE OFFLINE CACHE — Electron (Node fs) adapter
// Schema, migrations, and all cache/query functions live in
// src/shared/db.js; this file only supplies platform I/O.
// ============================================================

import { app } from 'electron'
import path from 'path'
import fs from 'fs'
import { createRequire } from 'module'
import { initDb } from '../shared/db.js'

export * from '../shared/db.js'

const require = createRequire(import.meta.url)

let dbPath = null

export async function openDatabase() {
  return initDb({
    async loadSqlJs() {
      // Load sql.js — locate the WASM file relative to node_modules
      const sqlJsPath = path.dirname(require.resolve('sql.js/dist/sql-wasm.js'))
      const wasmPath  = path.join(sqlJsPath, 'sql-wasm.wasm')
      const initSqlJs = require('sql.js/dist/sql-wasm.js')
      return initSqlJs({ locateFile: () => wasmPath })
    },
    loadBytes() {
      const userDataPath = app.getPath('userData')
      dbPath = path.join(userDataPath, 'budget.db')
      if (fs.existsSync(dbPath)) return fs.readFileSync(dbPath)
      return null
    },
    persistBytes(data) {
      if (!dbPath) return
      fs.writeFileSync(dbPath, Buffer.from(data))
    },
  })
}
