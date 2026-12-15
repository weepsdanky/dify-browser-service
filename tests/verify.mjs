import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { request } from 'playwright-core'
import { answer, testAccounts } from './view.mjs'
import { difyApiUrl, local } from '../src/auth.mjs'
import { docker } from '../src/worker.mjs'

const thread = process.argv[2] || 'order'
const userKey = process.argv[3] || 'alice'
const accounts = testAccounts()
const prefix = userKey + '-' + thread
const replies = readdirSync('.local')
  .filter((n) => n.startsWith(prefix + '-') && n.endsWith('.md'))
  .sort()
  .map(local)

const links = replies.flatMap((r) => r.match(/https:\/\/[^\s)\]]+\/s\/[0-9a-f-]{36}(?![/0-9a-f-])/g) || [])
assert.equal(new Set(links).size, 1, 'conversation must reuse one browser: ' + JSON.stringify(links))
const link = links[0],
  sid = link.split('/').at(-1),
  origin = new URL(link).origin

const record = JSON.parse(await docker('exec', 'dify-browser-' + sid, 'cat', '/tmp/receipt.json'))
if (thread.startsWith('tabs-')) {
  const pages = JSON.parse(
    await docker('exec', 'dify-browser-' + sid, 'curl', '-fsS', 'http://127.0.0.1:9222/json/list'),
  ).filter((page) => page.type === 'page')
  assert.deepEqual(pages.map((page) => page.url).sort(), ['about:blank', 'http://127.0.0.1:16081/'])
}
const expected = JSON.parse(local(thread + '.expected.json'))
const document = readFileSync('fixture/sample-request.txt', 'utf8').split('\n')
const fields = Object.fromEntries(
  ['customer', 'device', 'part', 'date', 'priority', 'contact', 'issue'].map((name, i) => [
    name,
    document[i + 1].split(': ').slice(1).join(': '),
  ]),
)
const final = answer(prefix)
assert.deepEqual(record.fields, { ...fields, ...expected })
assert.match(record.id, /^DEMO-[A-F0-9]{6}$/)
for (const value of [record.id, ...Object.values(record.fields)])
  assert.ok(final.includes(value), 'final response missing ' + value)
assert.ok(final.includes(fields.date), 'original date comparison missing')

const state = await docker('exec', 'dify-browser-' + sid, 'sh', '-c', 'test ! -f /tmp/human && echo released')
assert.equal(state, 'released')

const portalShots = [
  ...new Set(replies.flatMap((s) => s.match(/https:\/\/[^\s)\]]+\/s\/[0-9a-f-]{36}\/image\/[0-9a-f-]{36}/g) || [])),
]
assert.ok(portalShots.length >= 2, 'expected >=2 protected portal screenshots, got ' + portalShots.length)

const otherKey = userKey === 'alice' ? 'bob' : 'alice'
const hashes = new Set()

// Verify zero-relogin native Dify cookie authorization: anonymous -> 401, other Dify user -> 404, owner -> 200.
const cookieApiOrigin = `http://${new URL(origin).hostname}:15011`
for (const who of [null, otherKey, userKey]) {
  const c = await request.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: { Origin: origin } })
  if (who) {
    const encodedPassword = Buffer.from(accounts[who].password, 'utf8').toString('base64')
    const loginRes = await c.post(cookieApiOrigin + '/console/api/login', {
      data: { email: accounts[who].email, password: encodedPassword, mode: 'console' },
    })
    assert.equal(loginRes.status(), 200, 'Dify native login failed for ' + who)
    const exRes = await c.get(cookieApiOrigin + '/console/api/login?mode=end_user')
    assert.equal(exRes.status(), 200, 'Dify webapp session exchange failed for ' + who)
  }
  const st = await c.post(origin + '/state', { data: { sid, tab: crypto.randomUUID() } })
  assert.equal(st.status(), who === userKey ? 200 : who ? 404 : 401)
  for (const url of portalShots) {
    assert.ok(url.startsWith(link + '/image/'))
    const r = await c.get(url)
    assert.equal(r.status(), who === userKey ? 200 : who ? 404 : 401)
    if (who === userKey) {
      const bytes = await r.body()
      assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
      hashes.add(createHash('sha256').update(bytes).digest('hex'))
    }
  }
  await c.dispose()
}
assert.ok(hashes.size >= 2)
console.log(
  'PASS receipt, original fields, human changes, same session, zero-relogin Dify session reuse and protected screenshots',
  record.id,
  expected,
  [...hashes],
)
