import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { difyApiUrl, local } from '../src/auth.mjs'

export const testAccounts = () => JSON.parse(local('test-accounts.json'))
export const agentInfo = () => JSON.parse(local('agent.json'))

export const answer = (prefix) =>
  local(
    readdirSync('.local')
      .filter((s) => s.startsWith(prefix + '-') && s.endsWith('.md'))
      .sort()
      .at(-1),
  )

export async function seedDifyNativeCookies(context, account, { cookieOrigin = 'http://localhost:15011' } = {}) {
  const encodedPassword = Buffer.from(account.password, 'utf8').toString('base64')
  const loginRes = await context.request.post(cookieOrigin + '/console/api/login', {
    data: { email: account.email, password: encodedPassword, mode: 'console' },
  })
  assert.equal(loginRes.status(), 200, 'Dify native login failed for ' + account.email)
  const exchangeRes = await context.request.get(cookieOrigin + '/console/api/login?mode=end_user')
  assert.equal(exchangeRes.status(), 200, 'Dify webapp session exchange failed for ' + account.email)
}

export async function openNativeAgentChat({ userKey = 'alice', headless = !process.env.VISIBLE } = {}) {
  const agent = agentInfo()
  const account = userKey ? testAccounts()[userKey] : null
  const browser = await chromium.launch({ channel: 'chrome', headless })
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1360, height: 980 },
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => console.error('webapp pageerror:', e.message))

  const chatInput = page.locator('textarea[placeholder]:not([aria-label="Webhook URL"]):not([aria-hidden="true"])')
  await page.goto(agent.web_url)
  await chatInput.waitFor({ state: 'visible', timeout: 45000 })

  const signInBtn = page.locator('button:has(.i-ri-user-fill)')
  if (account) {
    await signInBtn.waitFor({ state: 'visible', timeout: 20000 })
    await signInBtn.click()
    await page.waitForURL(/\/signin\?/, { timeout: 30000 })
    await page.locator('input[type="email"]').waitFor({ state: 'visible', timeout: 20000 })
    await page.locator('input[type="email"]').fill(account.email)
    await page.locator('input[type="password"]').fill(account.password)
    await page.locator('button[type="submit"]').click()
    await page.waitForURL(
      (u) => u.pathname.includes('/agent/' + agent.app_code) || u.pathname.includes('/migrate-conversations'),
      { timeout: 30000 },
    )
    for (let i = 0; i < 20; i++) {
      if (page.url().includes('/migrate-conversations')) {
        const confirmBtn = page.locator('form button[type="submit"]')
        await confirmBtn.waitFor({ state: 'visible', timeout: 30000 })
        await confirmBtn.click()
        await page.waitForURL((u) => u.pathname.includes('/agent/' + agent.app_code), {
          timeout: 30000,
        })
        break
      }
      if ((await chatInput.isVisible().catch(() => false)) && !(await signInBtn.isVisible().catch(() => true))) {
        break
      }
      await page.waitForTimeout(500)
    }
    await chatInput.waitFor({ state: 'visible', timeout: 30000 })
    await signInBtn.waitFor({ state: 'hidden', timeout: 20000 })
  }

  async function uploadAttachment(filePath) {
    await page.locator('button:has(.i-ri-attachment-line)').click()
    const fileInput = page.locator('input[type="file"][accept]')
    await fileInput.waitFor({ state: 'attached', timeout: 10000 })
    const [uploadRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/files/upload') && r.request().method() === 'POST', {
        timeout: 30000,
      }),
      fileInput.setInputFiles(filePath),
    ])
    assert.ok(uploadRes.ok(), 'Attachment upload failed with status ' + uploadRes.status())
    await chatInput.click()
  }

  async function sendTurn(prompt, { savePrefix } = {}) {
    await chatInput.waitFor({ state: 'visible', timeout: 20000 })
    await chatInput.fill(prompt)
    const sendBtn = page.locator('button:has(.i-ri-send-plane-2-fill)')
    await page.waitForFunction(
      () => {
        const btn = document.querySelector('button .i-ri-send-plane-2-fill')?.closest('button')
        return Boolean(btn && !btn.disabled)
      },
      null,
      { timeout: 15000 },
    )
    const chatResPromise = page.waitForResponse(
      (r) => r.url().includes('/chat-messages') && r.request().method() === 'POST',
      { timeout: 90000 },
    )
    await sendBtn.click()
    const chatRes = await chatResPromise
    assert.equal(chatRes.status(), 200, 'POST /chat-messages failed with ' + chatRes.status())
    await chatRes.finished()
    const raw = await chatRes.text()

    let text = ''
    let conversationId = ''
    let ended = false
    for (const line of raw.split('\n')) {
      if (!line.startsWith('data: ')) continue
      const d = JSON.parse(line.slice(6))
      if (d.conversation_id) conversationId = d.conversation_id
      if (d.event === 'agent_message' || d.event === 'message') text += d.answer || ''
      else if (d.event === 'error') throw new Error('Agent stream error: ' + (d.message || JSON.stringify(d)))
      else if (d.event === 'message_end') ended = true
    }
    assert.ok(ended && text.trim().length > 0, 'Agent response stream incomplete')
    assert.ok(conversationId, 'Missing conversation_id in SSE stream')

    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-testid="agent-roster-response-content"]')),
      null,
      { timeout: 20000 },
    )
    await page.waitForTimeout(800)

    if (savePrefix) {
      const cidPath = `.local/${savePrefix}.cid`
      if (existsSync(cidPath)) {
        assert.equal(readFileSync(cidPath, 'utf8').trim(), conversationId, 'Conversation ID changed mid-thread')
      } else {
        writeFileSync(cidPath, conversationId, { mode: 0o600 })
      }
      writeFileSync(`.local/${savePrefix}-${Date.now()}.md`, text, { mode: 0o600 })
    }
    return { answer: text, conversationId }
  }

  async function startNewConversation() {
    await page.locator('button:has(.i-ri-edit-box-line)').click()
    await page.waitForTimeout(600)
  }

  return { browser, context, page, agent, account, uploadAttachment, sendTurn, startNewConversation }
}

export async function desktop(prefixOrUrl, userKey = 'alice', { existingContext = null } = {}) {
  const url = prefixOrUrl.startsWith('https://')
    ? prefixOrUrl
    : answer(prefixOrUrl).match(/https:\/\/[^\s)\]]+\/s\/[a-f0-9-]{36}(?:\?tab=\d+)?/)[0]
  const account = testAccounts()[userKey]
  let browser = null
  let context = existingContext
  if (!context) {
    browser = await chromium.launch({ channel: 'chrome', headless: !process.env.VISIBLE })
    context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1360, height: 1118 },
    })
    if (process.env.TEST_PORTAL) {
      const login = await context.newPage()
      await login.goto(new URL(url).origin)
      await login.getByLabel('Email').fill(account.email)
      await login.getByLabel('Password').fill(account.password)
      await login.getByRole('button', { name: 'Sign in' }).click()
      await login.getByRole('heading', { name: 'Browser directory' }).waitFor()
      await login.close()
    } else await seedDifyNativeCookies(context, account)
  }
  const page = await context.newPage()
  await page.setViewportSize({ width: 1360, height: 1118 })
  page.on('pageerror', (e) => console.error(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) console.warn(m.text().slice(0, 120))
  })
  // Navigate directly using native Dify login state — MUST NOT require filling the portal login form!
  await page.goto(url)
  const canvas = page.locator('canvas').first()
  async function connected() {
    await page.waitForFunction(() => document.querySelector('canvas')?.width === 1360, null, {
      timeout: 15000,
    })
    await page.waitForTimeout(1800)
  }
  await connected()
  assert.equal(
    await page.locator('form').isHidden(),
    true,
    'noVNC must reuse Dify login state without showing login form',
  )
  async function takeover() {
    await page.locator('#take').click()
    await page.waitForFunction(() => !document.querySelector('#release').hidden)
    await connected()
  }
  async function release() {
    await page.locator('#release').click()
    await page.waitForFunction(() => document.querySelector('#mode').textContent === 'Control returned')
  }
  const shot = async (name) => canvas.screenshot({ path: '.local/' + name + '.png', timeout: 5000 })
  const close = async () => {
    await page.close().catch(() => {})
    if (browser) await browser.close()
  }
  return { browser, context, page, canvas, takeover, release, shot, close, url, account }
}
