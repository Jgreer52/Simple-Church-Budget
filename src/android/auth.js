// ============================================================
// GOOGLE OAUTH 2.0 — Android (PKCE + Custom Scheme)
// Opens Google login in a Chrome Custom Tab via @capacitor/browser.
// The OS routes the redirect URI back to the app via an Intent filter
// (see android/app/src/main/AndroidManifest.xml).
// Tokens stored in @capacitor/preferences (encrypted on Android).
// ============================================================

import { Browser } from '@capacitor/browser'
import { App } from '@capacitor/app'
import { Preferences } from '@capacitor/preferences'
import { GOOGLE_CLOUD, ANDROID_OAUTH } from '../shared/constants.js'

const TOKEN_KEY = 'google_tokens'

// ── Token storage ─────────────────────────────────────────────

async function saveTokens(tokens) {
  await Preferences.set({ key: TOKEN_KEY, value: JSON.stringify(tokens) })
}

async function loadTokens() {
  const { value } = await Preferences.get({ key: TOKEN_KEY })
  try { return value ? JSON.parse(value) : null }
  catch { return null }
}

async function clearTokens() {
  await Preferences.remove({ key: TOKEN_KEY })
}

// ── PKCE (Web Crypto API — works in Android WebView) ─────────

function generateCodeVerifier() {
  const array = new Uint8Array(32)
  crypto.getRandomValues(array)
  return btoa(String.fromCharCode(...array))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

async function generateCodeChallenge(verifier) {
  const data = new TextEncoder().encode(verifier)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

function generateState() {
  const array = new Uint8Array(16)
  crypto.getRandomValues(array)
  return Array.from(array, b => b.toString(16).padStart(2, '0')).join('')
}

// ── Token refresh ─────────────────────────────────────────────

async function refreshAccessToken(tokens) {
  if (!tokens.refresh_token) throw new Error('No refresh token available.')
  const body = new URLSearchParams({
    client_id:     ANDROID_OAUTH.CLIENT_ID,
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
  if (!ANDROID_OAUTH.CLIENT_ID || ANDROID_OAUTH.CLIENT_ID.startsWith('YOUR_')) {
    throw new Error('Android OAuth client ID not configured. See src/shared/secrets.js.')
  }
  if (!ANDROID_OAUTH.REDIRECT_URI) {
    throw new Error('Android redirect URI could not be computed from the client ID.')
  }

  const verifier  = generateCodeVerifier()
  const challenge = await generateCodeChallenge(verifier)
  const state     = generateState()

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authUrl.searchParams.set('client_id',             ANDROID_OAUTH.CLIENT_ID)
  authUrl.searchParams.set('redirect_uri',          ANDROID_OAUTH.REDIRECT_URI)
  authUrl.searchParams.set('response_type',         'code')
  authUrl.searchParams.set('scope',                 GOOGLE_CLOUD.SCOPES.join(' '))
  authUrl.searchParams.set('state',                 state)
  authUrl.searchParams.set('code_challenge',        challenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  authUrl.searchParams.set('access_type',           'offline')
  authUrl.searchParams.set('prompt',                'consent')

  // Register the appUrlOpen listener BEFORE opening the browser so the
  // redirect callback is never missed.
  const codePromise = new Promise(async (resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('OAuth timed out — no response within 5 minutes.'))
    }, 5 * 60 * 1000)

    const handle = await App.addListener('appUrlOpen', async (data) => {
      try {
        const url = new URL(data.url)
        // Ignore callbacks that aren't ours (wrong state)
        if (url.searchParams.get('state') !== state) return
        clearTimeout(timeout)
        handle.remove()
        await Browser.close().catch(() => {})
        const error = url.searchParams.get('error')
        if (error) reject(new Error(`Google sign-in error: ${error}`))
        else resolve(url.searchParams.get('code'))
      } catch (e) { reject(e) }
    })
  })

  await Browser.open({ url: authUrl.toString(), presentationStyle: 'popover' })

  const code = await codePromise

  // Exchange authorization code for tokens.
  // Android OAuth clients have no client_secret — omit it per RFC 7636.
  const tokenBody = new URLSearchParams({
    client_id:     ANDROID_OAUTH.CLIENT_ID,
    code,
    code_verifier: verifier,
    redirect_uri:  ANDROID_OAUTH.REDIRECT_URI,
    grant_type:    'authorization_code',
  })

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody.toString(),
    signal: AbortSignal.timeout(15000),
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
  return { ok: true, user: { email: tokens.email, name: tokens.name } }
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
