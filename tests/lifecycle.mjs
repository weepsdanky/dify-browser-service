import { randomBytes, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { docker } from '../src/worker.mjs'

process.env.CAPACITY = '1'
process.env.IDLE_SECONDS = '10'
process.env.LEASE_SECONDS = '1'

const { tool, requestControl, sweep, find, serial } = await import('../src/control.mjs')

const aliceUid = randomUUID(),
  bobUid = randomUUID()
const actor = {
  uid: aliceUid,
  end_user_id: aliceUid,
}
let selected
const action = (op, extra = {}) => ({
  op,
  request: randomBytes(16).toString('hex'),
  ...(selected && op !== 'new_browser' ? { browser_id: selected, tab_id: 1 } : {}),
  ...extra,
})

try {
  const session = await tool(actor, action('new_browser'))
  selected = session.browser_id
  const w = find(actor.uid, session.browser_id)
  assert.throws(() => find(bobUid, w.sid))
  await assert.rejects(tool({ ...actor, conversation: randomUUID() }, action('new_browser')), { status: 429 })
  await assert.rejects(tool(actor, action('submit', { epoch: w.epoch })), { status: 403 })
  await assert.rejects(tool(actor, action('open', { url: 'http://unapproved.invalid/' })), { status: 422 })
  const page = await tool(actor, action('open'))
  assert.equal(page.page, 'verification')
  const lease = await requestControl(w, 'takeover', 'holder', page.epoch)
  assert.equal(lease.state, 'human')
  await assert.rejects(tool(actor, action('screenshot', { epoch: lease.epoch })), { status: 409 })
  await new Promise((r) => setTimeout(r, 1200))
  await sweep()
  assert.equal(w.state, 'waiting')
  assert.equal(await docker('exec', w.id, 'sh', '-c', 'test ! -f /tmp/human && echo revoked'), 'revoked')
  await assert.rejects(tool(actor, action('observe')), { status: 409 })
  w.last -= 11000
  await sweep()
  assert.throws(() => find(actor.uid, w.sid))
  assert.equal(await docker('ps', '-aq', '--filter', 'id=' + w.id), '')
  const fresh = await tool(actor, action('new_browser'))
  assert.notEqual(fresh.browser_id, w.sid)
  selected = fresh.browser_id
  const next = find(actor.uid, fresh.browser_id)
  await assert.rejects(tool(actor, action('close', { epoch: session.epoch })), { status: 409 })
  const blocker = serial(next.key, () => new Promise((r) => setTimeout(r, 100)))
  const queued = tool(actor, action('open'))
  const transfer = requestControl(next, 'takeover', 'operator', next.epoch)
  await assert.rejects(queued, { status: 409 })
  await blocker
  assert.equal((await transfer).state, 'human')
  console.log(
    'PASS control barrier, stale generation, capacity, submit/URL denial, lease expiry without resume, idle removal and replacement',
  )
} finally {
  await sweep(true)
}
