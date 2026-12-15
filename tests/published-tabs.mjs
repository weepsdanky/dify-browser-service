import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { openNativeAgentChat } from './view.mjs'
import { runOperator } from './operator.mjs'

const run = 'tabs-' + Date.now()
const savePrefix = 'alice-' + run
const session = await openNativeAgentChat({ userKey: 'alice' })
const origin = 'https://localhost:17840'
const directory = origin + '/?app=' + session.agent.app_code
const list = async () => {
  const response = await session.context.request.post(origin + '/browsers', {
    headers: { Origin: origin },
    data: { app: session.agent.app_code },
  })
  assert.equal(response.status(), 200)
  return (await response.json()).browsers
}
try {
  const before = (await list()).map((b) => b.browser_id)
  const a = await session.sendTurn(
    'Use browser_control new_browser to create an independent browser. Leave the page blank. Do not open a request or take control. Give me its number and link.',
  )
  const created = (await list()).filter((b) => !before.includes(b.browser_id))
  assert.equal(created.length, 1, a.answer)
  const b = created[0]
  console.log('A created', b.browser_number, b.browser_id, a.conversationId)
  await session.startNewConversation()
  await session.uploadAttachment('fixture/sample-request.txt')
  const target = 'tab 2 of browser ' + b.browser_number
  const turn = await session.sendTurn(
    'First use list to find browser ' +
      b.browser_number +
      '. Use new_tab to create a second tab, then open the repair request there. Keep the first tab. Give me the takeover link for tab 2. Read and retain the seven original attachment values now, but wait until I verify access before prefilling.',
    { savePrefix },
  )
  assert.notEqual(turn.conversationId, a.conversationId)
  const active = (await list()).find((x) => x.browser_id === b.browser_id)
  assert.deepEqual(active.tabs, [1, 2], turn.answer)
  assert.equal(active.state, 'waiting', turn.answer)
  assert.equal(active.tab_id, 2)
  assert.ok(turn.answer.includes(active.viewer_url), turn.answer)
  assert.equal((await list()).length, before.length + 1)
  console.log('B reused browser with tab 2', turn.conversationId, active.viewer_url)
  const dir = await session.context.newPage()
  await dir.goto(directory)
  const targetLink = dir
    .locator('a')
    .filter({ hasText: 'Tab 2' })
    .and(dir.locator('a[href$="/s/' + b.browser_id + '?tab=2"]'))
  await targetLink.click()
  await dir.locator('#take').waitFor()
  assert.equal(await dir.locator('#page').inputValue(), '2')
  await dir.close()
  await runOperator('login', run, 'alice', { existingContext: session.context })
  await session.sendTurn(
    'Continue. I verified access and returned control of ' +
      target +
      '. Call observe first, then copy all seven attachment values verbatim. Leave review notes unchanged. Call screenshot and handoff. Return the screenshot and takeover links. Do not submit.',
    { savePrefix },
  )
  const state = (await list()).find((x) => x.browser_id === b.browser_id)
  assert.equal(state.state, 'waiting', 'prefill did not reach handoff')
  const audit = (await import('node:fs')).readFileSync(process.env.SERVICE_LOG || '.local/service.log', 'utf8')
  const hash = (await import('node:crypto')).createHash('sha256').update(b.browser_id).digest('hex').slice(0, 12)
  assert.ok(
    audit.split('\n').some((line) => line.includes(hash) && line.includes('"op":"fill"')),
    'no prefill, stop before submission',
  )
  assert.equal(state.tab_id, 2)
  await runOperator('submit', run, 'alice', { existingContext: session.context })
  await session.sendTurn(
    'Continue. I edited and submitted the form in tab 2 and returned control. Use observe and screenshot to read the receipt. Return the request ID, every final value verbatim including the full issue and notes, the original and new dates, and protected screenshot and browser links. Do not resubmit.',
    { savePrefix },
  )
  execFileSync(process.execPath, ['tests/verify.mjs', run, 'alice'], { stdio: 'inherit' })
  const result = {
    run,
    agent: session.agent.web_url,
    directory,
    viewer: active.viewer_url,
    browser: b.browser_number,
    conversation_a: a.conversationId,
    conversation_b: turn.conversationId,
  }
  await session.page.screenshot({ path: '.local/receipt-chat.png' })
  writeFileSync('.local/verified.json', JSON.stringify(result, null, 2))
  console.log('VERIFIED', JSON.stringify(result))
} finally {
  await session.browser.close()
}
