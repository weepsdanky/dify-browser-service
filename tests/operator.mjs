// Drive only the outer noVNC canvas, never the remote DOM or the site's HTTP API.
import { pathToFileURL } from 'node:url'
import { desktop } from './view.mjs'
import { local } from '../src/auth.mjs'
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'

export async function runOperator(stage, thread = 'order', userKey = 'alice', { existingContext = null } = {}) {
  const d = await desktop(userKey + '-' + thread, userKey, { existingContext })
  const { canvas, page } = d
  const click = async (x, y) => {
    const box = await canvas.boundingBox()
    await canvas.click({ position: { x: (x * box.width) / 1360, y: (y * box.height) / 1050 } })
  }
  const type = async (text) => {
    await page.keyboard.type(text, { delay: 85 })
  }

  try {
    await d.takeover()
    await d.shot('before-' + stage)
    if (stage === 'login') {
      await click(440, 319)
      await type(local('code'))
      await click(240, 369)
    } else if (stage === 'submit') {
      const date = '2027-03-' + (10 + Math.floor(Math.random() * 18))
      const review = 'reviewed-' + randomBytes(5).toString('hex')
      writeFileSync('.local/' + thread + '.expected.json', JSON.stringify({ date, review }), { mode: 0o600 })
      await click(788, 436)
      await page.keyboard.press('Control+a')
      await type(date)
      await click(400, 722)
      await type(review)
      await click(179, 854)
      await d.shot('edited')
      await click(276, 908)
    } else throw Error('unknown step')
    await page.waitForTimeout(1200)
    await d.shot('after-' + stage)
    await d.release()
  } finally {
    await d.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [stage, thread = 'order', userKey = 'alice'] = process.argv.slice(2)
  await runOperator(stage, thread, userKey)
}
