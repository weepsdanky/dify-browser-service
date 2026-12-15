import { createHash, randomUUID } from 'node:crypto'
import { check, Failure, isUuid } from './auth.mjs'
import { cdp, docker, launch, human, remove, label, newPage, selectPage } from './worker.mjs'

export const origin = process.env.PUBLIC_ORIGIN || 'https://localhost:17840'
check(new URL(origin).origin === origin && origin.startsWith('https://'))
const capacity = Number(process.env.CAPACITY || 8),
  idle = Number(process.env.IDLE_SECONDS || 1800) * 1000,
  lease = Number(process.env.LEASE_SECONDS || 900) * 1000
check([capacity, idle, lease].every((n) => Number.isSafeInteger(n) && n > 0))

const workers = new Map(),
  locks = new Map()

let browserNumber = 0

function live(w) {
  return Date.now() - w.last < idle && w.state !== 'closed'
}

export function directory(uids) {
  const allowed = allowedUids(uids)
  return [...workers.values()].filter((w) => live(w) && (allowed.has(w.uid) || allowed.has(w.end_user_id))).map(info)
}

export function serial(key, fn) {
  const next = (locks.get(key) || Promise.resolve()).catch(() => {}).then(fn)
  locks.set(key, next)
  const clean = () => {
    if (locks.get(key) === next) locks.delete(key)
  }
  next.then(clean, clean)
  return next
}

export function audit(w, op) {
  console.log(
    JSON.stringify({
      time: new Date().toISOString(),
      session: createHash('sha256').update(w.sid).digest('hex').slice(0, 12),
      op,
      state: w.state,
      epoch: w.epoch,
    }),
  )
}

function allowedUids(uidOrUids) {
  if (uidOrUids instanceof Set) return uidOrUids
  if (Array.isArray(uidOrUids)) return new Set(uidOrUids.filter(Boolean).map((x) => String(x).toLowerCase()))
  if (typeof uidOrUids === 'string' && uidOrUids) return new Set([uidOrUids.toLowerCase()])
  return new Set()
}

export function peekAppCode(sid) {
  const w = [...workers.values()].find(
    (item) => item.sid === sid && Date.now() - item.last < idle && item.state !== 'closed',
  )
  return w?.app_code || null
}

export function find(uidOrUids, sid) {
  const allowed = allowedUids(uidOrUids)
  const w = [...workers.values()].find(
    (item) =>
      item.sid === sid && (allowed.has(item.uid) || (Boolean(item.end_user_id) && allowed.has(item.end_user_id))),
  )
  check(w && Date.now() - w.last < idle && w.state !== 'closed', 404, 'unavailable')
  return w
}

export function info(w) {
  return {
    browser_id: w.sid,
    browser_number: w.number,
    tab_id: w.activeTab,
    tabs: w.pages.map((_, i) => i + 1),
    state: w.state,
    epoch: w.epoch,
    directory_url: origin + '/' + (w.app_code ? '?app=' + encodeURIComponent(w.app_code) : ''),
    viewer_url: origin + '/s/' + w.sid + '?tab=' + w.activeTab,
  }
}

function revoke(w) {
  w.epoch++
  for (const client of w.clients) client.terminate()
  w.clients.clear()
  w.ticket = null
}

async function close(w) {
  revoke(w)
  w.state = 'closed'
  w.images.clear()
  await remove(w.id)
  workers.delete(w.key)
  audit(w, 'close')
}

// Set a barrier at arrival, not when a queued takeover finally reaches the executor.
export async function requestControl(w, op, owner, epoch, tabId) {
  check(epoch === w.epoch && !w.pending, 409, 'stale_epoch')
  w.pending = true
  try {
    return await serial(w.key, () => change(w, op, owner, epoch, tabId))
  } finally {
    w.pending = false
  }
}

export async function change(w, op, owner, epoch, tabId) {
  find(w.uid, w.sid)
  check(epoch === w.epoch, 409, 'stale_epoch')
  if (op === 'cancel') return close(w)
  if (op === 'takeover') {
    check(['agent', 'waiting', 'reobserve', 'review'].includes(w.state), 409, 'busy')
    check(tabId === undefined || (Number.isSafeInteger(tabId) && w.pages[tabId - 1]), 404, 'tab_unavailable')
    revoke(w)
    w.state = 'draining'
    try {
      await selectPage(w, tabId ?? w.activeTab)
      await human(w, true)
    } catch (e) {
      await close(w)
      throw e
    }
    w.state = 'human'
    w.owner = owner
  } else {
    check(w.state === 'human' && owner === w.owner, 409, 'not_holder')
    revoke(w)
    w.state = 'draining'
    try {
      await human(w, false)
    } catch (e) {
      await close(w)
      throw e
    }
    w.owner = null
    w.state = op === 'release' ? 'reobserve' : 'waiting'
    w.released = Math.floor(Date.now() / 1000)
  }
  w.last = Date.now()
  audit(w, op)
  return info(w)
}

export async function cleanup() {
  const ids = await docker('ps', '-aq', '--filter', 'label=' + label)
  for (const id of ids.split('\n').filter(Boolean)) await remove(id)
}

export async function sweep(all = false) {
  for (const w of workers.values())
    await serial(w.key, async () => {
      if (workers.get(w.key) !== w) return
      if (all || w.state === 'closed' || Date.now() - w.last >= idle) return close(w)
      if (w.state === 'human' && Date.now() - w.last >= lease) await change(w, 'disconnect', w.owner, w.epoch)
    })
}

let creating = 0

export async function tool(actor, t) {
  check(isUuid(actor.end_user_id), 403, 'unbound_user')
  check(
    t &&
      typeof t.op === 'string' &&
      Object.keys(t).every((k) => ['op', 'request', 'browser_id', 'tab_id', 'epoch', 'fields', 'target'].includes(k)) &&
      /^[a-f0-9]{32}$/.test(t.request),
    422,
    'invalid_action',
  )
  if (t.op === 'list') {
    return {
      browsers: [...workers.values()].filter((w) => live(w) && w.end_user_id === actor.end_user_id).map(info),
    }
  }
  if (t.op === 'new_browser') {
    check(workers.size + creating < capacity, 429, 'capacity_exceeded')
    creating++
    try {
      const w = {
        ...(await launch()),
        uid: actor.uid,
        end_user_id: actor.end_user_id,
        app_code: actor.app_code,
        number: ++browserNumber,
      }
      w.key = w.sid
      workers.set(w.sid, w)
      audit(w, t.op)
      return info(w)
    } finally {
      creating--
    }
  }
  check(isUuid(t.browser_id), 422, 'browser_required')
  const w = workers.get(t.browser_id)
  check(w && live(w) && w.end_user_id === actor.end_user_id, 404, 'unavailable')
  const submitted = w.epoch
  return serial(w.key, async () => {
    check(workers.get(w.key) === w && live(w), 404, 'unavailable')
    if (!(await docker('ps', '-q', '--filter', 'id=' + w.id))) {
      await close(w)
      throw new Failure(404, 'unavailable')
    }
    if (t.op === 'status') return info(w)
    check(!w.pending && ['agent', 'reobserve'].includes(w.state), 409, 'human_or_review_required')
    check(
      (submitted === undefined || submitted === w.epoch) && (!w.released || !actor.iat || actor.iat > w.released),
      409,
      'stale_request',
    )
    check(!w.seen.has(t.request), 409, 'duplicate_action')
    w.seen.add(t.request)
    w.last = Date.now()
    check(t.op === 'observe' || w.state === 'agent', 409, 'observe_first')
    if (t.epoch !== undefined || !['open', 'observe'].includes(t.op)) check(t.epoch === w.epoch, 409, 'stale_epoch')
    if (['new_tab', 'select_tab'].includes(t.op)) {
      if (t.op === 'new_tab') await newPage(w)
      else await selectPage(w, t.tab_id)
      revoke(w)
      audit(w, t.op)
      return info(w)
    }
    if (t.op !== 'close') check(t.tab_id === w.activeTab, 409, 'select_tab_first')
    if (t.op === 'close') {
      await close(w)
      return { state: 'closed' }
    }
    check(['open', 'observe', 'fill', 'click', 'screenshot', 'handoff'].includes(t.op), 403)
    let result = {}
    if (t.op !== 'handoff') {
      try {
        const data = await cdp(w, t)
        if (Buffer.isBuffer(data)) {
          check(w.images.size < 12, 429, 'image_limit')
          const id = randomUUID()
          w.images.set(id, data)
          result = {
            screenshot: origin + '/s/' + w.sid + '/image/' + id,
            png_base64: data.toString('base64'),
          }
        } else {
          result = data
          if (data.page === 'receipt') w.readOnly = true
          w.state = 'agent'
        }
      } catch (e) {
        if (!(e instanceof Failure) || e.status === 409) {
          revoke(w)
          w.state = 'review'
          audit(w, 'outcome_unknown')
        }
        throw e
      }
    }
    if (t.op === 'handoff' || result.page === 'verification') {
      revoke(w)
      w.state = 'waiting'
    }
    audit(w, t.op)
    return { ...info(w), ...result }
  })
}
