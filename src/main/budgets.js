// Manages the list of known budget spreadsheets stored in userData/budgets.json.
// Schema + read/write logic lives in src/shared/budgets.js; this file only
// supplies the Node fs storage adapter.

import { app } from 'electron'
import path from 'path'
import fs from 'fs'
import { configureBudgetStore } from '../shared/budgets.js'

export * from '../shared/budgets.js'

function storePath() {
  return path.join(app.getPath('userData'), 'budgets.json')
}

configureBudgetStore({
  load()      { return fs.readFileSync(storePath(), 'utf8') },
  save(json)  { fs.writeFileSync(storePath(), json, 'utf8') },
})
