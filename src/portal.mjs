import { createServer } from 'node:https'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { authenticateDifyAccount, check, tls, read, resolveDifySessionFromCookies, same } from './auth.mjs'
import { requestControl, change, find, peekAppCode, directory, serial, info, origin } from './control.mjs'
import { portalAppCode } from './plugin-api.mjs'
import { pipe } from './worker.mjs'

const sessions = new Map(),
  attempts = new Map()
const token = () => randomBytes(32).toString('hex')

function extractSessionId(req) {
  return req.headers.cookie?.match(/(?:^|; )__Host-browser=([a-f0-9]{64})/)?.[1]
}

function setSessionCookie(res, id) {
  res.setHeader('Set-Cookie', '__Host-browser=' + id + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600')
}

function storeSession(res, resolved, { explicitLogin = false } = {}) {
  const id = token()
  for (const [k, v] of sessions) if (v.until <= Date.now()) sessions.delete(k)
  const uids = [...new Set((resolved.uids || [resolved.uid]).filter(Boolean).map((x) => x.toLowerCase()))]
  const entry = {
    uid: uids[0],
    uids,
    email: resolved.email || null,
    appCodes: new Set(resolved.appCodes || []),
    explicitLogin,
    id,
    until: Date.now() + 3600000,
  }
  sessions.set(id, entry)
  if (res) setSessionCookie(res, id)
  return entry
}

function login(req) {
  const id = extractSessionId(req)
  const user = sessions.get(id)
  check(user && user.until > Date.now(), 401, 'login_required')
  return user
}

async function ensureViewerSession(
  req,
  res,
  sid,
  { reuseCookies = resolveDifySessionFromCookies, required = true, directoryCode } = {},
) {
  const appCode = sid ? peekAppCode(sid) : directoryCode
  const existing = sessions.get(extractSessionId(req))
  if (existing && existing.until > Date.now()) {
    if (!appCode || existing.appCodes.has(appCode)) {
      return existing
    }
    try {
      find(existing.uids || existing.uid, sid)
      return existing
    } catch {
      // Fall through to resolve per-app EndUser identity from the same Dify cookie if present.
    }
  }

  const reused = await reuseCookies(req.headers.cookie, { appCode })
  if (reused) {
    return storeSession(res, reused, { explicitLogin: false })
  }

  if (existing && existing.until > Date.now()) return existing
  if (required) check(false, 401, 'login_required')
  return null
}

function bind(ws, w, user, ticket) {
  const writable = ticket.write
  const stream = pipe(w.id, writable ? 5901 : 5900)
  w.clients.add(ws)
  const valid = () =>
    w.epoch === ticket.epoch &&
    user.until > Date.now() &&
    (!writable || (w.owner === ticket.owner && w.state === 'human'))
  const timer = setInterval(() => {
    if (!valid()) ws.terminate()
  }, 1000)
  stream.on('data', (data) => {
    if (!valid() || ws.bufferedAmount > 16000000) return ws.terminate()
    ws.send(data)
  })
  stream.on('close', () => ws.terminate()).on('error', () => ws.terminate())
  ws.on('message', (data) => {
    if (!valid()) return ws.terminate()
    if (writable && [4, 5, 255].includes(data[0])) w.last = Date.now()
    if (!stream.write(data)) {
      ws.pause()
      stream.once('drain', () => ws.resume())
    }
  })
  ws.on('error', () => ws.terminate())
  ws.on('close', () => {
    clearInterval(timer)
    stream.destroy()
    w.clients.delete(ws)
    if (writable)
      serial(w.key, async () => {
        if (w.epoch === ticket.epoch && w.state === 'human') await change(w, 'disconnect', ticket.owner, w.epoch)
      }).catch(() => {})
  })
}

export function startPortal({
  authAccount = authenticateDifyAccount,
  reuseCookies = resolveDifySessionFromCookies,
} = {}) {
  const gateway = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
  const server = createServer(tls(), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' " +
        origin.replace('https:', 'wss:') +
        "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    )
    const send = (d, type = 'application/json') =>
      res.writeHead(200, { 'Content-Type': type }).end(type === 'application/json' ? JSON.stringify(d) : d)
    try {
      check(req.headers.host === new URL(origin).host)
      const url = new URL(req.url, origin)
      const path = url.pathname
      if (req.method === 'GET') {
        if (path === '/') return send(await readFile('portal/index.html'), 'text/html; charset=utf-8')
        if (path === '/dashboard.js') return send(await readFile('portal/build/dashboard.js'), 'text/javascript')
        if (path === '/style.css') return send(await readFile('portal/style.css'), 'text/css')
        if (/^\/s\/[a-f0-9-]{36}$/.test(path)) {
          await ensureViewerSession(req, res, path.slice(3), { reuseCookies, required: false })
          return send(await readFile('portal/index.html'), 'text/html; charset=utf-8')
        }
        if (/^\/(core|vendor)\/[A-Za-z0-9_./-]+\.js$/.test(path) && !path.includes('..'))
          return send(await readFile('node_modules/@novnc/novnc' + path), 'text/javascript')
        const [, s, sid, image, id] = path.split('/')
        check(s === 's' && image === 'image', 404)
        const user = await ensureViewerSession(req, res, sid, { reuseCookies, required: true })
        const w = find(user.uids || user.uid, sid)
        check(w.images.has(id), 404)
        return send(w.images.get(id), 'image/png')
      }
      check(
        req.method === 'POST' && req.headers.origin === origin && req.headers['content-type'] === 'application/json',
      )
      const b = JSON.parse(await read(req, 4096))
      if (path === '/login') {
        const ip = req.socket.remoteAddress
        const failures = (attempts.get(ip) || []).filter((t) => Date.now() - t < 60000)
        check(failures.length < 15, 429, 'rate_limited')
        let account
        try {
          const appCode = b.sid ? peekAppCode(b.sid) : portalAppCode(b.app)
          account = await authAccount(b.email || b.name, b.password, { appCode })
        } catch (err) {
          attempts.set(ip, [...failures, Date.now()])
          throw err
        }
        storeSession(
          res,
          { ...account, appCodes: [b.sid ? peekAppCode(b.sid) : portalAppCode(b.app)].filter(Boolean) },
          { explicitLogin: true },
        )
        return send({ ok: true, email: account.email })
      }
      if (path === '/logout') {
        const existing = extractSessionId(req)
        if (existing) sessions.delete(existing)
        res.setHeader('Set-Cookie', '__Host-browser=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
        return send({ ok: true })
      }
      const user = await ensureViewerSession(req, res, b.sid, {
        reuseCookies,
        required: true,
        directoryCode: b.sid ? null : portalAppCode(b.app),
      })
      if (path === '/browsers') return send({ browsers: directory(user.uids), email: user.email })
      const w = find(user.uids || user.uid, b.sid)
      check(/^[a-f0-9-]{36}$/.test(b.tab))
      const owner = user.id + ':' + b.tab
      if (['/takeover', '/release', '/cancel'].includes(path)) {
        return send((await requestControl(w, path.slice(1), owner, b.epoch, b.tab_id)) || { state: 'closed' })
      }
      return send(
        await serial(w.key, async () => {
          find(user.uids || user.uid, b.sid)
          if (path === '/state') return { ...info(w), mine: w.owner === owner, email: user.email }
          if (path === '/ticket') {
            const write = w.state === 'human' && w.owner === owner
            check(w.state !== 'draining' && (!write || ![...w.clients].some((c) => c.writer)), 409, 'busy')
            const value = token()
            w.ticket = { value, owner, write, epoch: w.epoch, until: Date.now() + 10000 }
            return { value, write, epoch: w.epoch }
          }
          check(false, 404)
        }),
      )
    } catch (e) {
      res.writeHead(e.status || 400).end(JSON.stringify({ error: e.status ? e.message : 'bad_request' }))
    }
  })
  server.on('upgrade', (req, socket, head) => {
    try {
      check(req.headers.origin === origin && req.headers.host === new URL(origin).host)
      const [, op, sid, value] = req.url.split('/')
      const user = login(req),
        w = find(user.uids || user.uid, sid),
        ticket = w.ticket
      check(
        op === 'ws' &&
          ticket &&
          ticket.until > Date.now() &&
          same(ticket.value, value) &&
          ticket.owner.startsWith(user.id + ':') &&
          ticket.epoch === w.epoch,
      )
      w.ticket = null
      gateway.handleUpgrade(req, socket, head, (ws) => {
        ws.writer = ticket.write
        bind(ws, w, user, ticket)
      })
    } catch {
      socket.destroy()
    }
  })
  return server.listen(Number(process.env.PORTAL_PORT || 17840), process.env.PORTAL_BIND || '127.0.0.1')
}
