import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { approve, cloudGrant, cloudPortal, initialize, requestBinding } from '../src/cloud.mjs'
import { pluginActor } from '../src/plugin-api.mjs'

test('Cloud registration requires approval and isolates operators', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'browser-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  initialize(dir)
  assert.throws(() => initialize(dir), /EEXIST/)
  const portal = cloudPortal(dir)
  assert.equal(await portal.reuseCookies('anything'), null)
  const register = (actor) => {
    let ref
    assert.throws(
      () => requestBinding(dir, cloudGrant(dir), actor),
      (e) => {
        ref = e.message
        return e.status === 403 && /^pending_[a-p]{16}$/.test(ref)
      },
    )
    return ref
  }
  const a = { user_id: randomUUID() },
    b = { user_id: randomUUID() }
  assert.throws(() => requestBinding(dir, cloudGrant(dir), { ...a, uid: b.user_id }), /unbound_identity/)
  const ref = register(a)
  assert.equal(register(a), ref)
  await assert.rejects(pluginActor(cloudGrant(dir), a), /unbound_user/)
  const pw = approve(dir, ref, 'A@example.org')
  const user = await portal.authAccount('a@example.org', pw)
  assert.equal((await pluginActor(cloudGrant(dir), a)).uid, user.uid)
  requestBinding(dir, cloudGrant(dir), a)
  await assert.rejects(portal.authAccount('a@example.org', 'wrong'), /login_failed/)
  await assert.rejects(pluginActor(cloudGrant(dir), b), /unbound_user/)
  const other = register(b)
  assert.throws(() => approve(dir, other, 'a@example.org'), /already_bound/)
  approve(dir, other, 'b@example.org')
  assert.notEqual((await pluginActor(cloudGrant(dir), b)).uid, user.uid)
  const stale = register({ user_id: randomUUID() })
  writeFileSync(join(dir, 'pending', stale.slice(8)), JSON.stringify({ user: randomUUID(), expires: 1 }))
  assert.throws(() => approve(dir, stale, 'c@example.org'), /expired_registration/)
})
