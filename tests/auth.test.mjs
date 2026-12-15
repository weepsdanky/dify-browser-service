import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  Failure,
  authenticateDifyAccount,
  resolveDifySessionFromCookies,
  same,
  sign,
  verifyDifyAppEndUser,
} from '../src/auth.mjs'
import { pluginActor, validateGrants } from '../src/plugin-api.mjs'
import { serial } from '../src/control.mjs'

test('HMAC sign and timing-safe comparison reject tampering', () => {
  const secret = 'a'.repeat(64)
  const payload = Buffer.from(JSON.stringify({ hello: 'world' }))
  const sig = sign(payload, secret)
  assert.equal(same(sig, sign(payload, secret)), true)
  assert.equal(same(sig, sign(Buffer.from('{"hello":"tampered"}'), secret)), false)
  assert.equal(same(sig, 'short'), false)
})

test('authenticateDifyAccount verifies Dify Passport cookie and cleans up session', async () => {
  const accountId = randomUUID()
  const exp = Math.floor(Date.now() / 1000) + 1800
  const jwtHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const jwtBody = Buffer.from(JSON.stringify({ user_id: accountId, sub: 'Console API Passport', exp })).toString(
    'base64url',
  )
  const fakeJwt = `${jwtHeader}.${jwtBody}.sig`

  const calls = []
  const fakeFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null })
    if (url.endsWith('/console/api/login')) {
      if (calls.length === 1) {
        // Simulate deployment falling back from end_user to console mode on 403
        return new Response(JSON.stringify({ code: 'forbidden' }), { status: 403 })
      }
      return new Response(JSON.stringify({ result: 'success' }), {
        status: 200,
        headers: {
          'Set-Cookie': `access_token=${fakeJwt}; HttpOnly; Path=/`,
        },
      })
    }
    return new Response(JSON.stringify({ result: 'success' }), { status: 200 })
  }

  const verified = await authenticateDifyAccount('Alice@Example.com', 'Secret123!', {
    apiUrl: 'http://127.0.0.1:15011',
    fetchImpl: fakeFetch,
  })
  assert.equal(verified.uid, accountId.toLowerCase())
  assert.equal(verified.email, 'alice@example.com')
  assert.equal(calls[0].body.mode, 'end_user')
  assert.equal(calls[1].body.mode, 'console')

  await assert.rejects(
    authenticateDifyAccount('alice@example.com', 'wrong', {
      apiUrl: 'http://127.0.0.1:15011',
      fetchImpl: async () => new Response(JSON.stringify({ code: 'unauthorized' }), { status: 401 }),
    }),
    (err) => err instanceof Failure && err.status === 401,
  )
})

test('a failed operation cannot poison the per-browser serial barrier', async () => {
  const order = []
  const first = serial('a', async () => {
    await new Promise((r) => setTimeout(r, 20))
    order.push('done')
    throw Error('fail')
  })
  const next = serial('a', () => order.push('handoff'))
  await serial('b', () => order.push('other'))
  await assert.rejects(first)
  await next
  assert.deepEqual(order, ['other', 'done', 'handoff'])
})

test('resolveDifySessionFromCookies reuses native Dify WebApp session without re-entering credentials', async () => {
  const endUserId = randomUUID()
  const fakeFetch = async (url, opts) => {
    if (url.endsWith('/api/account/profile')) {
      return new Response(JSON.stringify({ email: 'Alice@Example.org', name: 'Alice' }), { status: 200 })
    }
    if (url.endsWith('/api/passport?mode=end_user')) {
      assert.equal(opts.headers['X-App-Code'], 'demo-code')
      assert.match(opts.headers.Cookie, /webapp_access_token=web-jwt/)
      return new Response(JSON.stringify({ access_token: 'app-passport-jwt' }), { status: 200 })
    }
    if (url.endsWith('/api/site')) {
      assert.equal(opts.headers['X-App-Code'], 'demo-code')
      assert.equal(opts.headers['X-App-Passport'], 'app-passport-jwt')
      return new Response(JSON.stringify({ end_user_id: endUserId }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }

  const reused = await resolveDifySessionFromCookies('foo=1; webapp_access_token=web-jwt', {
    appCode: 'demo-code',
    apiUrl: 'http://127.0.0.1:15011',
    fetchImpl: fakeFetch,
  })
  assert.ok(reused)
  assert.deepEqual(reused.uids, [endUserId.toLowerCase()])
  assert.equal(reused.email, 'alice@example.org')
})

test('dynamic pluginActor admits authenticated EndUsers and rejects anonymous WebApp guests', async () => {
  const authedEndUser = randomUUID(),
    anonEndUser = randomUUID()
  const grant = {
    secret: 'b'.repeat(64),
    user_from: 'end-user',
    app_code: 'demo-code',
    app_api_key: 'app-test-service-key',
  }

  const fakeFetch = async (url, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer app-test-service-key')
    if (url.endsWith('/v1/end-users/' + authedEndUser.toLowerCase())) {
      return new Response(JSON.stringify({ id: authedEndUser, is_anonymous: false }), { status: 200 })
    }
    return new Response(JSON.stringify({ id: anonEndUser, is_anonymous: true }), { status: 200 })
  }

  const verifyEndUser = (key, id) =>
    verifyDifyAppEndUser(key, id, { apiUrl: 'http://127.0.0.1:15011', fetchImpl: fakeFetch })

  const ok = await pluginActor(grant, { user_id: authedEndUser }, { verifyEndUser })
  assert.equal(ok.uid, authedEndUser.toLowerCase())
  assert.equal(ok.app_code, 'demo-code')

  await assert.rejects(
    pluginActor(grant, { user_id: anonEndUser }, { verifyEndUser }),
    (err) => err instanceof Failure && err.status === 403 && err.message === 'unbound_user',
  )
})

test('signed actor accepts only platform user_id', async () => {
  const user_id = randomUUID()
  for (const extra of [{ app_id: randomUUID() }, { conversation: randomUUID() }, { account_id: randomUUID() }])
    await assert.rejects(pluginActor({}, { user_id, ...extra }), { status: 403 })
})

test('configuration requires unique signing keys and complete user bindings', () => {
  const entry = { secret: 'b'.repeat(64), user_from: 'end-user', users: { [randomUUID()]: randomUUID() } }
  assert.deepEqual(validateGrants([entry]), [entry])
  for (const invalid of [
    [],
    [null],
    [entry, entry],
    [{ ...entry, users: {} }],
    [{ ...entry, secret: 'invalid' }],
    [{ ...entry, app_api_key: 'missing-code' }],
  ]) {
    assert.throws(() => validateGrants(invalid), Failure)
  }
})
