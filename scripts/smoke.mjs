/**
 * Run against a local build served by wrangler dev. Pass the site URL as an
 * argument to test a deployment. Uses isolated profiles and closes its room.
 */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const url = process.argv[2] || 'http://127.0.0.1:8787'
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', args: ['--enable-unsafe-swiftshader'] })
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
    if (m.type() === 'error') errors.push(m.text().slice(0, 150))
  })
  page.setDefaultTimeout(30000)
  // Inspect the actual matrices uploaded by Three, without production test hooks.
  await page.addInitScript(() => {
    window.poses = []
    const gl = WebGL2RenderingContext.prototype
    const update = gl.bufferSubData
    gl.bufferSubData = function (target, offset, data, ...args) {
      if (data instanceof Float32Array && data.length === 22 * 16 && data[15] === 1) {
        window.poses.push([...data.slice(0, 16)])
      }
      return update.call(this, target, offset, data, ...args)
    }
  })
  await page.goto(address, { waitUntil: 'domcontentloaded' })
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 45000 })
  return page
}

async function shoot(p) {
  await p.keyboard.press('Space')
  // A very light miss may finish while the test runner schedules its next input.
  if (await action(p, 'skip').isVisible()) await p.keyboard.press('Space')
}

async function minimum(p) {
  await p.keyboard.press('w')
  await p.locator('#table').evaluate(table => {
    for (let i = 0; i < 50; i++) table.dispatchEvent(new WheelEvent('wheel', { deltaY: 120 }))
  })
  assert.equal(await p.locator('#power').inputValue(), '1')
}
async function settleView(p) {
  await p.evaluate(async () => {
    const next = () => new Promise(resolve => requestAnimationFrame(resolve))
    for (let i = 0; i < 90; i++) {
      const n = window.poses.length
      await next()
      await next()
      if (n > 0 && n === window.poses.length) return
    }
    throw new Error('3D view did not settle')
  })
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
  await p.locator('#game[data-stance="table"] #placement').waitFor()
  assert.equal(await p.locator('#dock').isVisible(), false)
  await settleView(p)
  const idle = await p.evaluate(() => window.poses.length)
  await p.waitForTimeout(200)
  assert.equal(await p.evaluate(() => window.poses.length), idle, 'idle table should not redraw')
  await p.mouse.click(570, 553)
  await p.locator('#placement').waitFor({ state: 'hidden' })
  await p.mouse.move(440, 310)
  await p.mouse.down()
  await p.mouse.move(600, 312)
  await p.mouse.up()
  await p.keyboard.press('r')
  await p.keyboard.press('w')
  await p.locator('#game[data-stance="cue"]').waitFor({ state: 'attached' })
  await p.mouse.move(540, 310)
  await p.mouse.down({ button: 'right' })
  await p.mouse.move(557, 302)
  await p.mouse.up({ button: 'right' })
  await p.keyboard.press('x')
  await p.keyboard.down('Alt')
  await p.mouse.move(587, 272)
  await p.mouse.wheel(0, -100)
  await p.locator('#readout').filter({ hasText: 'Elevation' }).waitFor()
  await p.keyboard.up('Alt')
  assert.ok(await p.locator('#reticle i').evaluate(n => parseFloat(n.style.top) < 45))
  await p.keyboard.press('c')
  assert.equal(await p.locator('#reticle i').evaluate(n => n.style.top), '50%')
  await p.keyboard.press('Shift+ArrowUp')
  assert.equal(await p.locator('#power').inputValue(), '48.1')
  await press(p, 'more')
  await press(p, 'dots')
  await press(p, 'more')
  await settleView(p)
  await p.evaluate(() => { window.poses = [] })
  await p.keyboard.press('Space')
  await visible(p, 'skip')
  await p.waitForFunction(() => window.poses.some(m => Math.abs(m[1]) + Math.abs(m[2]) > .0001))
  if (await action(p, 'skip').isVisible()) await p.keyboard.press('Space')
  await settleView(p)
  const rest = await p.evaluate(() => window.poses.at(-1))
  assert.ok(Math.abs(rest[1]) + Math.abs(rest[2]) > .0001, 'resting white retains its orientation')
  await press(p, 'retry')
  await settleView(p)
  assert.equal(await p.evaluate(() => window.poses.at(-1)[1]), 0)
  await end(p)
  await press(p, 'practice')
  await press(p, 'start-practice')
  for (let miss = 1; miss <= 3; miss++) {
    await minimum(p)
    await shoot(p)
    if (miss < 3) {
      await press(p, 'respond-replace')
    }
    if (miss === 2) await visibleText(p, 'Final warning · Next miss loses frame')
  }
  await visibleText(p, 'Three consecutive misses')
  await p.locator('#sheet [data-do="retry"]').click()
  await visibleText(p, 'Final warning · Next miss loses frame')
  await end(p)
  console.log('Practice, spin, recovery, replacement sequence and final-shot retry passed.')
}

async function checkFree(p) {
  await press(p, 'practice')
  await press(p, 'start-free')
  await press(p, 'layouts')
  await press(p, 'layout-straight')
  await press(p, 'rack')
  assert.equal(await action(p, 'ball-7').isVisible(), false)
  await press(p, 'rack')
  await p.keyboard.press('t')
  await settleView(p)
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
  await settleView(p)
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
  await p.locator('#clock').selectOption('15')
  await press(p, 'level-matched')
  await p.locator('#timer').filter({ hasText: /1[0-5]s/ }).waitFor()
  await visibleText(p, '(35)')
  await minimum(p)
  await shoot(p)
  await press(p, 'appeal')
  await visibleText(p, 'Foul confirmed')
  await p.locator('#sheet [data-do="accept"]').click()
  await p.locator('#scores .player.active').getByText('Matched AI').waitFor()
  await end(p)
  await press(p, 'settings')
  await press(p, 'opponent')
  await p.locator('#driver').selectOption('demo')
  await press(p, 'connect')
  await press(p, 'single')
  await p.locator('#format').selectOption('1')
  await p.locator('#clock').selectOption('0')
  await press(p, 'level-challenge')
  await press(p, 'chat')
  await p.locator('#words').fill('Play on')
  await p.locator('#words').press('Enter')
  await p.locator('#messages p').filter({ hasText: 'Play on' }).waitFor()
  await p.locator('#table').focus()
  await shoot(p)
  await p.locator('#messages').getByText('I’ll take this one.', { exact: false }).waitFor()
  await visible(p, 'skip')
  await p.keyboard.press('Space')
  assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem('stillroom.ai.v1')).seen >= 2))
  await end(p)
  await press(p, 'settings')
  await press(p, 'opponent')
  await press(p, 'disconnect')
  console.log('Best-of-35, shot clock, appeal, AI worker, offline LLM and chat passed.')
}

async function checkEndpoint(p) {
  let request
  const root = new URL('/mock/v1', p.url()).href
  await p.route(root + '/chat/completions', async route => {
    request = route.request()
    const content = JSON.stringify({ candidate: 1, commentary: 'Ready for the next red.' })
    await route.fulfill({ json: { choices: [{ message: { content } }] } })
  })
  await press(p, 'settings')
  await press(p, 'opponent')
  await p.locator('#driver').selectOption('endpoint')
  await p.locator('#base').fill(root)
  await p.locator('#model').fill('mock-snooker')
  await p.locator('#secret').fill('smoke-only-value')
  await p.locator('#prompt').fill('Keep it short.')
  await press(p, 'connect')
  await press(p, 'single')
  await press(p, 'level-easy')
  await press(p, 'chat')
  await p.locator('#words').fill('Which ball?')
  await p.locator('#words').press('Enter')
  await p.locator('#table').focus()
  await shoot(p)
  await p.locator('#messages p').filter({ hasText: 'Ready for the next red.' }).waitFor()
  assert.equal(request.headers().authorization, 'Bearer smoke-only-value')
  const body = request.postDataJSON()
  assert.equal(body.model, 'mock-snooker')
  assert.match(body.messages[0].content, /Keep it short/)
  assert.equal(JSON.parse(body.messages[1].content).lastHumanText, 'Which ball?')
  assert.ok(await p.evaluate(() => !JSON.stringify([localStorage, sessionStorage]).includes('smoke-only-value')))
  await end(p)
  await press(p, 'settings')
  await press(p, 'opponent')
  await press(p, 'disconnect')
  await p.unroute(root + '/chat/completions')
  console.log('OpenAI-compatible adapter with an intercepted local response and memory-only key passed.')
}

async function checkControls(p) {
  await press(p, 'duo')
  await p.locator('#first').fill('Archer')
  await p.locator('#second').fill('Banks')
  await p.locator('#allow-retry').check()
  await press(p, 'start-duo')
  await visibleText(p, 'Archer')
  await visibleText(p, 'Banks')
  await p.evaluate(() => { window.poses = [] })
  await p.keyboard.press('t')
  await p.locator('#game[data-stance="top"]').waitFor({ state: 'attached' })
  await settleView(p)
  // Grab the ash shaft in the initial 1280x720 overhead layout.
  await p.mouse.move(240, 410)
  await p.mouse.down()
  await p.mouse.move(150, 411, { steps: 6 })
  const drawnPower = await p.locator('#power').inputValue()
  assert.notEqual(drawnPower, '48')
  await p.keyboard.press('Space')
  await visible(p, 'skip')
  await p.keyboard.press('Space')
  await p.mouse.up()
  assert.equal(await action(p, 'skip').isVisible(), false, 'the old pointer must not fire the next shot')
  await p.keyboard.press('Shift+r')
  assert.equal(await p.locator('#power').inputValue(), drawnPower)
  await press(p, 'menu')
  await press(p, 'restart')
  await press(p, 'restart-now')
  await p.keyboard.press('t')
  await settleView(p)
  await p.mouse.click(640, 360)
  await p.keyboard.press('w')
  await p.locator('#table').evaluate(table => {
    for (let i = 0; i < 16; i++) table.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }))
  })
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('ArrowDown')
  assert.equal(await p.locator('#power').inputValue(), '15')
  await shoot(p)
  await visible(p, 'respond-play-again')
  await p.locator('#rule-banner').filter({ hasText: 'Free ball' }).waitFor()
  await p.keyboard.press('Space')
  await visibleText(p, 'Select Play On to choose a free ball')
  await press(p, 'respond-play-on')
  await visible(p, 'nominate-clear')
  await press(p, 'nominate-clear')
  await end(p)
  console.log('Cue capture, cancelled cross-turn release and free-ball takeover passed.')
}

async function checkClocks(p) {
  await p.clock.install()
  await press(p, 'duo')
  await p.locator('#clock').selectOption('15')
  await press(p, 'start-duo')
  await press(p, 'menu')
  const paused = await p.locator('#timer').textContent()
  await p.clock.fastForward(17000)
  assert.equal(await p.locator('#timer').textContent(), paused)
  await press(p, 'close')
  await p.clock.fastForward(15001)
  await p.locator('.right.active .score').filter({ hasText: '5' }).waitFor()
  await end(p)
  await press(p, 'duo')
  await p.locator('#clock').selectOption('600')
  await press(p, 'start-duo')
  await p.clock.fastForward(600001)
  await visible(p, 'respond-take')
  await press(p, 'respond-take')
  assert.equal(await p.locator('#timer').count(), 0)
  await end(p)
  console.log('Paused clock, time foul, shoot-out expiry and re-spotted Black passed.')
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
    await action(p, 'cue').tap()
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
  await host.locator('#format').selectOption('3')
  await press(host, 'create')
  await visible(host, 'copy')
  const invitation = await host.locator('#invitation').inputValue()
  assert.match(invitation, /#join=/)
  const guest = await open(invitation, true)
  try {
    await host.locator('#game:not([data-waiting])').waitFor({ state: 'attached' })
    await visibleText(guest, 'Host at the table')
    assert.ok(!guest.url().includes('#join='))
    await visibleText(host, '(3)')
    await visibleText(guest, '(3)')
    await host.keyboard.press('Shift+d')
    await guest.locator('#game[data-preview]').waitFor({ state: 'attached' })
    await shoot(host)
    await visible(guest, 'skip')
    await press(guest, 'skip')
    await visible(guest, 'strike')
    await visibleText(host, 'Guest at the table')
    await guest.reload()
    await visible(guest, 'strike')
    await visibleText(guest, '(3)')
    await guest.locator('#power').press('Home')
    await shoot(guest)
    await visible(host, 'respond-replace')
    await press(host, 'respond-replace')
    await visible(guest, 'strike')
    assert.equal(await host.locator('.score').first().textContent(), '4')
    assert.deepEqual(await host.locator('.score').allTextContents(), await guest.locator('.score').allTextContents())
    for (let i = 0; i < 2; i++) {
      await guest.locator('#power').press('Home')
      await shoot(guest)
      if (i === 0) {
        await press(host, 'respond-replace')
        await visible(guest, 'strike')
      }
    }
    await visibleText(host, 'Three consecutive misses')
    await visibleText(guest, 'Three consecutive misses')
    await press(guest, 'next')
    await visible(guest, 'strike')
    await host.locator('#scores .right.active').waitFor()
    assert.match(await host.locator('.middle').textContent(), /1\s*\(3\)\s*0/)
    await end(host)
    await visible(guest, 'single')
  } finally {
    await guest.close()
  }
  console.log('Private table, two seats, refresh, foul, replacement, scores and leave passed.')
}

async function checkScorecards(host) {
  await press(host, 'private')
  await host.locator('#format').selectOption('1')
  await press(host, 'create')
  await visible(host, 'copy')
  const guest = await open(await host.locator('#invitation').inputValue())
  try {
    for (let turn = 0; turn < 3; turn++) {
      await host.locator('#game:not([data-waiting])').waitFor({ state: 'attached' })
      await minimum(host)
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
  await checkEndpoint(page)
  await checkTouch()
  await checkRoom(page)
  await checkScorecards(page)
  await checkClocks(page)
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
