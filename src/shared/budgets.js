// ============================================================
// BUDGET LIST STORE — shared logic
// ============================================================
// Manages the list of known budget spreadsheets. Each entry:
// { id, name, createdAt, lastOpened }. Storage is platform-specific
// (Node fs vs Capacitor Preferences) via configureBudgetStore(adapter),
// where adapter = { load(): string|Promise<string>, save(json): void|Promise<void> }.

let _adapter = null
export function configureBudgetStore(adapter) { _adapter = adapter }

async function read() {
  try {
    const raw = await _adapter.load()
    return raw ? JSON.parse(raw) : { lastActiveId: null, budgets: [] }
  } catch {
    return { lastActiveId: null, budgets: [] }
  }
}

async function write(store) {
  await _adapter.save(JSON.stringify(store, null, 2))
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
  // Avoid duplicate entries (e.g. a UI double-submit)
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
