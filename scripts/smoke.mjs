/**
 * Run against a local build served by wrangler dev. Pass the site URL as an
 * argument to test a deployment. Uses isolated profiles and closes its room.
 */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const url = process.argv[2] || 'http://127.0.0.1:8787'
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
const errors = []
const action = (page, name) => page.locator(`button[data-do="${name}"]:visible`).first()
const visible = (page, name) => action(page, name).waitFor({ state: 'visible' })
const press = (page, name) => action(page, name).click()
const visibleText = (page, text) => page.getByText(text, { exact: true }).first().waitFor({ state: 'visible' })

async function open(address = url, mobile = false) {
  const page = await browser.newPage(mobile
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 720 } })
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', m => {
    if (m.type() === 'error' && /WebGL|THREE|Uncaught/.test(m.text())) errors.push(m.text().slice(0, 150))
  })
  page.setDefaultTimeout(15000)
  await page.goto(address, { waitUntil: 'domcontentloaded' })
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 45000 })
  return page
}

async function shoot(p) {
  await press(p, 'strike')
  // A very light miss may finish while the test runner schedules its next input.
  if (await action(p, 'skip').isVisible()) await p.keyboard.press('Space')
}

async function end(p) {
  await press(p, 'menu')
  await press(p, 'leave')
  await press(p, 'home')
  await visible(p, 'single')
}

async function checkFrame(p) {
  await press(p, 'practice')
  await press(p, 'start-practice')
  await visibleText(p, 'White in hand')
  await press(p, 'view')
  await press(p, 'view')
  await press(p, 'spin')
  await p.locator('#tip').click({ position: { x: 68, y: 35 } })
  assert.ok(await p.locator('#tip span').evaluate(n => parseFloat(n.style.top) < 45))
  await press(p, 'reset-spin')
  await p.locator('#spin-panel [data-do="spin"]').click()
  await shoot(p)
  await visibleText(p, 'Player 2')
  await action(p, 'retry').click()
  await visibleText(p, 'White in hand')
  await p.locator('#power').press('Home')
  for (let miss = 1; miss <= 3; miss++) {
    await shoot(p)
    if (miss < 3) {
      await press(p, 'respond-replace')
      await p.locator('#power').press('Home')
    }
    if (miss === 2) await visibleText(p, 'Next miss loses frame')
  }
  await visibleText(p, 'Three consecutive misses')
  await p.locator('#sheet [data-do="retry"]').click()
  await visibleText(p, 'Next miss loses frame')
  await end(p)
  console.log('Practice, spin, recovery, replacement sequence and final-shot retry passed.')
}

async function checkFree(p) {
  await press(p, 'practice')
  await press(p, 'start-free')
  await press(p, 'layouts')
  await press(p, 'layout-straight')
  await press(p, 'ball-7')
  await p.locator('#table').click({ position: { x: 427, y: 298 } })
  assert.ok(await action(p, 'remove').isEnabled())
  await press(p, 'remove')
  await press(p, 'done')
  await shoot(p)
  await press(p, 'retry')
  await press(p, 'edit')
  await press(p, 'layouts')
  await press(p, 'layout-empty')
  await press(p, 'ball-1')
  await p.locator('#table').click({ position: { x: 700, y: 378 } })
  assert.ok(await action(p, 'remove').isEnabled())
  await press(p, 'done')
  await end(p)
  console.log('Custom layouts, adding and removing balls and a free-table retry passed.')
}

async function checkSingle(p) {
  await press(p, 'single')
  await p.locator('#format').selectOption('35')
  await press(p, 'level-matched')
  await visibleText(p, '(35)')
  await p.locator('#power').press('Home')
  await shoot(p)
  await press(p, 'appeal')
  await visibleText(p, 'Foul confirmed')
  await p.locator('#sheet [data-do="accept"]').click()
  await p.locator('#scores .player.active').getByText('Matched').waitFor()
  await end(p)
  await p.evaluate(() => {
    window.Stillroom.registerPlayer(turn => {
      window.received = turn.lastHumanText
      return turn.choices.length
        ? { turnId: turn.turnId, choice: turn.choices[0] }
        : { turnId: turn.turnId, candidate: turn.candidates[0].id, speech: 'Good luck' }
    })
  })
  await press(p, 'single')
  await p.locator('#format').selectOption('1')
  await press(p, 'level-challenge')
  await p.evaluate(() => window.Stillroom.say('Play on'))
  await shoot(p)
  await p.waitForFunction(() => window.received === 'Play on')
  await visibleText(p, 'Good luck')
  await visible(p, 'skip')
  await p.keyboard.press('Space')
  assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem('stillroom.ai.v1')).seen >= 2))
  await p.evaluate(() => window.Stillroom.registerPlayer())
  await end(p)
  console.log('Best-of-35, foul appeal, AI worker, model hook and local profile passed.')
}

async function checkControls(p) {
  await press(p, 'duo')
  await press(p, 'start-duo')
  await p.keyboard.press('t')
  // Grab the ash shaft in the initial 1280x720 overhead layout.
  await p.mouse.move(240, 401)
  await p.mouse.down()
  await p.mouse.move(150, 402, { steps: 6 })
  assert.notEqual(await p.locator('#power').inputValue(), '48')
  await p.keyboard.press('Space')
  await visible(p, 'skip')
  await p.keyboard.press('Space')
  await p.mouse.up()
  assert.equal(await action(p, 'skip').isVisible(), false, 'the old pointer must not fire the next shot')
  await press(p, 'menu')
  await press(p, 'restart')
  await press(p, 'restart-now')
  await p.keyboard.press('t')
  await p.mouse.click(640, 351)
  await p.locator('#power').fill('15')
  await shoot(p)
  await visible(p, 'respond-play-again')
  await press(p, 'strike')
  await visibleText(p, 'Select Play On to choose a free ball')
  await press(p, 'respond-play-on')
  await visible(p, 'nominate-clear')
  await press(p, 'nominate-clear')
  await end(p)
  console.log('Cue capture, cancelled cross-turn release and free-ball takeover passed.')
}

async function checkTouch() {
  const p = await open(url, true)
  try {
    await action(p, 'duo').tap()
    await p.locator('#format').selectOption('3')
    await action(p, 'start-duo').tap()
    await visibleText(p, '(3)')
    await action(p, 'spin').tap()
    await p.locator('#tip').tap({ position: { x: 70, y: 24 } })
    await p.locator('#spin-panel [data-do="spin"]').tap()
    await p.setViewportSize({ width: 844, height: 390 })
    await action(p, 'view').tap()
    await action(p, 'strike').tap()
    await action(p, 'skip').tap()
    await p.locator('#scores .active').getByText('Player 2').waitFor()
  } finally {
    await p.close()
  }
  console.log('Touch-emulated hotseat in portrait and landscape passed.')
}

async function checkRoom(host) {
  await press(host, 'private')
  await visible(host, 'copy')
  const invitation = await host.locator('#invitation').inputValue()
  assert.match(invitation, /#join=/)
  const guest = await open(invitation, true)
  try {
    await visible(host, 'strike')
    await visibleText(guest, 'Host at the table')
    assert.ok(!guest.url().includes('#join='))
    await shoot(host)
    await visible(guest, 'skip')
    await press(guest, 'skip')
    await visible(guest, 'strike')
    await visibleText(host, 'Guest at the table')
    await guest.reload()
    await visible(guest, 'strike')
    await guest.locator('#power').press('Home')
    await shoot(guest)
    await visible(host, 'respond-replace')
    await press(host, 'respond-replace')
    await visible(guest, 'strike')
    assert.equal(await host.locator('.score').first().textContent(), '4')
    assert.deepEqual(await host.locator('.score').allTextContents(), await guest.locator('.score').allTextContents())
    await end(host)
    await visible(guest, 'single')
  } finally {
    await guest.close()
  }
  console.log('Private table, two seats, refresh, foul, replacement, scores and leave passed.')
}

async function checkScorecards(host) {
  await press(host, 'private')
  await visible(host, 'copy')
  const guest = await open(await host.locator('#invitation').inputValue())
  try {
    for (let turn = 0; turn < 3; turn++) {
      await visible(host, 'strike')
      await host.locator('#power').press('Home')
      await shoot(host)
      if (turn < 2) await press(guest, 'respond-replace')
    }
    await visibleText(host, 'Three consecutive misses')
    await press(host, 'home')
    await visibleText(guest, 'Three consecutive misses')
    await guest.reload()
    await visibleText(guest, 'Three consecutive misses')
    await press(guest, 'home')
  } finally {
    await guest.close()
  }
  console.log('Both players can independently read the final scorecard.')
}

try {
  const page = await open()
  await checkFrame(page)
  await checkFree(page)
  await checkControls(page)
  await checkSingle(page)
  await checkTouch()
  await checkRoom(page)
  await checkScorecards(page)
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
