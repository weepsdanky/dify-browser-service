import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
const [port, sid, secondNumber] = process.argv.slice(2)
const origin = 'https://localhost:' + port
const accounts = JSON.parse(readFileSync('.local/test-accounts.json'))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const name of ['alice', 'bob']) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true })
    const page = await context.newPage()
    await page.goto(origin)
    await page.getByLabel('Email').fill(accounts[name].email)
    await page.getByLabel('Password').fill(accounts[name].password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    if (name === 'alice') {
      await page.getByRole('heading', { name: 'Browser ' + secondNumber, exact: true }).waitFor()
      if (process.env.PORTAL_SCREENSHOTS) {
        await page.setViewportSize({ width: 1280, height: 760 })
        await page.screenshot({ path: 'evidence/browser-directory.png' })
        await page.setViewportSize({ width: 390, height: 844 })
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        await page.screenshot({
          path: 'evidence/browser-directory-mobile.png',
          fullPage: true,
        })
        await page.setViewportSize({ width: 1440, height: 1000 })
        await page.locator('a[href$="/s/' + sid + '?tab=1"]').click()
        await page.locator('#take').click()
        await page.getByText('You have control', { exact: true }).waitFor()
        await page.waitForFunction(() => document.querySelector('canvas')?.width === 1360)
        await page.waitForTimeout(1100)
        await page.screenshot({ path: 'evidence/browser-takeover.png' })
        await page.locator('#release').click()
        await page.getByText('Control returned', { exact: true }).waitFor()
        await page.locator('#directory').click()
      }
      await page.locator('a[href$="/s/' + sid + '?tab=2"]').click()
      await page.locator('#take').click()
      await page.getByText('You have control', { exact: true }).waitFor()
      assert.match(await page.locator('#name').innerText(), /Tab 2/)
      await page.waitForFunction(() => document.querySelector('canvas')?.width === 1360)
      await page.locator('#release').click()
      await page.getByText('Control returned', { exact: true }).waitFor()
    } else {
      await page.getByText('No active browsers', { exact: false }).waitFor()
      const denied = await context.request.post(origin + '/state', {
        headers: { Origin: origin },
        data: { sid, tab: crypto.randomUUID() },
      })
      assert.equal(denied.status(), 404)
    }
    await context.close()
  }
  console.log('PASS React directory, Dify login, selected target, noVNC desktop, release and Bob denial')
} finally {
  await browser.close()
}
