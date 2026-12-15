import { createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const local = (name) => readFileSync('.local/' + name, 'utf8').trim()
export const tls = () => ({ key: local('key.pem'), cert: local('cert.pem'), minVersion: 'TLSv1.2' })
export const deploymentId = process.env.DEPLOYMENT_ID || 'default'
export const difyApiUrl = (process.env.DIFY_API_URL || 'http://127.0.0.1:15011').replace(/\/$/, '')
export const sign = (bytes, secret) => createHmac('sha256', secret).update(bytes).digest('hex')
export const same = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b))

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v)

export class Failure extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function check(ok, status = 403, code = 'denied') {
  if (!ok) throw new Failure(status, code)
}

export async function read(req, max = 24576) {
  const parts = []
  let length = 0
  for await (const p of req) {
    length += p.length
    check(length <= max, 413, 'too_large')
    parts.push(p)
  }
  return Buffer.concat(parts)
}

export function parseCookieHeader(cookieHeader) {
  const jar = new Map()
  if (typeof cookieHeader !== 'string' || !cookieHeader) return jar
  for (const segment of cookieHeader.split(';')) {
    const idx = segment.indexOf('=')
    if (idx > 0) jar.set(segment.slice(0, idx).trim(), segment.slice(idx + 1).trim())
  }
  return jar
}

function extractCookies(headers) {
  const raw =
    typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [headers.get('set-cookie')].filter(Boolean)
  const jar = new Map()
  for (const line of raw) {
    const pair = line.split(';', 1)[0]
    const idx = pair.indexOf('=')
    if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim())
  }
  return jar
}

export async function resolveDifyAppEndUser(webappToken, appCode, { apiUrl = difyApiUrl, fetchImpl = fetch } = {}) {
  if (!webappToken || !appCode) return null
  const cookie = `webapp_access_token=${webappToken}; __Host-webapp_access_token=${webappToken}`
  const passportRes = await fetchImpl(apiUrl + '/api/passport?mode=end_user', {
    method: 'GET',
    headers: { Cookie: cookie, 'X-App-Code': appCode },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).catch(() => null)
  if (!passportRes || passportRes.status !== 200) return null
  const passportBody = await passportRes.json().catch(() => null)
  const appPassport = passportBody?.access_token
  if (typeof appPassport !== 'string' || !appPassport) return null

  const siteRes = await fetchImpl(apiUrl + '/api/site', {
    method: 'GET',
    headers: { Cookie: cookie, 'X-App-Code': appCode, 'X-App-Passport': appPassport },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).catch(() => null)
  if (!siteRes || siteRes.status !== 200) return null
  const siteBody = await siteRes.json().catch(() => null)
  return isUuid(siteBody?.end_user_id) ? siteBody.end_user_id.toLowerCase() : null
}

export async function resolveDifySessionFromCookies(
  cookieHeader,
  { appCode = null, apiUrl = difyApiUrl, fetchImpl = fetch } = {},
) {
  const incoming = parseCookieHeader(cookieHeader)
  let webappToken = incoming.get('__Host-webapp_access_token') || incoming.get('webapp_access_token') || null
  const consoleToken = incoming.get('__Host-access_token') || incoming.get('access_token') || null
  if (!webappToken && !consoleToken) return null

  const uids = new Set()
  let email = null

  if (consoleToken) {
    const consoleCookie = `access_token=${consoleToken}; __Host-access_token=${consoleToken}`
    const profRes = await fetchImpl(apiUrl + '/console/api/account/profile', {
      method: 'GET',
      headers: { Cookie: consoleCookie },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    }).catch(() => null)
    if (profRes?.status === 200) {
      const prof = await profRes.json().catch(() => null)
      if (isUuid(prof?.id)) {
        uids.add(prof.id.toLowerCase())
        email = typeof prof.email === 'string' ? prof.email.toLowerCase() : email
      }
      if (!webappToken && appCode) {
        const exRes = await fetchImpl(apiUrl + '/console/api/login?mode=end_user', {
          method: 'GET',
          headers: { Cookie: consoleCookie },
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        }).catch(() => null)
        if (exRes?.status === 200) {
          const issued = extractCookies(exRes.headers)
          webappToken = issued.get('__Host-webapp_access_token') || issued.get('webapp_access_token') || null
        }
      }
    }
  }

  if (webappToken) {
    const webCookie = `webapp_access_token=${webappToken}; __Host-webapp_access_token=${webappToken}`
    if (!email) {
      const webProfRes = await fetchImpl(apiUrl + '/api/account/profile', {
        method: 'GET',
        headers: { Cookie: webCookie },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      }).catch(() => null)
      if (webProfRes?.status === 200) {
        const webProf = await webProfRes.json().catch(() => null)
        if (typeof webProf?.email === 'string') email = webProf.email.toLowerCase()
      }
    }
    if (appCode) {
      const endUserId = await resolveDifyAppEndUser(webappToken, appCode, { apiUrl, fetchImpl })
      if (endUserId) uids.add(endUserId)
    }
  }

  if (uids.size === 0) return null
  const list = [...uids]
  return { uid: list[0], uids: list, email, appCodes: appCode ? [appCode] : [] }
}

export async function verifyDifyAppEndUser(appApiKey, endUserId, { apiUrl = difyApiUrl, fetchImpl = fetch } = {}) {
  if (typeof appApiKey !== 'string' || !appApiKey || !isUuid(endUserId)) return false
  const res = await fetchImpl(`${apiUrl}/v1/end-users/${endUserId}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${appApiKey}` },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).catch(() => null)
  if (!res || res.status !== 200) return false
  const body = await res.json().catch(() => null)
  return Boolean(
    body && isUuid(body.id) && body.id.toLowerCase() === endUserId.toLowerCase() && body.is_anonymous === false,
  )
}

export async function authenticateDifyAccount(
  email,
  password,
  { appCode = null, apiUrl = difyApiUrl, fetchImpl = fetch } = {},
) {
  check(
    typeof email === 'string' &&
      typeof password === 'string' &&
      email.trim().length >= 3 &&
      email.trim().length <= 254 &&
      email.includes('@') &&
      password.length >= 1 &&
      password.length <= 256,
    401,
    'login_failed',
  )
  const normalizedEmail = email.trim().toLowerCase()
  const encodedPassword = Buffer.from(password, 'utf8').toString('base64')

  let response
  for (const mode of ['end_user', 'console']) {
    response = await fetchImpl(apiUrl + '/console/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: normalizedEmail, password: encodedPassword, mode }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (response.status !== 403 || mode === 'console') break
  }

  check(response && response.status === 200, 401, 'login_failed')
  const body = await response.json().catch(() => null)
  check(body?.result === 'success', 401, 'login_failed')

  const cookies = extractCookies(response.headers)
  const accessToken = cookies.get('__Host-access_token') || cookies.get('access_token')
  check(typeof accessToken === 'string' && accessToken.split('.').length === 3, 401, 'login_failed')

  let claims
  try {
    claims = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'))
  } catch {
    throw new Failure(401, 'login_failed')
  }
  const now = Math.floor(Date.now() / 1000)
  check(
    claims?.sub === 'Console API Passport' &&
      isUuid(claims.user_id) &&
      Number.isSafeInteger(claims.exp) &&
      claims.exp > now,
    401,
    'login_failed',
  )

  const accountId = claims.user_id.toLowerCase()
  const uids = new Set([accountId])
  const cookieHeader = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')

  if (appCode) {
    let webappToken = cookies.get('__Host-webapp_access_token') || cookies.get('webapp_access_token') || null
    if (!webappToken) {
      const exRes = await fetchImpl(apiUrl + '/console/api/login?mode=end_user', {
        method: 'GET',
        headers: { Cookie: cookieHeader },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      }).catch(() => null)
      if (exRes?.status === 200) {
        const issued = extractCookies(exRes.headers)
        webappToken = issued.get('__Host-webapp_access_token') || issued.get('webapp_access_token') || null
      }
    }
    if (webappToken) {
      const endUserId = await resolveDifyAppEndUser(webappToken, appCode, { apiUrl, fetchImpl })
      if (endUserId) uids.add(endUserId)
    }
  }

  const csrf = cookies.get('__Host-csrf_token') || cookies.get('csrf_token') || ''
  fetchImpl(apiUrl + '/console/api/logout', {
    method: 'POST',
    headers: { Cookie: cookieHeader, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).catch(() => {})

  return { uid: accountId, uids: [...uids], email: normalizedEmail }
}
