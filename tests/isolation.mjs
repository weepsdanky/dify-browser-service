// Multi-user & multi-conversation isolation across Dify's native Published New Agent Web App + /plugin/tool guards.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { authenticateDifyAccount, difyApiUrl, local, sign } from '../src/auth.mjs'
import { docker, label } from '../src/worker.mjs'
import { agentInfo, desktop, openNativeAgentChat, testAccounts } from './view.mjs'

const accounts = testAccounts()
const agent = agentInfo()
const grants = JSON.parse(local('plugin-grants.json'))
const grant = grants.find((g) => g.app_code === agent.app_code)
assert.ok(grant, 'Missing plugin grant for published app ' + agent.app_code)
const keyId = createHash('sha256').update(grant.secret).digest('hex')

const extractSid = (text) => text.match(/https:\/\/[^\s)\]]+\/s\/([a-f0-9-]{36})/)?.[1] || null

// Resolve real Dify EndUser.id for Alice and Bob on this published Web App.
const aliceResolved = await authenticateDifyAccount(accounts.alice.email, accounts.alice.password, {
  appCode: agent.app_code,
  apiUrl: difyApiUrl,
})
const bobResolved = await authenticateDifyAccount(accounts.bob.email, accounts.bob.password, {
  appCode: agent.app_code,
  apiUrl: difyApiUrl,
})
const aliceEndUserId = aliceResolved.uids.find((id) => id !== accounts.alice.account_id.toLowerCase())
const bobEndUserId = bobResolved.uids.find((id) => id !== accounts.bob.account_id.toLowerCase())
assert.ok(aliceEndUserId && bobEndUserId && aliceEndUserId !== bobEndUserId, 'Expected distinct EndUser IDs')

// 1. Anonymous guest Web App user (without Dify Account sign-in) must be denied browser allocation.
const beforeWorkers = (await docker('ps', '-q', '--filter', 'label=' + label)).split('\n').filter(Boolean)
const guest = await openNativeAgentChat({ userKey: null })
try {
  const guestTurn = await guest.sendTurn(
    'Call new_browser with browser_control. On unbound_user or an authorization error, report the error and ask me to sign in to Dify.',
  )
  assert.equal(extractSid(guestTurn.answer), null, 'Anonymous guest must not receive a browser session')
  const afterWorkers = (await docker('ps', '-q', '--filter', 'label=' + label)).split('\n').filter(Boolean)
  assert.equal(afterWorkers.length, beforeWorkers.length, 'Anonymous guest must not spawn any worker container')
  console.log('PASS anonymous Web App guest denied browser session (unbound_user, zero containers spawned)')
} finally {
  await guest.browser.close()
}

// 2. Native Web App multi-conversation (Alice Conv 1 vs Alice Conv 2) & multi-user (Bob Conv 1) isolation.
const aliceChat = await openNativeAgentChat({ userKey: 'alice' })
let mainSid, otherSid, bobSid
try {
  const t1 = await aliceChat.sendTurn(
    'Use browser_control to create an independent browser and open tab 1. Return the exact viewer_url.',
    {
      savePrefix: 'alice-order',
    },
  )
  mainSid = extractSid(t1.answer)
  assert.ok(mainSid, 'Missing viewer_url for alice-order')

  await aliceChat.startNewConversation()
  const t2 = await aliceChat.sendTurn(
    'Use browser_control to create an independent browser and open tab 1. Return the exact viewer_url.',
    {
      savePrefix: 'alice-other',
    },
  )
  otherSid = extractSid(t2.answer)
  assert.ok(otherSid, 'Missing viewer_url for alice-other')

  const bobChat = await openNativeAgentChat({ userKey: 'bob' })
  try {
    const t3 = await bobChat.sendTurn(
      'Use browser_control to create an independent browser and open tab 1. Return the exact viewer_url.',
      {
        savePrefix: 'bob-order',
      },
    )
    bobSid = extractSid(t3.answer)
    assert.ok(bobSid, 'Missing viewer_url for bob-order')

    // Cross-user viewer check with native Dify session reuse: Bob's signed-in browser context gets 404 on Alice's session!
    const bobCrossCheck = await bobChat.context.request.post('https://localhost:17840/state', {
      headers: { Origin: 'https://localhost:17840' },
      data: { sid: otherSid, tab: randomUUID() },
    })
    assert.equal(bobCrossCheck.status(), 404, 'Bob must be denied access to Alice browser session')
  } finally {
    await bobChat.browser.close()
  }

  assert.equal(new Set([otherSid, mainSid, bobSid]).size, 3, 'Each requested new browser gets a distinct worker')

  // 3. Plugin control-plane (/plugin/tool) boundary, replay, cross-user, human lock, stale request, and crash recovery checks.
  const buildActor = (userId = aliceEndUserId) => ({ user_id: userId })

  async function perform(op, extra = {}, a = buildActor(), expect = 200) {
    const body = JSON.stringify({
      actor: a,
      tool: {
        op,
        ...(['new_browser', 'list'].includes(op) ? {} : { browser_id: otherSid, tab_id: 1 }),
        request: randomBytes(16).toString('hex'),
        ...extra,
      },
      nonce: randomUUID(),
      time: Date.now(),
    })
    const send = () =>
      fetch('http://127.0.0.1:17842/plugin/tool', {
        method: 'POST',
        headers: { 'x-key-id': keyId, 'x-sign': sign(body, grant.secret) },
        body,
      })
    const r = await send()
    const result = await r.json()
    assert.equal(r.status, expect, JSON.stringify(result))
    assert.equal((await send()).status, 401)
    return result
  }

  assert.equal((await perform('status')).browser_id, otherSid)
  await perform('status', {}, buildActor(bobEndUserId), 404)
  await perform('status', {}, { ...buildActor(), app_id: randomUUID() }, 403)
  await perform('status', { user_id: bobEndUserId }, buildActor(), 422)

  // Open Alice's noVNC viewer inside Alice's SAME Dify Web App browser context (zero second login!)
  const d = await desktop('alice-other', 'alice', { existingContext: aliceChat.context })
  try {
    await d.takeover()
    const epoch = (await perform('status')).epoch
    for (const op of ['new_tab', 'observe', 'open', 'click', 'fill', 'screenshot', 'handoff', 'close'])
      await perform(op, { epoch }, buildActor(), 409)
    const secondHolder = await d.context.request.post(new URL(d.url).origin + '/takeover', {
      headers: { Origin: new URL(d.url).origin },
      data: { sid: otherSid, tab: randomUUID(), epoch },
    })
    assert.equal(secondHolder.status(), 409)
    await d.release()
    await perform('fill', { epoch: 1 }, buildActor(), 409)
    assert.equal((await perform('observe')).page, 'verification')
    console.log(
      'PASS distinct sessions, zero-relogin Dify session reuse, wrong user, identity injection, replay, human exclusion, second holder, reobserve',
    )
  } finally {
    await d.close()
  }

  const name = 'dify-browser-' + otherSid
  const forbidden = await docker(
    'exec',
    name,
    'curl',
    '-s',
    '-o',
    '/dev/null',
    '-w',
    '%{http_code}',
    '-X',
    'POST',
    'http://127.0.0.1:16081/submit',
  )
  assert.equal(forbidden, '403')
  await docker('rm', '-f', name)
  await perform('observe', {}, buildActor(), 404)
  const fresh = await perform('new_browser')
  assert.notEqual(fresh.browser_id, otherSid)
  assert.equal(await docker('inspect', '--format', '{{.State.Running}}', 'dify-browser-' + mainSid), 'true')
  assert.equal(await docker('inspect', '--format', '{{.State.Running}}', 'dify-browser-' + bobSid), 'true')
  await perform('close', { browser_id: fresh.browser_id, epoch: fresh.epoch })
  console.log('PASS forced worker loss, new browser, clean cancellation, unaffected siblings, POST denied')
} finally {
  await aliceChat.browser.close()
}
