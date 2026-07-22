// ============================================================
// BUDGET LIST STORE — Android
// Replaces src/main/budgets.js (which uses fs + app.getPath).
// Data stored in @capacitor/preferences.
// ============================================================

import { Preferences } from '@capacitor/preferences'

const KEY = 'budgets-store'

async function read() {
  const { value } = await Preferences.get({ key: KEY })
  try { return value ? JSON.parse(value) : { lastActiveId: null, budgets: [] } }
  catch { return { lastActiveId: null, budgets: [] } }
}

async function write(store) {
  await Preferences.set({ key: KEY, value: JSON.stringify(store) })
}

export async function listBudgets() {
  return (await read()).budgets
}

export async function getLastActiveId() {
  return (await read()).lastActiveId || null
}

export async function addBudget({ id, name }) {
  const store = await read()
  const now = new Date().toISOString()
  // Avoid duplicate entries
  if (!store.budgets.find(b => b.id === id)) {
    store.budgets.push({ id, name, createdAt: now, lastOpened: now })
  }
  store.lastActiveId = id
  await write(store)
}

export async function setLastActive(id) {
  const store = await read()
  store.lastActiveId = id
  const b = store.budgets.find(b => b.id === id)
  if (b) b.lastOpened = new Date().toISOString()
  await write(store)
}

export async function removeBudget(id) {
  const store = await read()
  store.budgets = store.budgets.filter(b => b.id !== id)
  if (store.lastActiveId === id) {
    store.lastActiveId = store.budgets.length
      ? store.budgets[store.budgets.length - 1].id
      : null
  }
  await write(store)
}
