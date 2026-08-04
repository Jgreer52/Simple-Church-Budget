// ============================================================
// RENDERER ENTRY POINT
// ============================================================

import './app.css'
import appIconUrl from './app-icon.png'

const appEl = document.getElementById('app')
let _cleanupMenuAction = null  // tracks native menu action listener across renderMainApp calls

// ── Bootstrap ────────────────────────────────────────────────

async function boot() {
  try {
    if (window.__androidApiReady) await window.__androidApiReady
    if (!window.api) {
      appEl.innerHTML = `<div style="padding:40px; color:#c5221f; font-family:system-ui;">
        <h2>Startup Error</h2>
        <p>The app bridge failed to load. Please restart the application.</p>
        <pre style="font-size:12px; background:#f5f5f5; padding:12px; border-radius:6px;">
window.api is undefined — bridge initialization failed.</pre>
      </div>`
      return
    }

    let status
    try {
      status = await window.api.auth.status()
    } catch (err) {
      renderError('Could not check auth status: ' + err.message)
      return
    }

    if (!status.authenticated) {
      renderLoginScreen()
    } else {
      await routeToBudget(status)
    }
  } catch (err) {
    renderError('Critical startup failure: ' + err.message)
    console.error('Boot failure:', err)
  }
}

// ── Error screen ──────────────────────────────────────────────

function renderError(message) {
  appEl.innerHTML = `<div style="padding:40px; color:#c5221f; font-family:system-ui;">
    <h2>Error</h2><p>${escapeHtml(message)}</p>
    <button onclick="location.reload()" style="margin-top:16px; padding:10px 20px; cursor:pointer;">
      Retry
    </button>
  </div>`
}

// ── Login Screen ──────────────────────────────────────────────

function renderLoginScreen() {
  appEl.innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        <div class="login-logo">⛪</div>
        <h1>Simple Church Budget</h1>

        <p class="login-desc">Sign in with your Google account to access the budget system.</p>
        <button id="login-btn" class="login-btn">
          <svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg">
            <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
            <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
            <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
            <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 6.29C4.672 4.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
          </svg>
          Sign in with Google
        </button>
        <div id="login-err" class="login-err" style="display:none;"></div>
        <p class="login-note">
          Your data lives in your own Google Sheet.<br>
          This app never stores your financial data on any external server.
        </p>
      </div>
    </div>
  `

  document.getElementById('login-btn').addEventListener('click', async () => {
    const btn = document.getElementById('login-btn')
    btn.disabled = true
    btn.textContent = 'Opening browser…'

    const result = await window.api.auth.login()
    if (result.ok) {
      await routeToBudget({ user: result.user, online: true, pendingChanges: 0, authenticated: true })
    } else {
      btn.disabled = false
      btn.innerHTML = `<svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg">
        <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
        <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
        <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
        <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 6.29C4.672 4.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
      </svg> Sign in with Google`
      const errEl = document.getElementById('login-err')
      errEl.textContent = result.error || 'Sign-in failed. Please try again.'
      errEl.style.display = ''
    }
  })
}

// ── Main App Shell ────────────────────────────────────────────

async function renderMainApp(status) {
  appEl.innerHTML = `
    <div class="chrome">
      <div class="titlebar">
        <div class="titlebar-left">
          <img src="${appIconUrl}" alt="" class="titlebar-icon">
          <span class="titlebar-title">Simple Church Budget</span>
        </div>
        <div class="titlebar-right">
          <span id="offline-badge" class="offline-badge" style="display:none;">● Offline</span>
          <span id="pending-badge" class="pending-badge" style="display:none;"></span>
          <button id="sync-btn" class="icon-btn" title="Sync now">↻</button>
          <div class="header-menu">
            <button id="menu-btn" class="icon-btn" title="Menu" aria-haspopup="true" aria-expanded="false">☰</button>
            <div id="menu-dropdown" class="menu-dropdown" style="display:none;">
              <div id="menu-user-name" class="menu-user-name"></div>
              <button id="logout-btn" class="menu-logout-btn">Sign out</button>
            </div>
          </div>
        </div>
      </div>
      <div id="sync-bar" class="sync-bar" style="display:none;">
        <div id="sync-bar-inner" class="sync-bar-inner" style="width:0%"></div>
      </div>
      <div id="console-wrap" class="console-wrap">
        <div id="console-content" class="console-content">
          <div class="console-loading">Loading…</div>
        </div>
      </div>
    </div>
  `

  if (status.user) {
    document.getElementById('menu-user-name').textContent = status.user.name || status.user.email
  }

  if (!status.online) document.getElementById('offline-badge').style.display = ''

  if (status.pendingChanges > 0) {
    const pb = document.getElementById('pending-badge')
    pb.textContent = `${status.pendingChanges} pending`
    pb.style.display = ''
  }

  document.getElementById('sync-btn').addEventListener('click', async () => {
    const btn = document.getElementById('sync-btn')
    btn.disabled = true
    btn.classList.add('spinning')
    const result = await window.api.sync.now()
    btn.disabled = false
    btn.classList.remove('spinning')
    if (!result.ok) showToast('Sync failed: ' + (result.error || 'Unknown error'), 'error')
    else showToast('Synced successfully', 'ok')
  })

  const menuBtn = document.getElementById('menu-btn')
  const menuDropdown = document.getElementById('menu-dropdown')
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    const isOpen = menuDropdown.style.display !== 'none'
    menuDropdown.style.display = isOpen ? 'none' : ''
    menuBtn.setAttribute('aria-expanded', String(!isOpen))
  })
  document.addEventListener('click', (e) => {
    if (!menuDropdown.contains(e.target) && e.target !== menuBtn) {
      menuDropdown.style.display = 'none'
      menuBtn.setAttribute('aria-expanded', 'false')
    }
  })

  document.getElementById('logout-btn').addEventListener('click', async () => {
    if (!confirm('Sign out of Simple Church Budget?')) return
    await window.api.auth.logout()
    renderLoginScreen()
  })

  // ── Native File menu actions ────────────────────────────
  if (_cleanupMenuAction) { _cleanupMenuAction(); _cleanupMenuAction = null }
  _cleanupMenuAction = window.api.onMenuAction(async (data) => {
    if (data.type === 'newBudget') {
      const budgets = await window.api.budgets.list().catch(() => [])
      renderBudgetSetup(status, budgets)
    } else if (data.type === 'addExisting') {
      openAddExistingBudgetDialog(status)
    } else if (data.type === 'openBudget') {
      const st = await window.api.auth.status()
      renderMainApp(st)
    } else if (data.type === 'manageBudgets') {
      openBudgetManager()
    }
  })

  window.api.sync.onStatus((msg) => {
    const bar   = document.getElementById('sync-bar')
    const inner = document.getElementById('sync-bar-inner')
    if (!bar) return
    if (msg.type === 'progress') {
      bar.style.display = ''
      inner.style.width = (msg.pct || 0) + '%'
    } else if (msg.type === 'complete') {
      inner.style.width = '100%'
      setTimeout(() => { bar.style.display = 'none'; inner.style.width = '0%' }, 800)
      window.api.auth.status().then(s => {
        const pb = document.getElementById('pending-badge')
        if (!pb) return
        if (s.pendingChanges > 0) { pb.textContent = `${s.pendingChanges} pending`; pb.style.display = '' }
        else pb.style.display = 'none'
      })
    } else if (msg.type === 'error') {
      bar.style.display = 'none'
    }
  })

  injectGoogleScriptShim()

  const setupTimeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('setup check timed out')), 5000)
  )
  try {
    const setupResult = await Promise.race([
      window.api.sheets('consoleCheckSetupNeeded'),
      setupTimeout,
    ])
    if (setupResult.ok && setupResult.data && setupResult.data.setupNeeded) {
      loadSetupWizard()
    } else {
      loadConsoleHtml()
    }
  } catch (err) {
    console.warn('consoleCheckSetupNeeded failed, loading console anyway:', err.message)
    loadConsoleHtml()
  }
}

// ── Budget routing ────────────────────────────────────────────

async function routeToBudget(status) {
  let budgets
  try {
    budgets = await window.api.budgets.list()
  } catch (err) {
    renderError('Could not load budget list: ' + err.message)
    return
  }

  if (budgets.length === 0) {
    renderBudgetSetup(status, [])
  } else if (budgets.length === 1) {
    const result = await window.api.budgets.setActive(budgets[0].id)
    if (result && !result.ok) { renderError('Could not activate budget: ' + result.error); return }
    renderMainApp(status)
  } else {
    renderBudgetPicker(status, budgets)
  }
}

function renderBudgetPicker(status, budgets, opts = {}) {
  const sorted = [...budgets].sort((a, b) =>
    (b.lastOpened || '').localeCompare(a.lastOpened || ''))
  const canGoBack = !!opts.returnToConsole

  appEl.innerHTML = `
    <div class="login-wrap">
      <div class="login-card" style="max-width:520px; width:100%;">
        <div class="login-logo">📊</div>
        <h1>${canGoBack ? 'Manage Budgets' : 'Select a Budget'}</h1>
        <p class="login-desc">${canGoBack ? 'Open, or permanently delete, a budget.' : 'Choose which budget to open.'}</p>
        <div id="budget-list" style="margin:20px 0; display:flex; flex-direction:column; gap:10px;">
          ${sorted.map(b => `
            <div class="budget-row" data-id="${escapeHtml(b.id)}" data-name="${escapeHtml(b.name)}"
                 style="padding:14px 16px; border:1px solid #e0e0e0; border-radius:10px; background:#fafafa;">
              <div style="display:flex; align-items:center; gap:12px;">
                <div style="flex:1; min-width:0;">
                  <div style="font-weight:600; font-size:15px; color:#202124; white-space:nowrap;
                              overflow:hidden; text-overflow:ellipsis;">${escapeHtml(b.name)}</div>
                  <div style="font-size:12px; color:#5f6368; margin-top:2px;">
                    ${b.lastOpened ? 'Last opened ' + new Date(b.lastOpened).toLocaleDateString() : 'Never opened'}
                  </div>
                </div>
                <button class="open-budget-btn login-btn"
                        data-id="${escapeHtml(b.id)}"
                        style="padding:8px 18px; font-size:14px; white-space:nowrap; min-width:90px; width:auto; flex-shrink:0;">
                  Open →
                </button>
                <button class="delete-budget-btn"
                        data-id="${escapeHtml(b.id)}"
                        title="Delete this budget"
                        style="padding:8px 10px; font-size:14px; background:none; border:1px solid #f4b8b3;
                               color:#c5221f; border-radius:8px; cursor:pointer; flex-shrink:0;">
                  🗑
                </button>
              </div>
              <div class="delete-confirm" style="display:none; margin-top:12px; padding-top:12px; border-top:1px solid #e0e0e0;">
                <p style="font-size:13px; color:#c5221f; margin-bottom:8px;">
                  This permanently deletes the Google Sheet file too. Type <strong>${escapeHtml(b.name)}</strong> to confirm.
                </p>
                <input class="delete-confirm-input" type="text" autocomplete="off"
                       style="width:100%; box-sizing:border-box; padding:8px 10px; font-size:14px;
                              border:1px solid #c4c7c5; border-radius:6px; outline:none; margin-bottom:8px;">
                <div style="display:flex; gap:8px;">
                  <button class="delete-confirm-btn" disabled
                          style="flex:1; padding:9px; font-size:13px; font-weight:600; background:#c5221f;
                                 color:white; border:none; border-radius:6px; cursor:not-allowed; opacity:0.5;">
                    Delete Permanently
                  </button>
                  <button class="delete-cancel-btn"
                          style="padding:9px 14px; font-size:13px; background:#f1f3f4; color:#3c4043;
                                 border:none; border-radius:6px; cursor:pointer;">
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          `).join('')}
        </div>
        <button id="create-new-from-picker"
                style="width:100%; padding:10px; background:transparent;
                       border:2px dashed #1a73e8; border-radius:8px;
                       color:#1a73e8; font-size:14px; font-weight:600; cursor:pointer;">
          + Create New Budget
        </button>
        ${canGoBack ? `
          <button id="back-to-console-from-picker"
                  style="width:100%; padding:10px; background:transparent; border:none;
                         color:#1a73e8; font-size:14px; cursor:pointer; text-decoration:underline; margin-top:8px;">
            ← Back to Console
          </button>
        ` : ''}
        <div id="picker-err" style="display:none; margin-top:12px;"></div>
        <div id="picker-warn" style="display:none; margin-top:12px;"></div>
      </div>
    </div>
  `

  appEl.querySelectorAll('.open-budget-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id
      btn.disabled = true
      btn.textContent = 'Opening…'
      const result = await window.api.budgets.setActive(id)
      if (result && !result.ok) {
        btn.disabled = false
        btn.textContent = 'Open →'
        document.getElementById('picker-err').innerHTML =
          `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;color:#c5221f;font-size:13px;">
            ${escapeHtml(result.error || 'Failed to open budget')}
          </div>`
        document.getElementById('picker-err').style.display = ''
        return
      }
      renderMainApp(status)
    })
  })

  appEl.querySelectorAll('.delete-budget-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const row = btn.closest('.budget-row')
      row.querySelector('.delete-confirm').style.display = ''
      row.querySelector('.delete-confirm-input').focus()
    })
  })

  appEl.querySelectorAll('.delete-cancel-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const row = btn.closest('.budget-row')
      row.querySelector('.delete-confirm').style.display = 'none'
      row.querySelector('.delete-confirm-input').value = ''
    })
  })

  appEl.querySelectorAll('.budget-row').forEach(row => {
    const expectedName = row.dataset.name
    const input = row.querySelector('.delete-confirm-input')
    const confirmBtn = row.querySelector('.delete-confirm-btn')
    input.addEventListener('input', () => {
      const match = input.value === expectedName
      confirmBtn.disabled = !match
      confirmBtn.style.opacity = match ? '1' : '0.5'
      confirmBtn.style.cursor = match ? 'pointer' : 'not-allowed'
    })
    confirmBtn.addEventListener('click', async () => {
      if (input.value !== expectedName) return
      confirmBtn.disabled = true
      confirmBtn.textContent = 'Deleting…'
      const result = await window.api.budgets.remove(row.dataset.id)
      const errDiv  = document.getElementById('picker-err')
      const warnDiv = document.getElementById('picker-warn')
      if (!result || !result.ok) {
        errDiv.innerHTML = `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;color:#c5221f;font-size:13px;">
          ${escapeHtml((result && result.error) || 'Failed to delete budget')}
        </div>`
        errDiv.style.display = ''
        confirmBtn.disabled = false
        confirmBtn.textContent = 'Delete Permanently'
        return
      }
      if (result.warning) {
        warnDiv.innerHTML = `<div style="background:#fef7e0;border-radius:6px;padding:10px 12px;color:#8a6d00;font-size:13px;">
          ${escapeHtml(result.warning)}
        </div>`
        warnDiv.style.display = ''
      }
      const remaining = await window.api.budgets.list().catch(() => [])
      renderBudgetPicker(status, remaining, opts)
    })
  })

  document.getElementById('create-new-from-picker').addEventListener('click', () => {
    renderBudgetSetup(status, budgets)
  })

  const backBtn = document.getElementById('back-to-console-from-picker')
  if (backBtn) backBtn.addEventListener('click', () => renderMainApp(status))
}

// Reachable on demand (Electron File menu, Android Settings button) so
// budgets can be reviewed/deleted even when there's only one, which the
// startup router would otherwise auto-open without ever showing this screen.
async function openBudgetManager() {
  const status = await window.api.auth.status()
  const budgets = await window.api.budgets.list().catch(() => [])
  renderBudgetPicker(status, budgets, { returnToConsole: true })
}
window.openBudgetManager = openBudgetManager

function renderBudgetSetup(status, existingBudgets) {
  appEl.innerHTML = `
    <div class="login-wrap">
      <div class="login-card" style="max-width:480px; width:100%;">
        <div class="login-logo">📊</div>
        <h1>Create New Budget</h1>
        <p class="login-desc">
          Give your budget a name. A new Google Sheet will be created in your Drive
          and you can set it up from there.
        </p>
        <div style="margin:20px 0; text-align:left;">
          <label style="display:block; font-size:13px; font-weight:600; color:#202124; margin-bottom:6px;">
            Budget Name
          </label>
          <input id="budget-name-input" type="text" autocomplete="off"
                 placeholder="e.g. Franklin Creek Baptist 2025"
                 style="width:100%; box-sizing:border-box; padding:10px 12px; font-size:15px;
                        border:1px solid #c4c7c5; border-radius:8px; outline:none;
                        font-family:system-ui;">
        </div>
        <div id="create-err" style="display:none; margin-bottom:12px;"></div>
        <button id="create-budget-btn" class="login-btn" style="width:100%; margin-bottom:12px;">
          Create Budget
        </button>
        ${existingBudgets.length ? `
          <button id="back-to-picker"
                  style="width:100%; padding:10px; background:transparent; border:none;
                         color:#1a73e8; font-size:14px; cursor:pointer; text-decoration:underline;">
            ← Back to Budget List
          </button>
        ` : ''}
        <p class="login-note" style="margin-top:16px;">
          Your budget data will be stored in Google Sheets — in your own Google Drive account.
        </p>
      </div>
    </div>
  `

  const nameInput = document.getElementById('budget-name-input')
  const createBtn = document.getElementById('create-budget-btn')
  const errDiv    = document.getElementById('create-err')

  nameInput.focus()

  nameInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') createBtn.click()
  })

  createBtn.addEventListener('click', async () => {
    const name = nameInput.value.trim()
    if (!name) {
      errDiv.innerHTML = `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;
        color:#c5221f;font-size:13px;">Please enter a budget name.</div>`
      errDiv.style.display = ''
      nameInput.focus()
      return
    }

    createBtn.disabled = true
    createBtn.textContent = 'Creating…'
    errDiv.style.display = 'none'

    const result = await window.api.budgets.create(name)
    if (result.ok) {
      renderMainApp(status)
    } else {
      createBtn.disabled = false
      createBtn.textContent = 'Create Budget'
      errDiv.innerHTML = `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;
        color:#c5221f;font-size:13px;">${escapeHtml(result.error || 'Failed to create budget')}</div>`
      errDiv.style.display = ''
    }
  })

  const backBtn = document.getElementById('back-to-picker')
  if (backBtn) {
    backBtn.addEventListener('click', () => renderBudgetPicker(status, existingBudgets))
  }
}

// ── Add Existing Budget Dialog ────────────────────────────────

function openAddExistingBudgetDialog(status) {
  const existing = document.getElementById('add-existing-overlay')
  if (existing) existing.remove()

  const overlay = document.createElement('div')
  overlay.id = 'add-existing-overlay'
  overlay.style.cssText = [
    'position:fixed','inset:0','z-index:9200',
    'background:rgba(0,0,0,0.5)',
    'display:flex','align-items:center','justify-content:center',
  ].join(';')

  const panel = document.createElement('div')
  panel.style.cssText = [
    'background:#fff','border-radius:12px',
    'width:min(500px,94vw)','padding:28px',
    'box-shadow:0 8px 40px rgba(0,0,0,.25)',
    'font-family:system-ui','box-sizing:border-box',
  ].join(';')

  panel.innerHTML = `
    <h3 style="margin:0 0 8px;font-size:18px;color:#202124;">Open from Google Drive</h3>
    <p style="margin:0 0 18px;font-size:13px;color:#5f6368;line-height:1.5;">
      Paste the Google Sheets URL or spreadsheet ID from your Drive.
      The sheet must be accessible by your signed-in Google account.
    </p>
    <label style="display:block;font-size:13px;font-weight:600;color:#202124;margin-bottom:5px;">
      Google Sheets URL or ID
    </label>
    <input id="aeb-url" type="text" autocomplete="off"
      placeholder="https://docs.google.com/spreadsheets/d/…"
      style="width:100%;box-sizing:border-box;padding:10px 12px;font-size:14px;
             border:1px solid #c4c7c5;border-radius:8px;font-family:system-ui;">
    <label style="display:block;font-size:13px;font-weight:600;color:#202124;
                  margin-top:14px;margin-bottom:5px;">
      Budget Name
    </label>
    <input id="aeb-name" type="text" autocomplete="off" placeholder="e.g. Main Church Budget 2024"
      style="width:100%;box-sizing:border-box;padding:10px 12px;font-size:14px;
             border:1px solid #c4c7c5;border-radius:8px;font-family:system-ui;">
    <div id="aeb-note" style="font-size:12px;color:#5f6368;margin-top:5px;">
      Name will be auto-filled when you validate the URL.
    </div>
    <div id="aeb-err" style="display:none;margin-top:12px;"></div>
    <div style="display:flex;gap:10px;margin-top:20px;">
      <button id="aeb-cancel"
        style="flex:1;padding:10px;background:#f1f3f4;color:#1a73e8;border:none;
               border-radius:8px;font-size:14px;cursor:pointer;">
        Cancel
      </button>
      <button id="aeb-validate"
        style="flex:1;padding:10px;background:#f1f3f4;color:#1a73e8;border:none;
               border-radius:8px;font-size:14px;cursor:pointer;">
        Validate
      </button>
      <button id="aeb-open" disabled
        style="flex:2;padding:10px;background:#1a73e8;color:#fff;border:none;
               border-radius:8px;font-size:14px;font-weight:600;cursor:pointer;opacity:0.5;">
        Open Budget
      </button>
    </div>
  `

  overlay.appendChild(panel)
  document.body.appendChild(overlay)
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove() })
  document.getElementById('aeb-url').focus()

  function extractId(input) {
    const urlMatch = input.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)
    if (urlMatch) return urlMatch[1]
    if (/^[a-zA-Z0-9-_]{20,}$/.test(input.trim())) return input.trim()
    return null
  }

  document.getElementById('aeb-cancel').addEventListener('click', () => overlay.remove())

  document.getElementById('aeb-validate').addEventListener('click', async () => {
    const rawInput = document.getElementById('aeb-url').value.trim()
    const id = extractId(rawInput)
    const errDiv = document.getElementById('aeb-err')
    errDiv.style.display = 'none'

    if (!id) {
      errDiv.innerHTML = `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;
        color:#c5221f;font-size:13px;">Could not find a spreadsheet ID in that URL. Paste the full Google Sheets URL or just the ID.</div>`
      errDiv.style.display = ''
      return
    }

    const btn = document.getElementById('aeb-validate')
    btn.disabled = true
    btn.textContent = 'Validating…'

    const result = await window.api.budgets.validate(id).catch(e => ({ ok: false, error: e.message }))
    btn.disabled = false
    btn.textContent = 'Validate'

    if (!result.ok) {
      errDiv.innerHTML = `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;
        color:#c5221f;font-size:13px;">${escapeHtml(result.error || 'Could not access that spreadsheet.')}</div>`
      errDiv.style.display = ''
      return
    }

    const nameInput = document.getElementById('aeb-name')
    if (!nameInput.value.trim() && result.title) nameInput.value = result.title
    document.getElementById('aeb-note').textContent = '✓ Spreadsheet found: ' + (result.title || id)
    document.getElementById('aeb-note').style.color = '#137333'

    const openBtn = document.getElementById('aeb-open')
    openBtn.disabled = false
    openBtn.style.opacity = '1'
    openBtn.dataset.sheetId = id
  })

  document.getElementById('aeb-open').addEventListener('click', async () => {
    const id = document.getElementById('aeb-open').dataset.sheetId
    if (!id) return
    const name = document.getElementById('aeb-name').value.trim() || 'Untitled Budget'
    const errDiv = document.getElementById('aeb-err')

    const openBtn = document.getElementById('aeb-open')
    openBtn.disabled = true
    openBtn.textContent = 'Opening…'

    const result = await window.api.budgets.addExisting({ id, name }).catch(e => ({ ok: false, error: e.message }))
    if (!result.ok) {
      openBtn.disabled = false
      openBtn.textContent = 'Open Budget'
      errDiv.innerHTML = `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;
        color:#c5221f;font-size:13px;">${escapeHtml(result.error || 'Failed to open budget')}</div>`
      errDiv.style.display = ''
      return
    }

    overlay.remove()
    const st = await window.api.auth.status()
    renderMainApp(st)
  })
}

// ── HTML fragment loader ──────────────────────────────────────
//
// Shared by loadConsoleHtml, loadSetupWizard, and openSplitDialog — all
// three fetch a standalone HTML file (originally written to stand alone,
// not to be embedded) and splice it into the running page: pull the
// <style> blocks out so they can be injected as <style> tags, pull the
// <script> blocks out so they can be run after the markup is in the DOM
// (inline scripts inserted via innerHTML don't execute), and hand back
// the markup and the script bodies for the caller to inject and run on
// its own terms — each call site still owns its target container, its
// error UI, and when exactly injectGoogleScriptShim() needs to run.

async function fetchHtmlFragment(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  const html = await response.text()

  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map(m => `<style>${m[1]}</style>`).join('\n')

  const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)
  const bodyContent = bodyMatch ? bodyMatch[1] : html

  const scripts = []
  const bodyNoScripts = bodyContent.replace(/<script[^>]*>([\s\S]*)<\/script>/gi, (_, code) => {
    scripts.push(code)
    return ''
  })

  return { html: styles + bodyNoScripts, scripts }
}

// Runs each extracted <script> block by appending it to document.body,
// which is what makes it actually execute (setting .innerHTML on markup
// containing a <script> tag does not run it). onError is called per
// failing block instead of throwing, so one bad block doesn't stop the
// rest from running.
function runFragmentScripts(scripts, onError) {
  for (const code of scripts) {
    try {
      const script = document.createElement('script')
      script.textContent = code
      document.body.appendChild(script)
    } catch (e) {
      if (onError) onError(e)
      else console.warn('Script block error:', e)
    }
  }
}

// ── google.script.run shim ────────────────────────────────────
//
// Console.html uses three calling patterns:
//
//   1. google.script.run.fnName(args)
//   2. google.script.run.withSuccessHandler(cb).fnName(args)
//   3. google.script.run.withSuccessHandler(cb).withFailureHandler(fb).fnName(args)
//   4. google.script.run.withFailureHandler(fb).withSuccessHandler(cb).fnName(args)  (rare)
//
// The previous Proxy approach couldn't handle pattern 3 because the second
// .with*Handler() call returned a new Proxy that lost track of the first
// handler.  The fix is a simple builder object that accumulates handlers
// and only resolves to a callable when you access an *unknown* property
// (i.e. the function name).
//
// showSplitDialog is intercepted here and rendered inline rather than
// being sent to the main process as a no-op.

function injectGoogleScriptShim() {
  if (window._shimInjected) return
  window._shimInjected = true

  // Build a runner that calls window.api.sheets and routes the result.
  function makeRunner(fnName, onSuccess, onFailure) {
    return function (...args) {
      // getSplitTarget() is called with no args from SplitDialog.html; inject the
      // captured row so it matches the desktop signature getSplitTarget(sheetRow).
      // saveSplit(allocations) is called with one arg; prepend the row so it
      // matches saveSplit(sheetRow, allocations).
      const callArgs =
        (fnName === 'getSplitTarget' && args.length === 0 && _splitTargetRow != null)
          ? [_splitTargetRow]
          : (fnName === 'saveSplit' && _splitTargetRow != null)
            ? [_splitTargetRow, ...args]
            : args
      function dispatchSheets(argList, successCb, failureCb) {
        window.api.sheets(fnName, ...argList)
          .then(result => {
            if (result && result.ok) {
              // Intercept "Bank config not found" from consoleImportCsv and walk
              // the user through setup, then automatically retry the import.
              if (fnName === 'consoleImportCsv' &&
                  result.data && result.data.error &&
                  result.data.error.includes('Bank config not found')) {
                const csvText    = argList[0] || ''
                const firstLine  = csvText.split(/\r?\n/)[0] || ''
                const csvHeaders = firstLine.split(',')
                  .map(h => h.replace(/^"|"$/g, '').trim()).filter(Boolean)
                openBankConfigDialog(
                  csvHeaders,
                  () => dispatchSheets(argList, successCb, failureCb),   // retry on save
                  () => { if (failureCb) failureCb(new Error('Bank config setup cancelled')) }
                )
                return
              }
              if (successCb) successCb(result.data)
            } else {
              const err = new Error((result && result.error) || 'Unknown error')
              if (failureCb) failureCb(err)
              else console.warn('Unhandled Sheets error:', fnName, err.message)
            }
          })
          .catch(err => {
            if (failureCb) failureCb(err)
            else console.warn('Unhandled Sheets exception:', fnName, err.message)
          })
      }
      dispatchSheets(callArgs, onSuccess, onFailure)
    }
  }

  // A builder that accumulates up to one success handler and one failure
  // handler, then exposes every function name as a property that returns
  // the corresponding runner.  Accessing any name that isn't a builder
  // method returns a runner — that's what lets pattern 3 work.
  function makeBuilder(successCb, failureCb) {
    const builder = {
      withSuccessHandler(cb) { return makeBuilder(cb, failureCb) },
      withFailureHandler(cb) { return makeBuilder(successCb, cb) },
    }

    // Intercept special cases before they reach the main process.
    // showSplitDialog: renders SplitDialog.html inline in a modal overlay.
    // showTreasurerConsole: called by SplitDialog.html's onSaved/cancel to
    //   return to the console — we just close the modal.
    builder.showSplitDialog = function (sheetRow) {
      openSplitDialog(sheetRow, successCb, failureCb)
    }
    builder.showTreasurerConsole = function () {
      closeSplitDialog()
      if (successCb) successCb()
    }

    // Return a Proxy so any OTHER property access yields a ready-to-call runner.
    return new Proxy(builder, {
      get(target, prop) {
        if (prop in target) return target[prop]
        // Unknown property = a Sheets function name: return a runner.
        return makeRunner(prop, successCb, failureCb)
      }
    })
  }

  window.google = {
    script: {
      run: makeBuilder(null, null),
      host: {
        // In Apps Script, host.close() closes the dialog. In the desktop app
        // it closes the split modal overlay.
        close() { closeSplitDialog() }
      }
    }
  }
}

// ── Inline Split Dialog ───────────────────────────────────────
//
// SplitDialog.html calls google.script.run.getSplitTarget() and
// google.script.run.getCategoryOptions() on load, then
// google.script.run.saveSplit(payload) on save, and finally
// google.script.run.showTreasurerConsole() to return to the console.
//
// We load the HTML into a modal overlay so the shim routes those calls
// through window.api.sheets exactly as the rest of the console does.
// The sheetRow is injected via a global _splitTargetRow so getSplitTarget()
// can be called without arguments (matching the Apps Script signature).

let _splitTargetRow = null

async function openSplitDialog(sheetRow, onSuccess, onFailure) {
  _splitTargetRow = sheetRow

  // Do NOT call onSuccess here — that would trigger Console.html's old
  // "sidebar will switch" handler. The modal appearing is its own feedback.

  // Build the modal overlay
  const overlay = document.createElement('div')
  overlay.id = 'split-dialog-overlay'
  overlay.style.cssText = [
    'position:fixed', 'inset:0', 'z-index:9000',
    'background:rgba(0,0,0,0.45)',
    'display:flex', 'align-items:center', 'justify-content:center',
  ].join(';')

  const panel = document.createElement('div')
  panel.id = 'split-dialog-panel'
  panel.style.cssText = [
    'background:#fff', 'border-radius:12px',
    'width:min(520px,94vw)', 'max-height:90vh',
    'overflow-y:auto', 'box-shadow:0 8px 40px rgba(0,0,0,.25)',
    'position:relative',
  ].join(';')

  // Loading state
  panel.innerHTML = '<div style="padding:32px; color:#5f6368; font-family:system-ui;">Loading split dialog…</div>'
  overlay.appendChild(panel)
  document.body.appendChild(overlay)

  // Close on backdrop click
  overlay.addEventListener('click', e => { if (e.target === overlay) closeSplitDialog() })

  try {
    const { html, scripts } = await fetchHtmlFragment('./SplitDialog.html')
    panel.innerHTML = html
    runFragmentScripts(scripts, (e) => console.warn('SplitDialog script error:', e))
  } catch (err) {
    panel.innerHTML = `
      <div style="padding:24px; font-family:system-ui;">
        <div style="color:#c5221f; margin-bottom:16px;">
          <strong>Could not load split dialog:</strong> ${escapeHtml(err.message)}
        </div>
        <button onclick="window._closeSplitDialog()"
          style="padding:10px 20px; background:#1a73e8; color:white; border:0; border-radius:6px; cursor:pointer;">
          Close
        </button>
      </div>`
    if (onFailure) onFailure(err)
  }

  // Expose close globally so the error button above can call it
  window._closeSplitDialog = closeSplitDialog
}

function closeSplitDialog() {
  const overlay = document.getElementById('split-dialog-overlay')
  if (overlay) overlay.remove()
  _splitTargetRow = null
}

// ── Bank Config Setup Dialog ──────────────────────────────────
//
// Opened automatically when consoleImportCsv returns a "Bank config not found"
// error. Shows the CSV's own column headers so the user can identify the right
// names, saves the config to the spreadsheet, then retries the import.

function openBankConfigDialog(csvHeaders, onSaved, onCancelled) {
  const existing = document.getElementById('bank-config-overlay')
  if (existing) existing.remove()

  const overlay = document.createElement('div')
  overlay.id = 'bank-config-overlay'
  overlay.style.cssText = [
    'position:fixed', 'inset:0', 'z-index:9100',
    'background:rgba(0,0,0,0.55)',
    'display:flex', 'align-items:center', 'justify-content:center',
  ].join(';')

  function field(id, label, placeholder, hint) {
    return `<div>
      <label style="display:block;font-size:13px;font-weight:600;color:#202124;margin-bottom:3px;">${label}</label>
      <input id="${id}" type="text" placeholder="${escapeHtml(placeholder)}"
        style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #c4c7c5;
               border-radius:6px;font-size:13px;">
      <div style="font-size:11px;color:#5f6368;margin-top:3px;">${hint}</div>
    </div>`
  }

  const headerPreview = csvHeaders.length
    ? `<div style="background:#f0f4ff;border:1px solid #c5d3f0;border-radius:6px;
                   padding:10px 12px;margin-bottom:16px;font-size:12px;color:#1a1a6e;">
         <strong>Column headers found in your CSV:</strong><br>
         <span style="font-family:monospace;">${escapeHtml(csvHeaders.join('  |  '))}</span>
       </div>`
    : ''

  const panel = document.createElement('div')
  panel.style.cssText = [
    'background:#fff', 'border-radius:12px',
    'width:min(520px,96vw)', 'max-height:92vh',
    'overflow-y:auto', 'padding:24px',
    'box-shadow:0 8px 40px rgba(0,0,0,.3)',
    'font-family:system-ui', 'box-sizing:border-box',
  ].join(';')

  panel.innerHTML = `
    <h3 style="margin:0 0 6px 0;font-size:17px;color:#202124;">Bank Statement Setup</h3>
    <p style="margin:0 0 14px 0;font-size:13px;color:#5f6368;line-height:1.5;">
      Tell the app which column in your bank's CSV contains each piece of data.
      Use the exact column header name (copy it from the list below).
    </p>
    ${headerPreview}
    <div style="display:grid;gap:12px;">
      ${field('bc-date',   'Date Column *',        'Post Date',    'The column that contains the transaction date.')}
      ${field('bc-desc',   'Description Column *', 'Description',  'The column that contains the merchant or payee name.')}
      ${field('bc-debit',  'Debit Column *',        'Debit',        'The column for money going out (expenses). Use the Amount column name if your bank uses a single amount column.')}
      ${field('bc-credit', 'Credit Column',         'Credit',       'The column for money coming in (deposits). Leave blank if your bank uses one amount column with negative values for credits.')}
      ${field('bc-check',  'Check # Column',        'Check',        'Optional — the column for check numbers.')}
    </div>
    <div id="bc-err" style="margin-top:12px;"></div>
    <div style="display:flex;gap:8px;margin-top:20px;">
      <button id="bc-cancel"
        style="flex:1;padding:10px;background:#f1f3f4;color:#1a73e8;border:0;border-radius:6px;cursor:pointer;font-size:14px;">
        Cancel
      </button>
      <button id="bc-save"
        style="flex:2;padding:10px;background:#1a73e8;color:#fff;border:0;border-radius:6px;cursor:pointer;font-size:14px;font-weight:600;">
        Save &amp; Continue Import
      </button>
    </div>
  `
  overlay.appendChild(panel)
  document.body.appendChild(overlay)

  // Pre-fill defaults that match consoleImportCsv's own fallbacks
  document.getElementById('bc-date').value   = 'Post Date'
  document.getElementById('bc-desc').value   = 'Description'
  document.getElementById('bc-debit').value  = 'Debit'
  document.getElementById('bc-credit').value = 'Credit'
  document.getElementById('bc-check').value  = 'Check'

  // Auto-match defaults against actual CSV headers (case-insensitive)
  if (csvHeaders.length) {
    const lower = csvHeaders.map(h => h.toLowerCase())
    const match = (candidates) => csvHeaders.find((_, i) => candidates.some(c => lower[i].includes(c))) || ''
    const dateMatch  = match(['date', 'posted', 'post date', 'transaction date', 'trans date'])
    const descMatch  = match(['description', 'merchant', 'payee', 'details', 'memo', 'narrative'])
    const debitMatch = match(['debit', 'withdrawal', 'charge', 'amount'])
    const creditMatch= match(['credit', 'deposit'])
    const checkMatch = match(['check', 'ref', 'reference'])
    if (dateMatch)   document.getElementById('bc-date').value   = dateMatch
    if (descMatch)   document.getElementById('bc-desc').value   = descMatch
    if (debitMatch)  document.getElementById('bc-debit').value  = debitMatch
    if (creditMatch) document.getElementById('bc-credit').value = creditMatch
    if (checkMatch)  document.getElementById('bc-check').value  = checkMatch
  }

  document.getElementById('bc-cancel').addEventListener('click', () => {
    overlay.remove()
    if (onCancelled) onCancelled()
  })

  document.getElementById('bc-save').addEventListener('click', async () => {
    const cfg = {
      'Date Column':        document.getElementById('bc-date').value.trim(),
      'Description Column': document.getElementById('bc-desc').value.trim(),
      'Debit Column':       document.getElementById('bc-debit').value.trim(),
      'Credit Column':      document.getElementById('bc-credit').value.trim(),
      'Check Column':       document.getElementById('bc-check').value.trim(),
    }
    if (!cfg['Date Column'] || !cfg['Description Column'] || !cfg['Debit Column']) {
      document.getElementById('bc-err').innerHTML =
        '<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;color:#c5221f;font-size:13px;">' +
        'Date Column, Description Column, and Debit Column are required.</div>'
      return
    }
    const btn = document.getElementById('bc-save')
    btn.disabled = true
    btn.textContent = 'Saving…'
    try {
      const result = await window.api.sheets('saveBankConfig', cfg)
      if (result && result.ok) {
        overlay.remove()
        if (onSaved) onSaved()
      } else {
        document.getElementById('bc-err').innerHTML =
          `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;color:#c5221f;font-size:13px;">
            Save failed: ${escapeHtml((result && result.error) || 'Unknown error')}
          </div>`
        btn.disabled = false
        btn.textContent = 'Save & Continue Import'
      }
    } catch (err) {
      document.getElementById('bc-err').innerHTML =
        `<div style="background:#fce8e6;border-radius:6px;padding:10px 12px;color:#c5221f;font-size:13px;">
          Error: ${escapeHtml(err.message)}
        </div>`
      btn.disabled = false
      btn.textContent = 'Save & Continue Import'
    }
  })
}


// ── Setup Wizard loader ───────────────────────────────────────

async function loadSetupWizard() {
  const container = document.getElementById('console-content')
  if (!container) {
    console.error('loadSetupWizard: #console-content not found in DOM')
    return
  }
  container.innerHTML = '<div style="padding:24px; color:#5f6368; font-family:system-ui;">Loading setup wizard…</div>'
  try {
    const { html, scripts } = await fetchHtmlFragment('./setup-wizard.html')
    container.innerHTML = html
    runFragmentScripts(scripts, (e) => console.warn('Wizard script error:', e))

    window.onWizardComplete = () => {
      container.innerHTML = '<div class="console-loading">Loading console…</div>'
      loadConsoleHtml()
    }
  } catch (err) {
    container.innerHTML = `<div style="padding:32px; color:#c5221f; font-family:system-ui;">
      <strong>Could not load setup wizard:</strong> ${err.message}<br><br>
      <button onclick="loadConsoleHtml()" style="padding:10px 20px; background:#1a73e8;
        color:white; border:none; border-radius:6px; cursor:pointer;">
        Skip Setup — Open Console
      </button>
    </div>`
    window.loadConsoleHtml = loadConsoleHtml
  }
}

// Exposed unconditionally (not just on error) so Console.html's Settings
// screen can offer a "Re-run Setup Wizard" button — re-entering guided setup
// this way is a pure client-side fragment swap, no Sheets data involved, so
// it works regardless of whether consoleCheckSetupNeeded() already found a
// year tab and routed straight to the console on boot.
window.loadSetupWizard = loadSetupWizard

// ── Console HTML loader ───────────────────────────────────────

async function loadConsoleHtml() {
  const container = document.getElementById('console-content')
  if (!container) {
    console.error('loadConsoleHtml: #console-content not found in DOM')
    return
  }
  container.innerHTML = '<div style="padding:24px; color:#5f6368; font-family:system-ui;">Loading console…</div>'

  try {
    const { html, scripts } = await fetchHtmlFragment('./Console.html')

    // Inject HTML first so the DOM is ready before scripts run.
    // Console.html's script references DOM elements immediately on execution.
    container.innerHTML = html

    // The shim must be in place before Console's scripts run, because
    // Console.html calls google.script.run at the bottom of its script block
    // (checkSetupOnLoad / refreshStatus).  injectGoogleScriptShim() is
    // idempotent so calling it again here is safe.
    injectGoogleScriptShim()

    runFragmentScripts(scripts, (e) => {
      console.error('Console.html script block error:', e)
      container.insertAdjacentHTML('afterbegin',
        `<div style="background:#fce8e6;border:1px solid #f4b8b3;border-radius:6px;
          padding:10px 14px;margin:8px;color:#c5221f;font-size:13px;font-family:system-ui;">
          <strong>Script error (check DevTools console):</strong> ${escapeHtml(String(e))}
        </div>`)
    })
  } catch (err) {
    console.error('loadConsoleHtml failed:', err)
    container.innerHTML = `
      <div style="padding:32px; font-family:system-ui;">
        <div style="background:#fce8e6; border:1px solid #f4b8b3; border-radius:8px; padding:20px; color:#c5221f; margin-bottom:16px;">
          <strong>Could not load Console.html</strong><br><br>
          ${escapeHtml(err.message)}
        </div>
        <p style="color:#5f6368; font-size:14px;">
          Make sure <code>Console.html</code> is in the <code>public/</code> directory
          (dev mode) or <code>dist/</code> (production).
        </p>
        <button onclick="loadConsoleHtml()"
          style="margin-top:8px; padding:10px 20px; background:#1a73e8; color:white; border:0; border-radius:6px; cursor:pointer; font-size:14px;">
          Retry
        </button>
      </div>
    `
    window.loadConsoleHtml = loadConsoleHtml
  }
}

// ── Toast notifications ───────────────────────────────────────

function showToast(message, type = 'ok') {
  const existing = document.getElementById('toast')
  if (existing) existing.remove()
  const toast = document.createElement('div')
  toast.id = 'toast'
  toast.style.cssText = `
    position:fixed; bottom:24px; right:24px; z-index:9999;
    background:${type === 'ok' ? '#137333' : '#c5221f'}; color:white;
    padding:12px 20px; border-radius:8px; font-size:14px; font-family:system-ui;
    box-shadow:0 4px 16px rgba(0,0,0,.2); opacity:1; transition:opacity 0.4s;
  `
  toast.textContent = message
  document.body.appendChild(toast)
  setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 400) }, 3000)
}

// ── Utilities ─────────────────────────────────────────────────

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
}

// ── Start ─────────────────────────────────────────────────────
boot()
