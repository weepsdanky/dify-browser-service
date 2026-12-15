import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { check, isUuid, same, sign } from './auth.mjs'

const digest = (s) => createHash('sha256').update(s).digest('hex')
const ttl = 15 * 60 * 1000
const file = (dir) => join(dir, 'access.json')
const load = (path) => JSON.parse(readFileSync(path, 'utf8'))

export function initialize(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(file(dir), JSON.stringify({ secret: randomBytes(32).toString('hex'), operators: [] }), {
    mode: 0o600,
    flag: 'wx',
  })
}

export function cloudGrant(dir) {
  const { secret, operators } = load(file(dir))
  check(
    typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret) && Array.isArray(operators),
    503,
    'invalid_cloud_config',
  )
  const users = {}
  for (const op of operators) {
    check(isUuid(op.user) && isUuid(op.uid) && !users[op.user], 503, 'invalid_cloud_config')
    users[op.user] = op.uid
  }
  return { secret, users, user_from: 'end-user' }
}

// Only called for authenticated plugin requests. A reference never grants access.
export function requestBinding(dir, grant, actor) {
  check(actor && Object.keys(actor).length === 1 && isUuid(actor.user_id), 403, 'unbound_identity')
  const user = actor.user_id.toLowerCase()
  if (grant.users[user]) return
  const pending = join(dir, 'pending')
  mkdirSync(pending, { recursive: true, mode: 0o700 })
  for (const name of readdirSync(pending)) {
    if (!/^[a-p]{16}$/.test(name)) continue
    const path = join(pending, name)
    const record = load(path)
    if (record.expires <= Date.now()) unlinkSync(path)
    else if (record.user === user) check(false, 403, 'pending_' + name)
  }
  check(readdirSync(pending).length < 100, 429, 'registration_full')
  const expires = Date.now() + ttl
  const ref = referenceFor(user, expires, grant.secret)
  writeFileSync(join(pending, ref), JSON.stringify({ user, expires }), { mode: 0o600, flag: 'wx' })
  check(false, 403, 'pending_' + ref)
}

function referenceFor(user, expires, secret) {
  return sign(JSON.stringify([user, expires]), secret)
    .slice(0, 16)
    .replace(/[0-9]/g, (n) => String.fromCharCode(103 + Number(n)))
}

export function approve(dir, reference, email) {
  check(/^pending_[a-p]{16}$/.test(reference) && /^[^@\s]+@[^@\s]+$/.test(email), 400, 'invalid_registration')
  const path = join(dir, 'pending', reference.slice(8))
  const { user, expires } = load(path)
  check(isUuid(user) && expires > Date.now(), 403, 'expired_registration')
  const data = load(file(dir))
  check(same(reference.slice(8), referenceFor(user, expires, data.secret)), 403, 'invalid_registration')
  const name = email.toLowerCase()
  check(!data.operators.some((op) => op.user === user || op.email === name), 409, 'already_bound')
  const password = randomBytes(32).toString('base64url')
  data.operators.push({ user, email: name, uid: randomUUID(), hash: digest(password) })
  const tmp = file(dir) + '.' + randomUUID()
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file(dir))
  unlinkSync(path)
  return password
}

export function cloudPortal(dir) {
  return {
    reuseCookies: async () => null,
    authAccount: async (email, password) => {
      check(typeof email === 'string' && typeof password === 'string', 401, 'login_failed')
      const op = load(file(dir)).operators.find((x) => x.email === email.trim().toLowerCase())
      check(op && isUuid(op.uid) && same(op.hash, digest(password)), 401, 'login_failed')
      return { uid: op.uid, email: op.email }
    },
  }
}
