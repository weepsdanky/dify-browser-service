import { createServer } from 'node:http'
import { once } from 'node:events'
import { accessSync } from 'node:fs'
import { createSecureContext } from 'node:tls'
import { read, check, tls } from './src/auth.mjs'
import { tool, cleanup, sweep } from './src/control.mjs'
import { startPortal } from './src/portal.mjs'

import { loadGrants, pluginGrant, pluginActor } from './src/plugin-api.mjs'

import { cloudPortal, requestBinding } from './src/cloud.mjs'
const cloudDir = process.env.CLOUD_ACCESS_DIR
const seen = new Map()
let timer,
  portal,
  ready = false

const api = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  try {
    if (req.method === 'GET' && req.url === '/readyz') {
      res.statusCode = ready ? 200 : 503
      return res.end(JSON.stringify({ ready }))
    }
    check(ready, 503)
    check(req.method === 'POST' && req.url === '/plugin/tool', 404)
    const bytes = await read(req, 24576)
    const grant = pluginGrant(req.headers, bytes)
    const { actor, tool: action, time, nonce, check: probe } = JSON.parse(bytes)
    check(
      Number.isSafeInteger(time) &&
        Math.abs(Date.now() - time) < 15000 &&
        typeof nonce === 'string' &&
        nonce.length >= 16 &&
        !seen.has(nonce),
      401,
      'replay_or_clock_skew',
    )
    seen.set(nonce, Date.now())
    if (probe === true) return res.end(JSON.stringify({ ok: true }))
    if (cloudDir && action?.op === 'list') requestBinding(cloudDir, grant, actor)
    const verifiedActor = await pluginActor(grant, actor)
    res.end(JSON.stringify(await tool(verifiedActor, action)))
  } catch (e) {
    if (!e.status) console.error('operation failed', e.code || e.name)
    res.writeHead(e.status || 503).end(JSON.stringify({ error: e.status ? e.message : 'outcome_unknown' }))
  }
})

const bindHost = process.env.SERVICE_BIND || '127.0.0.1'
const bindPort = Number(process.env.SERVICE_PORT || 17842)

// Check prerequisites before removing workers left by the previous process.
loadGrants()
createSecureContext(tls())
accessSync('portal/build/dashboard.js')
accessSync('.local/code')

api.listen(bindPort, bindHost, async () => {
  await cleanup()
  portal = startPortal(cloudDir ? cloudPortal(cloudDir) : undefined)
  await once(portal, 'listening')
  ready = true
  console.log('scheduler ready')
  timer = setInterval(() => {
    for (const [k, time] of seen) if (Date.now() - time > 30000) seen.delete(k)
    sweep().catch(() => console.warn('sweep retry'))
  }, 2000)
})

async function stop() {
  ready = false
  clearInterval(timer)
  portal?.close()
  api.close(async () => {
    await sweep(true)
    process.exit(0)
  })
}

process.once('SIGTERM', stop)
process.once('SIGINT', stop)
