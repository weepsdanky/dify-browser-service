import { execFile, spawn } from 'node:child_process'
import { randomUUID, randomInt } from 'node:crypto'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { Duplex } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'
import { local, deploymentId, check } from './auth.mjs'

const exec = promisify(execFile)
export const label = 'dify.browser.deployment=' + deploymentId

export async function docker(...args) {
  return (await exec('docker', args, { timeout: 15000, maxBuffer: 1024 * 1024 })).stdout.trim()
}

export async function remove(id) {
  try {
    await docker('rm', '-f', id)
  } catch (e) {
    if (!e.stderr?.includes('No such container')) throw e
  }
}

export function pipe(id, port) {
  const proc = spawn('docker', ['exec', '-i', id, 'socat', '-', 'TCP:127.0.0.1:' + port], {
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const socket = Duplex.from({ readable: proc.stdout, writable: proc.stdin })
  socket.on('error', () => {})
  socket.on('close', () => proc.kill())
  return socket
}

const run = (id, ...args) => docker('exec', id, ...args)
const tabs = async (id) =>
  JSON.parse(await run(id, 'curl', '-fsS', '--max-time', '2', 'http://127.0.0.1:9222/json/list')).filter(
    (t) => t.type === 'page',
  )

export async function launch() {
  const sid = randomUUID(),
    name = 'dify-browser-' + sid
  try {
    const id = await docker(
      'run',
      '-d',
      '--rm',
      '--init',
      '--network',
      'none',
      '--name',
      name,
      '--label',
      label,
      '--security-opt',
      'seccomp=' + resolve('worker/seccomp.json'),
      '--memory',
      '1536m',
      '--cpus',
      '2',
      '--shm-size',
      '256m',
      '--pids-limit',
      '256',
      '-v',
      resolve('fixture') + ':/opt/site:ro',
      '-v',
      resolve('worker/run.sh') + ':/opt/run.sh:ro',
      '-e',
      'DEMO_VERIFICATION_CODE=' + local('code'),
      '--entrypoint',
      'sh',
      process.env.BROWSER_IMAGE || 'dify-browser-worker:0.0.1',
      '/opt/run.sh',
    )
    for (let n = 0; n < 35; n++) {
      const pages = await tabs(id).catch(() => [])
      if (pages.length === 1)
        return {
          id,
          sid,
          page: pages[0].id,
          pages: [pages[0].id],
          activeTab: 1,
          epoch: randomInt(1000000, 2 ** 40),
          state: 'agent',
          images: new Map(),
          clients: new Set(),
          seen: new Set(),
          last: Date.now(),
        }
      await sleep(200)
    }
    throw Error('desktop_start_failed')
  } catch (e) {
    await remove(name)
    throw e
  }
}

export async function human(w, enable) {
  // Destroy the writable endpoint before acknowledging release, even for buffered clients.
  if (enable) {
    await run(
      w.id,
      'sh',
      '-ec',
      `x11vnc -display :99 -forever -shared -noclipboard -nopw -localhost -rfbport 5901 >/tmp/write.log 2>&1 &
echo $! >/tmp/wpid
for i in $(seq 1 40); do if grep -q 'PORT=5901' /tmp/write.log; then touch /tmp/human; exit 0; fi; sleep .1; done; exit 1`,
    )
  } else {
    await run(
      w.id,
      'sh',
      '-ec',
      `rm -f /tmp/human
if test -f /tmp/wpid; then kill -KILL "$(cat /tmp/wpid)" 2>/dev/null || true; rm /tmp/wpid; fi`,
    )
  }
}

const site = 'http://127.0.0.1:16081/'

export async function selectPage(w, number) {
  const target = w.pages[number - 1]
  check(target && (await tabs(w.id)).some((p) => p.id === target), 404, 'tab_unavailable')
  await run(w.id, 'curl', '-fsS', '--max-time', '3', 'http://127.0.0.1:9222/json/activate/' + target)
  w.page = target
  w.activeTab = number
}

export async function newPage(w) {
  check(w.pages.length < 12, 429, 'tab_limit')
  const page = JSON.parse(
    await run(w.id, 'curl', '-fsS', '-X', 'PUT', '--max-time', '4', 'http://127.0.0.1:9222/json/new?about:blank'),
  )
  w.pages.push(page.id)
  await selectPage(w, w.pages.length)
}

export async function cdp(w, action) {
  const pages = await tabs(w.id)
  const page = pages.find((p) => p.id === w.page)
  check(page, 409, 'unexpected_tab')
  const socket = new WebSocket(page.webSocketDebuggerUrl, {
    createConnection: () => pipe(w.id, 9222),
    handshakeTimeout: 4000,
  })
  const pending = new Map()
  let seq = 0
  const stop = () => {
    for (const [, p] of pending) p.reject(Error('cdp_closed'))
    pending.clear()
  }
  socket.on('error', stop).on('close', stop)
  socket.on('message', (s) => {
    const { id, result, error } = JSON.parse(s)
    const p = pending.get(id)
    if (!p) return
    pending.delete(id)
    if (error) p.reject(Error('command_failed'))
    else p.resolve(result)
  })
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++seq, { resolve, reject })
      socket.send(JSON.stringify({ id: seq, method, params }))
    })
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true })
    check(!r.exceptionDetails, 409, 'page_changed')
    return r.result.value
  }
  const timer = setTimeout(() => socket.terminate(), 10000)
  try {
    await new Promise((ok, no) => socket.once('open', ok).once('error', no))
    await call('Page.bringToFront')
    if (action.op === 'observe' && page.url === 'about:blank') return { page: 'blank' }
    if (action.op === 'open' && page.url === 'about:blank') {
      await call('Page.navigate', { url: site })
      for (let n = 0; n < 30; n++) {
        await sleep(80)
        if (await evaluate("document.getElementById('login')!==null")) break
      }
    }
    check((await evaluate('location.href')) === site, 409, 'unapproved_page')
    const observe = () =>
      evaluate(`(()=>{
      if(!document.getElementById('login')?.hidden)return {page:'verification'}
      if(!document.getElementById('receipt').hidden)return {page:'receipt',ticket:JSON.parse(document.getElementById('record').textContent)}
      return {page:'form',fields:Object.fromEntries(new FormData(document.getElementById('ticketForm')))}
    })()`)
    const current = await observe()
    if (['observe', 'open'].includes(action.op)) return current
    if (action.op === 'screenshot') {
      check(['form', 'receipt'].includes(current.page))
      const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      return Buffer.from(shot.data, 'base64')
    }
    check(current.page === 'form' && !w.readOnly)
    if (action.op === 'click') {
      check(action.target === 'details')
      await evaluate("document.getElementById('details').click()")
    } else {
      const fields = ['customer', 'device', 'part', 'date', 'priority', 'contact', 'issue']
      const f = action.fields
      check(
        action.op === 'fill' &&
          f &&
          Object.keys(f).length === 7 &&
          fields.every((k) => typeof f[k] === 'string' && f[k].trim() && f[k].length <= 1000),
        422,
        'invalid_fields',
      )
      check(
        await evaluate(`(()=>{const form=document.getElementById('ticketForm');const values=${JSON.stringify(f)};
        for(const [k,v] of Object.entries(values)){const input=form.elements.namedItem(k);input.value=v;input.dispatchEvent(new Event('input',{bubbles:true}));if(!input.checkValidity()||input.value!==v)return false}return true})()`),
        422,
        'invalid_value',
      )
    }
    return await observe()
  } finally {
    clearTimeout(timer)
    socket.terminate()
  }
}
