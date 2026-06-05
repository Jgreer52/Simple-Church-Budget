// ============================================================
// GOOGLE OAUTH 2.0 — Desktop (PKCE + loopback)
// Token storage uses Electron safeStorage (Windows DPAPI) —
// no native addons required, no keytar dependency.
// ============================================================

import { shell, safeStorage, app } from 'electron'
import http from 'http'
import crypto from 'crypto'
import { URL } from 'url'
import path from 'path'
import fs from 'fs'
import { GOOGLE_CLOUD } from '../shared/constants.js'

// ── Token storage — Electron safeStorage (DPAPI on Windows) ──
// Tokens are encrypted with the OS user's credentials and
// stored in a plain file. Only this Windows user can decrypt.

function getTokenFilePath() {
  return path.join(app.getPath('userData'), 'auth.enc')
}

async function saveTokens(tokens) {
  const json = JSON.stringify(tokens)
  if (safeStorage.isEncryptionAvailable()) {
    const encrypted = safeStorage.encryptString(json)
    fs.writeFileSync(getTokenFilePath(), encrypted)
  } else {
    // Fallback: plain JSON (development / unsupported OS)
    fs.writeFileSync(getTokenFilePath(), json, 'utf8')
  }
}

async function loadTokens() {
  const filePath = getTokenFilePath()
  if (!fs.existsSync(filePath)) return null
  try {
    const fileData = fs.readFileSync(filePath)
    if (safeStorage.isEncryptionAvailable()) {
      const json = safeStorage.decryptString(fileData)
      return JSON.parse(json)
    } else {
      return JSON.parse(fileData.toString('utf8'))
    }
  } catch {
    return null
  }
}

async function clearTokens() {
  const filePath = getTokenFilePath()
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
}

// ── PKCE ──────────────────────────────────────────────────────

function generateCodeVerifier() {
  return crypto.randomBytes(32).toString('base64url')
}
function generateCodeChallenge(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url')
}
function generateState() {
  return crypto.randomBytes(16).toString('hex')
}

// ── Token refresh ─────────────────────────────────────────────

async function refreshAccessToken(tokens) {
  if (!tokens.refresh_token) throw new Error('No refresh token available.')
  const body = new URLSearchParams({
    client_id:     GOOGLE_CLOUD.CLIENT_ID,
    client_secret: GOOGLE_CLOUD.CLIENT_SECRET,
    refresh_token: tokens.refresh_token,
    grant_type:    'refresh_token',
  })
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    const err = await response.text()
    throw new Error('Token refresh failed: ' + err)
  }
  const fresh = await response.json()
  const updated = {
    ...tokens,
    access_token: fresh.access_token,
    expires_at:   Date.now() + (fresh.expires_in * 1000) - 60_000,
  }
  if (fresh.refresh_token) updated.refresh_token = fresh.refresh_token
  await saveTokens(updated)
  return updated
}

// ── Public API ────────────────────────────────────────────────

export async function getAccessToken() {
  let tokens = await loadTokens()
  if (!tokens) throw new Error('NOT_AUTHENTICATED')
  if (Date.now() >= (tokens.expires_at || 0)) {
    tokens = await refreshAccessToken(tokens)
  }
  return tokens.access_token
}

export async function getUserInfo() {
  const tokens = await loadTokens()
  if (!tokens) return null
  return { email: tokens.email || '', name: tokens.name || '' }
}

export async function isAuthenticated() {
  const tokens = await loadTokens()
  return !!tokens
}

export async function startOAuthFlow() {
  const verifier  = generateCodeVerifier()
  const challenge = generateCodeChallenge(verifier)
  const state     = generateState()
  const port      = await getFreePort()
  const redirectUri = `http://127.0.0.1:${port}`

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authUrl.searchParams.set('client_id',             GOOGLE_CLOUD.CLIENT_ID)
  authUrl.searchParams.set('redirect_uri',          redirectUri)
  authUrl.searchParams.set('response_type',         'code')
  authUrl.searchParams.set('scope',                 GOOGLE_CLOUD.SCOPES.join(' '))
  authUrl.searchParams.set('state',                 state)
  authUrl.searchParams.set('code_challenge',        challenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  authUrl.searchParams.set('access_type',           'offline')
  authUrl.searchParams.set('prompt',                'consent')

  shell.openExternal(authUrl.toString())

  const code = await waitForAuthCode(port, state)

  const tokenBody = new URLSearchParams({
    client_id:     GOOGLE_CLOUD.CLIENT_ID,
    client_secret: GOOGLE_CLOUD.CLIENT_SECRET,
    code,
    code_verifier: verifier,
    redirect_uri:  redirectUri,
    grant_type:    'authorization_code',
  })

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody.toString(),
  })
  if (!tokenRes.ok) {
    const err = await tokenRes.text()
    throw new Error('Token exchange failed: ' + err)
  }
  const tokenData = await tokenRes.json()

  const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
    signal: AbortSignal.timeout(10000),
  })
  const profile = profileRes.ok ? await profileRes.json() : {}

  const tokens = {
    access_token:  tokenData.access_token,
    refresh_token: tokenData.refresh_token,
    expires_at:    Date.now() + (tokenData.expires_in * 1000) - 60_000,
    email:         profile.email || '',
    name:          profile.name  || '',
  }
  await saveTokens(tokens)
  return { email: tokens.email, name: tokens.name }
}

export async function logout() {
  const tokens = await loadTokens()
  if (tokens?.access_token) {
    fetch(`https://oauth2.googleapis.com/revoke?token=${tokens.access_token}`, {
      method: 'POST'
    }).catch(() => {})
  }
  await clearTokens()
}

// ── Helpers ───────────────────────────────────────────────────

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

function waitForAuthCode(port, expectedState) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      server.close()
      reject(new Error('OAuth timed out — no response within 5 minutes.'))
    }, 5 * 60 * 1000)

    const server = http.createServer((req, res) => {
      const url   = new URL(req.url, `http://127.0.0.1:${port}`)
      const code  = url.searchParams.get('code')
      const state = url.searchParams.get('state')
      const error = url.searchParams.get('error')

      if (error) {
        res.writeHead(400, { 'Content-Type': 'text/html' })
        res.end(authResultHtml(false, `Google returned: ${error}`))
        clearTimeout(timeout); server.close()
        reject(new Error(`OAuth error: ${error}`))
        return
      }
      if (!code || state !== expectedState) {
        res.writeHead(400, { 'Content-Type': 'text/html' })
        res.end(authResultHtml(false, 'Invalid response.'))
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(authResultHtml(true))
      clearTimeout(timeout); server.close()
      resolve(code)
    })

    server.listen(port, '127.0.0.1')
    server.on('error', (err) => { clearTimeout(timeout); reject(err) })
  })
}

function authResultHtml(success, message = '') {
  if (success) return `<!DOCTYPE html><html><head><title>Simple Church Budget</title>
<style>body{font-family:system-ui;display:flex;align-items:center;justify-content:center;
height:100vh;margin:0;background:#f0f4f8;}
.card{background:white;border-radius:12px;padding:40px;text-align:center;box-shadow:0 4px 20px rgba(0,0,0,.1);}
h2{color:#137333;margin:0 0 8px;}p{color:#5f6368;margin:0 0 20px;}
.close{background:#1a73e8;color:white;border:0;border-radius:6px;padding:12px 24px;
font-size:15px;cursor:pointer;}</style></head>
<body><div class="card"><h2>✓ Signed in successfully!</h2>
<p>You can close this browser tab and return to Simple Church Budget.</p>
<button class="close" onclick="window.close()">Close this tab</button></div></body></html>`

  return `<!DOCTYPE html><html><head><title>Sign-in Error</title>
<style>body{font-family:system-ui;display:flex;align-items:center;justify-content:center;
height:100vh;margin:0;background:#f0f4f8;}
.card{background:white;border-radius:12px;padding:40px;text-align:center;}
h2{color:#c5221f;margin:0 0 8px;}p{color:#5f6368;margin:0;}</style></head>
<body><div class="card"><h2>Sign-in failed</h2><p>${message}</p></div></body></html>`
}
