import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { answer, seedDifyNativeCookies, testAccounts } from './view.mjs'
import { docker, pipe } from '../src/worker.mjs'
import WebSocket from 'ws'

const bob = testAccounts().bob
const link = answer('bob-order').match(/https:\/\/[^\s)\]]+\/s\/[a-f0-9-]{36}/)[0]
const name = 'dify-browser-' + link.split('/').pop()
const chrome = await chromium.launch({ channel: 'chrome', headless: !process.env.VISIBLE })
const context = await chrome.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1360, height: 1118 } })
await seedDifyNativeCookies(context, bob)
const page = await context.newPage()
try {
  await page.addInitScript(() => {
    const send = WebSocket.prototype.send
    WebSocket.prototype.send = function (...args) {
      window.rfbSocket = this
      return send.apply(this, args)
    }
  })
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto(link)
  await page.waitForFunction(() => document.querySelector('canvas')?.width === 1360, null, { timeout: 15000 })
  assert.equal(await page.locator('form').isHidden(), true, 'noVNC must reuse Dify login state without login form')
  const reused = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const client = window.rfbSocket
        const url = client.url
        // Raw RFB mouse and key events bypass noVNC viewOnly. The server must discard both.
        for (const flag of [1, 0]) client.send(new Uint8Array([5, flag, 1, 184, 1, 88]))
        for (const flag of [1, 0]) client.send(new Uint8Array([4, flag, 0, 0, 0, 0, 0, 55]))
        const replay = new WebSocket(url)
        replay.onopen = () => resolve(true)
        replay.onerror = () => resolve(false)
      }),
  )
  assert.equal(reused, false)
  await page.waitForTimeout(600)
  const tabs = JSON.parse(await docker('exec', name, 'curl', '-s', 'http://127.0.0.1:9222/json/list'))
  const socket = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl, {
    createConnection: () => pipe(name, 9222),
  })
  await new Promise((ok, no) => socket.once('open', ok).once('error', no))
  const result = new Promise((ok, no) => socket.once('message', (m) => ok(JSON.parse(m))).once('error', no))
  socket.send(
    JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: {
        expression: "document.getElementById('code')?.value.length===0 && document.activeElement?.id!=='code'",
      },
    }),
  )
  assert.equal((await result).result.result.value, true)
  socket.terminate()
  await page.locator('#take').click()
  await page.waitForFunction(() => !document.querySelector('#release').hidden)
  await page.waitForTimeout(1300)
  await page.close()
  await new Promise((r) => setTimeout(r, 1600))
  assert.equal(await docker('exec', name, 'sh', '-c', 'test ! -e /tmp/human && echo safe'), 'safe')
  console.log(
    'PASS zero-relogin view-only RFB mouse/keyboard rejected, ticket replay rejected, disconnect revoked writer',
  )
} finally {
  await chrome.close()
}
