// ============================================================
// BUDGET LIST STORE — Android
// Schema + read/write logic lives in src/shared/budgets.js; this file only
// supplies the Capacitor Preferences storage adapter.
// ============================================================

import { Preferences } from '@capacitor/preferences'
import { configureBudgetStore } from '../shared/budgets.js'

export * from '../shared/budgets.js'

const KEY = 'budgets-store'

configureBudgetStore({
  async load() {
    const { value } = await Preferences.get({ key: KEY })
    return value
  },
  async save(json) {
    await Preferences.set({ key: KEY, value: json })
  },
})
