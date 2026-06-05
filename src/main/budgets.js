// Manages the list of known budget spreadsheets stored in userData/budgets.json.
// Each entry: { id, name, createdAt, lastOpened }

import { app } from 'electron'
import path from 'path'
import fs from 'fs'

function storePath() {
  return path.join(app.getPath('userData'), 'budgets.json')
}

function read() {
  try { return JSON.parse(fs.readFileSync(storePath(), 'utf8')) }
  catch { return { lastActiveId: null, budgets: [] } }
}

function write(store) {
  fs.writeFileSync(storePath(), JSON.stringify(store, null, 2), 'utf8')
}

export function listBudgets() {
  return read().budgets
}

export function getLastActiveId() {
  return read().lastActiveId || null
}

export function addBudget({ id, name }) {
  const store = read()
  const now = new Date().toISOString()
  store.budgets.push({ id, name, createdAt: now, lastOpened: now })
  store.lastActiveId = id
  write(store)
}

export function setLastActive(id) {
  const store = read()
  store.lastActiveId = id
  const b = store.budgets.find(b => b.id === id)
  if (b) b.lastOpened = new Date().toISOString()
  write(store)
}

export function removeBudget(id) {
  const store = read()
  store.budgets = store.budgets.filter(b => b.id !== id)
  if (store.lastActiveId === id) {
    store.lastActiveId = store.budgets.length
      ? store.budgets[store.budgets.length - 1].id
      : null
  }
  write(store)
}
