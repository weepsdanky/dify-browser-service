import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { check, isUuid, same, sign, verifyDifyAppEndUser } from './auth.mjs'

import { cloudGrant } from './cloud.mjs'

const verifiedEndUsers = new Map()

export function portalAppCode(requested) {
  const grants = loadGrants()
  const codes = [...new Set(grants.map((g) => g.app_code).filter(Boolean))]
  if (!requested) return codes.length === 1 ? codes[0] : null
  check(codes.includes(requested), 404, 'unavailable')
  return requested
}

// Each signing key is scoped to one published app. It supports either a static
// operator-approved EndUser->Account map (`users`) or dynamic verification of
// authenticated non-anonymous Dify Web App EndUsers (`app_api_key` + `app_code`).
export function loadGrants() {
  if (process.env.CLOUD_ACCESS_DIR) return [cloudGrant(process.env.CLOUD_ACCESS_DIR)]
  const path = process.env.PLUGIN_GRANTS || '.local/plugin-grants.json'
  let grants
  try {
    grants = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    check(false, 503, 'plugin_not_configured')
  }
  return validateGrants(grants)
}

export function validateGrants(grants) {
  check(Array.isArray(grants) && grants.length > 0, 503, 'invalid_grants')
  const keys = new Set()
  for (const grant of grants) {
    check(
      typeof grant?.secret === 'string' && /^[a-f0-9]{64}$/.test(grant.secret) && !keys.has(grant.secret),
      503,
      'invalid_signing_key',
    )
    keys.add(grant.secret)
    const validStaticUsers =
      grant.users &&
      typeof grant.users === 'object' &&
      Object.keys(grant.users).length > 0 &&
      Object.entries(grant.users).every(([k, v]) => isUuid(k) && isUuid(v))
    const validDynamicApp =
      typeof grant.app_api_key === 'string' &&
      grant.app_api_key.length >= 12 &&
      typeof grant.app_code === 'string' &&
      grant.app_code.length >= 1
    check(
      grant.user_from === 'end-user' &&
        (validStaticUsers || validDynamicApp) &&
        (!('users' in grant) || validStaticUsers) &&
        (!('app_api_key' in grant) || validDynamicApp),
      503,
      'invalid_grant',
    )
  }
  return grants
}

export function pluginGrant(headers, bytes) {
  const grant = loadGrants().find((g) => same(createHash('sha256').update(g.secret).digest('hex'), headers['x-key-id']))
  check(grant && same(headers['x-sign'], sign(bytes, grant.secret)), 401, 'invalid_signature')
  return grant
}

export async function pluginActor(grant, actor, { verifyEndUser = verifyDifyAppEndUser } = {}) {
  check(actor && Object.keys(actor).length === 1 && isUuid(actor.user_id), 403, 'unbound_identity')
  const endUserId = actor.user_id.toLowerCase()
  let uid = null

  if (grant.users && Object.prototype.hasOwnProperty.call(grant.users, actor.user_id)) {
    const mapped = grant.users[actor.user_id]
    check(isUuid(mapped), 403, 'unbound_user')
    uid = mapped.toLowerCase()
  } else if (grant.users && Object.prototype.hasOwnProperty.call(grant.users, endUserId)) {
    const mapped = grant.users[endUserId]
    check(isUuid(mapped), 403, 'unbound_user')
    uid = mapped.toLowerCase()
  } else if (grant.app_api_key) {
    const cacheKey = createHash('sha256').update(grant.app_api_key).digest('hex') + ':' + endUserId
    const cachedUntil = verifiedEndUsers.get(cacheKey) || 0
    if (cachedUntil > Date.now()) {
      uid = endUserId
    } else {
      const ok = await verifyEndUser(grant.app_api_key, endUserId)
      check(ok, 403, 'unbound_user')
      verifiedEndUsers.set(cacheKey, Date.now() + 600000)
      uid = endUserId
    }
  } else {
    check(false, 403, 'unbound_user')
  }

  return {
    uid,
    end_user_id: endUserId,
    app_code: grant.app_code || null,
  }
}
