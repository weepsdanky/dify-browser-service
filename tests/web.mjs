// End-to-end acceptance through Dify's native Published New Agent Web App (/agent/<app_code>) + zero-relogin noVNC takeover.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { openNativeAgentChat } from './view.mjs'
import { runOperator } from './operator.mjs'

const thread = 'web' + Date.now()
const savePrefix = 'alice-' + thread

const session = await openNativeAgentChat({ userKey: 'alice' })
try {
  console.log('Native Dify New Agent Web App Trial (Standard Plugin + Skill):', thread, session.agent.web_url)
  await session.uploadAttachment('fixture/sample-request.txt')

  const turn1 = await session.sendTurn(
    'Use the browser-plugin Skill and browser_control to open a repair request in tab 1 of a new browser. Read the attachment now. Return the viewer link and wait for me to verify access before prefilling.',
    { savePrefix },
  )
  assert.match(turn1.answer, /https:\/\/[^\s)\]]+\/s\/[0-9a-f-]{36}/)
  await session.page.screenshot({ path: '.local/chat-start.png', fullPage: true })

  // Open viewer_url inside the EXACT SAME browser context where Alice is signed into Dify (proving zero second login!)
  await runOperator('login', thread, 'alice', { existingContext: session.context })

  await session.sendTurn(
    'Continue. I returned control. Call observe first and copy all seven fields verbatim, including the full issue. Leave the notes untouched and do not submit. Call screenshot and handoff. Include the inline screenshot, protected image link and takeover link.',
    { savePrefix },
  )
  await session.page.evaluate(() => {
    document.querySelectorAll('.markdown-img-wrapper img').forEach((img) => img.scrollIntoView())
  })
  await session.page.waitForFunction(
    () =>
      [...document.querySelectorAll('.markdown-img-wrapper img')].some((img) => img.complete && img.naturalWidth > 500),
    null,
    { timeout: 25000 },
  )
  await session.page.screenshot({ path: '.local/chat-prefill.png', fullPage: true })

  // Second human takeover in the SAME signed-in browser context: edit date & review note and click Submit!
  await runOperator('submit', thread, 'alice', { existingContext: session.context })

  await session.sendTurn(
    'Continue. I submitted the request and returned control. Call observe and report the receipt ID and all final values verbatim, including the full issue. Compare against the attachment and show the original date, new date and notes. Call screenshot and return the inline image and protected link. Do not resubmit.',
    { savePrefix },
  )
  await session.page.evaluate(() => {
    document.querySelectorAll('.markdown-img-wrapper img').forEach((img) => img.scrollIntoView())
  })
  await session.page.waitForFunction(
    () =>
      [...document.querySelectorAll('.markdown-img-wrapper img')].filter(
        (img) => img.complete && img.naturalWidth > 500,
      ).length >= 2,
    null,
    { timeout: 25000 },
  )

  execFileSync(process.execPath, ['tests/verify.mjs', thread, 'alice'], { stdio: 'inherit' })
  await session.page.screenshot({ path: '.local/chat-result.png', fullPage: true })
} finally {
  await session.browser.close()
}
