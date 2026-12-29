/**
 * Run against a local build served by wrangler dev. Pass the site URL as an
 * argument to test a deployment. Uses isolated profiles and closes its room.
 */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const offline = process.argv[2] === '--offline'
const url = offline ? new URL('../output/offline/Stillroom.html', import.meta.url).href : process.argv[2] || 'http://127.0.0.1:8787'
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
const errors = []
// The tap prompt is touch-only. On desktop the cursor itself reports legality.
const placement = page => page.locator('#game:not([hidden]) #placement:not([hidden])')
const placing = async page => await placement(page).count() === 1
const action = (page, name) => page.locator(`button[data-do="${name}"]:visible`).first()
const visible = (page, name) => action(page, name).waitFor({ state: 'visible' })
const press = (page, name) => action(page, name).click()
const visibleText = (page, text) => page.getByText(text, { exact: true }).first().waitFor({ state: 'visible' })

async function open(address = url, mobile = false, plan = false) {
  const page = await browser.newPage(mobile
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 720 } })
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 150))
  })
  page.setDefaultTimeout(30000)
  if (offline) {
    await page.context().setOffline(true)
    page.on('request', request => {
      if (/^https?:/.test(request.url())) errors.push('External request in offline mode')
    })
    await page.goto(address)
    await page.locator('#loading').waitFor({ state: 'hidden', timeout: 45000 })
    return page
  }
  // Wrap the public View boundary in this browser only. The real scene still
  // draws every frame. Project world points through its live camera so these
  // interactions survive changes in FOV, aspect, and cue-ball close-up size.
  await page.route(/\/assets\/scene-[^/?]+\.js$/, route => {
    const original = JSON.stringify(route.request().url() + '?original')
    return route.fulfill({ contentType: 'text/javascript', body: `
      import { createScene as make } from ${original}
      export function createScene(...args) {
        const view = window.view = make(...args)
        const draw = view.draw.bind(view)
        window.history3D = []
        view.draw = (picture, now) => {
          const moving = draw(picture, now)
          window.picture = picture
          window.history3D.push({
            now, mode: picture.pose.mode, cue: !!picture.shot, pull: picture.pullback, carry: picture.carry,
            skip: !document.querySelector('#skip').hidden,
            y: view.project(picture.pose.cue).y, moving
          })
          return moving
        }
        return view
      }` })
  })
  // Inspect the actual matrices uploaded by Three, without production test hooks.
  await page.addInitScript(() => {
    window.poses = []
    window.foley = []
    const audio = AudioBufferSourceNode.prototype
    const start = audio.start
    audio.start = function (...args) {
      window.foley.push({ loop: this.loop, duration: this.buffer.duration })
      return start.apply(this, args)
    }
    const gl = WebGL2RenderingContext.prototype
    const update = gl.bufferSubData
    gl.bufferSubData = function (target, offset, data, ...args) {
      if (data instanceof Float32Array && data.length === 22 * 16 && data[15] === 1) {
        window.poses.push([...data.slice(0, 16)])
      }
      return update.call(this, target, offset, data, ...args)
    }
  })
  if (plan) await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind === 'webgl2' ? null : getContext.call(this, kind, ...args)
    }
  })
  await page.goto(address, { waitUntil: 'domcontentloaded' })
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 45000 })
  return page
}

async function shoot(p) {
  if (await placing(p) || (await p.locator('#game').getAttribute('data-stance')) === 'table')
    await p.keyboard.press('w')
  assert.equal(await placing(p), false, 'confirm the in-hand white before striking')
  await p.keyboard.press('Space')
  // Skip only a rolling shot. A short miss can finish before the button appears.
  await p.waitForFunction(() => !document.querySelector('#skip').hidden || !document.querySelector('#table-tools').hidden)
  // Check and activate within one browser turn. A shot can settle while
  // Playwright waits for a visible Skip button to become stable.
  await p.locator('#skip').evaluate(button => { if (!button.hidden) button.click() })
}

const picture = p => p.evaluate(() => window.picture)
const project = (p, point, height) => p.evaluate(([point, height]) =>
  window.view.project(typeof point === 'number' ? window.picture.balls[point] : point, height), [point, height])

async function drag(p, x, y, dx, dy, button = 'left') {
  await p.mouse.move(x, y)
  await p.mouse.down({ button })
  await p.mouse.move(x + dx, y + dy, { steps: 4 })
  await p.mouse.up({ button })
}

async function pickLine(p, point) {
  await p.keyboard.down('Shift')
  await p.mouse.click(point.x, point.y)
  await p.keyboard.up('Shift')
}

function angle(picture) {
  const { x, z } = picture.pose.direction
  return Math.atan2(z, x)
}

function near(value, expected, tolerance = .00001) {
  assert.ok(Math.abs(value - expected) < tolerance, `${value} should be near ${expected}`)
}

async function minimum(p) {
  await p.keyboard.press('w')
  await p.locator('#table').evaluate(table => {
    for (let i = 0; i < 50; i++) table.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }))
  })
  assert.equal(await p.locator('#power').inputValue(), '0')
}
async function settleView(p) {
  await p.evaluate(async () => {
    const next = () => new Promise(resolve => requestAnimationFrame(resolve))
    for (let i = 0; i < 90; i++) {
      // An already settled table has no new GPU uploads. Check actual
      // draw calls and the camera's return value, even on that first frame.
      const n = window.history3D.length
      await next()
      await next()
      if (n > 0 && n === window.history3D.length && !window.history3D[n - 1].moving) return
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

// Read the rendered frame, including the camera, depth occlusion and tone mapping.
async function checkPlacementView(page, legal) {
  const { mark, light } = await page.evaluate(legal => {
    const { view, picture } = window
    view.draw(picture, window.history3D.at(-1).now)
    const canvas = document.querySelector('#table')
    const gl = canvas.getContext('webgl2')
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight
    const count = (x, y, w, h, match) => {
      const pixels = new Uint8Array(w * h * 4)
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      let n = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (match(pixels[i], pixels[i + 1], pixels[i + 2])) n++
      }
      return n
    }
    const point = view.project(picture.placement.point, .00065)
    const x = Math.round(point.x * width / canvas.clientWidth)
    const y = height - Math.round(point.y * height / canvas.clientHeight)
    const mark = count(x - 16, y - 11, 32, 22, legal
      ? (r, g, b) => g > 148 && g > r + 68 && g > b + 60
      : (r, g, b) => r > 144 && r > g + 62 && r > b + 73)
    // At the baulk end only a narrow strip of glass should catch the eye.
    const light = legal ? count(Math.floor(.4 * width), Math.ceil(.75 * height),
      Math.floor(.2 * width), Math.floor(.25 * height), (r, g, b) => Math.min(r, g, b) > 158) : 0
    return { mark, light: light / (width * height) }
  }, legal)
  assert.ok(mark >= 4, legal ? 'green ring inside the D' : 'red ring outside the D')
  if (legal) assert.ok(light > .00045 && light < .0025, `standing lamp coverage ${light}`)
}

async function checkFrame(p) {
  await press(p, 'practice')
  await press(p, 'start-practice')
  await p.locator('#game[data-stance="table"] #placement:not([hidden])').waitFor({ state: 'attached' })
  assert.equal(await p.locator('#placement').isVisible(), false, 'no desktop placement banner')
  assert.equal(await p.locator('#scores .player').count(), 1, 'practice has a single score')
  assert.equal(await p.locator('#dock').isVisible(), false)
  await settleView(p)
  await p.locator('#first-help').waitFor()
  await press(p, 'dismiss-help')
  assert.equal(await p.locator('#first-help').isVisible(), false)
  await press(p, 'menu')
  await press(p, 'settings')
  const hints = action(p, 'hints')
  await hints.focus()
  await p.keyboard.press('Space')
  assert.equal(await hints.getAttribute('aria-pressed'), 'false')
  assert.ok(await hints.evaluate(b => document.activeElement === b))
  await press(p, 'adaptive')
  await press(p, 'close')
  assert.equal(await p.locator('#shortcuts').isVisible(), false)
  assert.equal(await p.evaluate(() => window.view.adaptive), false)
  await press(p, 'more')
  await press(p, 'settings')
  await press(p, 'hints')
  await press(p, 'adaptive')
  await press(p, 'close')
  assert.equal(await p.locator('#shortcuts').isVisible(), true)
  assert.equal(await p.evaluate(() => window.view.adaptive), true)
  await settleView(p)
  const idle = await p.evaluate(() => window.poses.length)
  await p.waitForTimeout(200)
  assert.equal(await p.evaluate(() => window.poses.length), idle, 'idle table should not redraw')
  const original = await picture(p)
  assert.equal(original.shot, null)
  assert.equal(original.guides, false)
  assert.deepEqual(original.placement, { point: null, legal: false })
  assert.ok(original.balls[0].active)
  assert.ok(await p.evaluate(() => window.poses.at(-1)?.[12] < -1), 'the default white is visible')
  const white = await project(p, 0, 0)
  await p.mouse.click(white.x, white.y)
  await placement(p).waitFor({ state: 'detached' })
  await settleView(p)
  assert.equal((await picture(p)).shot, null)
  near((await picture(p)).balls[0].x, original.balls[0].x, .002)
  const firstSpot = (await picture(p)).balls[0]
  await p.keyboard.press('w')
  await p.keyboard.press('t')
  assert.equal(await p.locator('#game').getAttribute('data-stance'), 'cue')
  assert.equal(await p.locator('[data-do="top"]').count(), 0)
  await p.keyboard.press('p')
  await settleView(p)
  const trial = await project(p, { x: -1.19, z: -.085 }, 0)
  await p.mouse.move(trial.x, trial.y)
  await settleView(p)
  near((await picture(p)).placement.point.x, -1.19, .003)
  await p.keyboard.press('v')
  await settleView(p)
  assert.equal((await picture(p)).pose.mode, 'table')
  assert.equal(await placing(p), true, 'a view toggle cannot place the white')
  await p.keyboard.press('Escape')
  await settleView(p)
  assert.deepEqual((await picture(p)).balls[0], firstSpot)
  await p.keyboard.press('p')
  await settleView(p)
  const inside = await project(p, { x: -1.21, z: -.09 }, 0)
  const brown = await project(p, 18, 0)
  await p.mouse.click(brown.x, brown.y)
  await placement(p).waitFor({ state: 'attached' })
  await settleView(p)
  const blocked = (await picture(p)).balls
  assert.equal((await picture(p)).placement.legal, false)
  assert.equal(await p.locator('#notice').isVisible(), false)
  assert.ok(Math.hypot(blocked[0].x - blocked[18].x, blocked[0].z - blocked[18].z) > blocked[0].r * 2)
  await p.mouse.move(inside.x, inside.y)
  await settleView(p)
  const hover = await picture(p)
  assert.equal(hover.placement.legal, true)
  await checkPlacementView(p, true)
  near(hover.placement.point.x, -1.21, .003)
  near(hover.placement.point.z, -.09, .003)
  assert.deepEqual(hover.balls[0], firstSpot, 'only a ring moves over the cloth')
  assert.equal(hover.shot, null)
  await p.keyboard.press('Space')
  await placement(p).waitFor({ state: 'attached' })
  assert.equal(await p.locator('#table-tools').isVisible(), true, 'a hover cannot start a stroke')
  const offD = await project(p, { x: -.736, z: .09 }, 0)
  await p.mouse.click(offD.x, offD.y)
  await placement(p).waitFor({ state: 'attached' })
  await settleView(p)
  assert.equal((await picture(p)).placement.legal, false)
  assert.ok((await picture(p)).placement.point.x > -1)
  await checkPlacementView(p, false)
  const outside = await project(p, { x: -1.056, z: firstSpot.z }, 0)
  await p.mouse.move(inside.x, inside.y)
  await p.mouse.click(outside.x, outside.y)
  await settleView(p)
  const invalid = await picture(p)
  near(invalid.placement.point.x, -1.056, .0003)
  assert.equal(invalid.placement.legal, false)
  assert.deepEqual(invalid.balls[0], firstSpot)
  await p.mouse.move(inside.x, inside.y)
  await p.keyboard.press('w')
  await settleView(p)
  assert.deepEqual((await picture(p)).balls[0], firstSpot, 'only a legal click can move the white')
  await p.keyboard.press('s')
  await p.keyboard.press('p')
  await settleView(p)
  await p.keyboard.press('Escape')
  await settleView(p)
  near((await picture(p)).balls[0].x, firstSpot.x)
  await p.keyboard.press('p')
  await settleView(p)
  await p.mouse.click(inside.x, inside.y)
  await placement(p).waitFor({ state: 'detached' })
  await settleView(p)
  const confirmed = await picture(p)
  assert.equal(confirmed.placement, undefined)
  near(confirmed.balls[0].x, -1.21, .003)
  near(confirmed.balls[0].z, -.09, .003)
  // Deep in the D the rear cushion forces the tip above centre. Moving
  // the mouse with Alt alone must not move the requested or actual tip.
  await p.keyboard.press('w')
  await settleView(p)
  const obstructed = (await picture(p)).shot
  assert.ok(obstructed.vertical > .15 && obstructed.vertical < .26, JSON.stringify(obstructed))
  await p.keyboard.down('Alt')
  await p.mouse.move(470, 208)
  await settleView(p)
  near((await picture(p)).shot.vertical, obstructed.vertical)
  await p.keyboard.up('Alt')
  await p.keyboard.press('s')
  await p.keyboard.press('p')
  await settleView(p)
  // Use a clear bridge for the centre, spin and reset gestures below.
  const clearBridge = await project(p, { x: -1.075, z: -.09 }, 0)
  await p.mouse.click(clearBridge.x, clearBridge.y)
  await placement(p).waitFor({ state: 'detached' })
  await settleView(p)
  near((await picture(p)).balls[0].x, -1.075, .003)
  const heading = angle(await picture(p))
  const startBlue = await project(p, 19)
  await drag(p, 440, 310, 160, 2)
  await settleView(p)
  near(angle(await picture(p)), heading)
  near((await picture(p)).pose.lookYaw, .196, .001)
  assert.ok((await project(p, 19)).x > startBlue.x + 40, 'look right across the screen without aiming')
  await p.mouse.click(476, 298)
  await p.mouse.wheel(0, 120)
  await p.keyboard.press('Space')
  await settleView(p)
  const looking = await picture(p)
  assert.equal(looking.pose.mode, 'table')
  assert.equal(looking.shot, null)
  near(looking.pose.zoom, 1)
  near(angle(looking), heading)
  await p.keyboard.press('r')
  await settleView(p)
  near((await project(p, 19)).x, startBlue.x, .1)
  await p.keyboard.press('d')
  await settleView(p)
  const nudge = angle(await picture(p))
  assert.ok(nudge < heading, 'step right around the white')
  await p.keyboard.press('Shift+ArrowLeft')
  await settleView(p)
  assert.ok(angle(await picture(p)) > nudge)
  await p.keyboard.down('ArrowRight')
  await p.waitForFunction(base => {
    const { x, z } = window.picture.pose.direction
    return base - Math.atan2(z, x) > .07
  }, heading)
  await p.evaluate(() => window.dispatchEvent(new Event('blur')))
  await settleView(p)
  const stopped = angle(await picture(p))
  await p.waitForTimeout(150)
  near(angle(await picture(p)), stopped)
  await p.keyboard.up('ArrowRight')
  await press(p, 'menu')
  await press(p, 'controls')
  assert.equal(await p.locator('#sheet-title').textContent(), 'Basic Controls')
  await visibleText(p, 'Look around without turning the cue.')
  await press(p, 'close')
  await settleView(p)
  const blue = await project(p, 19)
  await pickLine(p, blue)
  await settleView(p)
  const aligned = await picture(p)
  near(angle(aligned), Math.atan2(-aligned.balls[0].z, -aligned.balls[0].x))
  await p.keyboard.press('Space')
  await visibleText(p, 'Press W to aim')
  await p.keyboard.press('Enter')
  assert.equal(await p.locator('#table-tools').isVisible(), true, 'inspecting the table must not take a shot')
  await p.keyboard.press('ArrowDown')
  await settleView(p)
  await p.keyboard.down('x')
  await settleView(p)
  assert.equal((await picture(p)).pose.crouchInspect, true)
  assert.equal((await picture(p)).shot, null)
  await p.keyboard.up('x')
  await settleView(p)
  assert.equal((await picture(p)).pose.crouchInspect, false)
  await p.keyboard.down('x')
  await p.keyboard.press('ArrowUp')
  await p.keyboard.up('x')
  await settleView(p)
  const crouched = await picture(p)
  assert.equal(crouched.pose.mode, 'cue')
  assert.equal(crouched.pose.crouchInspect, false)
  assert.ok(crouched.shot && crouched.guides && crouched.showPower3D)
  near(angle(crouched), angle(aligned))
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('#shortcuts span')].every(span => {
    const rect = span.getBoundingClientRect()
    return rect.right < innerWidth / 2 - 35 || rect.left > innerWidth / 2 + 90
  })), 'the shaft and the power scale should be clear of keyboard hints')
  const beforeBlue = await project(p, 19)
  await p.keyboard.down('a')
  await p.waitForFunction(x => window.view.project(window.picture.balls[19]).x < x - 10, beforeBlue.x)
  await p.keyboard.up('a')
  await settleView(p)
  const leftBlue = await project(p, 19)
  assert.ok(leftBlue.x < beforeBlue.x - 10, 'A moves the distant balls to screen left')
  await p.keyboard.down('d')
  await p.waitForFunction(x => window.view.project(window.picture.balls[19]).x > x + 10, leftBlue.x)
  await p.keyboard.up('d')
  await settleView(p)
  assert.ok((await project(p, 19)).x > leftBlue.x + 10, 'D moves them right')
  await p.keyboard.press('s')
  await p.keyboard.down('a')
  await p.keyboard.press('w')
  await p.waitForFunction(x => window.view.project(window.picture.balls[19]).x < x - 10,
    (await project(p, 19)).x)
  await p.keyboard.up('a')
  await settleView(p)
  const swept = angle(await picture(p))
  const sightedWhite = await project(p, 0)
  await drag(p, 390, 260, 100, 0)
  await settleView(p)
  near(angle(await picture(p)), swept)
  assert.ok((await project(p, 0)).x > sightedWhite.x + 15)
  await drag(p, 490, 260, -50, -28, 'right')
  await settleView(p)
  const sideView = await picture(p)
  near(angle(sideView), swept)
  near(sideView.pose.lookYaw, .06125)
  near(sideView.pose.lookPitch, -.02016)
  await p.keyboard.press('r')
  await settleView(p)
  const resetAim = await picture(p)
  assert.equal(resetAim.pose.mode, 'cue')
  near(angle(resetAim), swept)
  near(resetAim.pose.lookYaw, 0)
  near(resetAim.pose.lookPitch, 0)
  near((await project(p, 0)).x, sightedWhite.x, .1)
  await p.keyboard.down('Alt')
  await p.mouse.move(470, 208)
  await settleView(p)
  const hovering = (await picture(p)).shot
  near(hovering.side, 0)
  near(hovering.vertical, 0)
  await drag(p, 470, 208, 40, -40)
  await settleView(p)
  const spun = (await picture(p)).shot
  near(spun.side, .203175)
  near(spun.vertical, .203175)
  await drag(p, 640, 400, 60, 20, 'right')
  await settleView(p)
  const adjusted = await picture(p)
  near(adjusted.shot.side, .507937)
  near(adjusted.shot.vertical, .101587)
  near(adjusted.pose.lookYaw, 0)
  near(adjusted.pose.lookPitch, 0)
  near(angle(adjusted), swept)
  assert.equal(await p.locator('#reticle, #spin-panel').filter({ visible: true }).count(), 0)
  const reference = await project(p, {
    x: adjusted.pose.cue.x + adjusted.shot.direction.x * .44, z: adjusted.pose.cue.z + adjusted.shot.direction.z * .44
  })
  const crown = await project(p, 0)
  await p.mouse.wheel(0, -100)
  await p.waitForFunction(before => window.picture.shot.elevation > before, spun.elevation)
  const lifted = await picture(p)
  near(lifted.pose.lift, .02)
  const further = await project(p, {
    x: lifted.pose.cue.x + lifted.shot.direction.x * .44, z: lifted.pose.cue.z + lifted.shot.direction.z * .44
  })
  assert.ok(further.y < reference.y - 4, 'the first lift detent raises the view')
  near((await project(p, 0)).y, crown.y, .05)
  // Catch the common overlap where the next turn starts just before Alt
  // is released. Do not refocus the table between the gesture and A/D.
  await p.keyboard.down('d')
  await p.keyboard.up('Alt')
  await p.keyboard.up('d')
  await settleView(p)
  const afterAlt = angle(await picture(p))
  assert.ok(afterAlt < swept, 'D starts turning before Alt comes up')
  assert.equal(await p.evaluate(() => document.activeElement.id), 'table')
  await p.keyboard.press('a')
  await settleView(p)
  assert.ok(angle(await picture(p)) > afterAlt, 'A reverses the turn without a click')
  for (const [deltaY, limit] of [[-100, '45'], [100, '0']]) {
    await p.locator('#table').evaluate((table, deltaY) => {
      for (let i = 0; i < 50; i++) table.dispatchEvent(new WheelEvent('wheel', { deltaY, altKey: true }))
    }, deltaY)
    assert.equal(await p.locator('#lift').inputValue(), limit)
  }
  await p.keyboard.press('c')
  await settleView(p)
  near((await picture(p)).shot.side, 0)
  near((await picture(p)).shot.vertical, 0)
  await p.mouse.wheel(0, -100)
  await p.waitForFunction(() => window.picture.shot.power === .45)
  await p.keyboard.down('Shift')
  await p.mouse.wheel(0, 100)
  await p.keyboard.up('Shift')
  await p.waitForFunction(() => window.picture.shot.power === .5)
  assert.equal(await p.locator('#readout').textContent(), '50%')
  await p.keyboard.press('ArrowUp')
  assert.equal(await p.locator('#power').inputValue(), '50')
  await p.locator('#table').evaluate(table => {
    for (let i = 0; i < 20; i++) table.dispatchEvent(new WheelEvent('wheel', { deltaY: .5 }))
  })
  await p.waitForFunction(() => window.picture.shot.power === .505)
  await p.keyboard.press('s')
  await settleView(p)
  assert.equal((await picture(p)).shot, null)
  // The preceding A/D holds end on different bearings on slower displays.
  // Choose a long roll so the replay lasts through the menu and skip checks.
  await pickLine(p, await project(p, { x: 0, z: .075 }))
  await settleView(p)
  await p.keyboard.press('p')
  await p.keyboard.press('w')
  await placement(p).waitFor({ state: 'detached' })
  await press(p, 'more')
  await press(p, 'dots')
  await press(p, 'more')
  await settleView(p)
  await p.evaluate(() => { window.poses = []; window.history3D = [] })
  const delivery = await picture(p)
  await p.keyboard.press('Space')
  await p.keyboard.down('d')
  await p.waitForFunction(() => window.picture.rolling && window.picture.pose.azimuth < -.03)
  await p.keyboard.up('d')
  const watching = await picture(p)
  assert.ok(watching.pose.station, 'walking during delivery anchors the view independently of the next shot')
  near(angle(watching), angle(delivery))
  await visible(p, 'skip')
  const continued = await picture(p)
  assert.ok(continued.pose.azimuth < -.03, 'standing up preserves an early turn')
  assert.notDeepEqual(continued.balls[0], watching.balls[0], 'the white keeps rolling during the turn')
  const frames = await p.evaluate(() => window.history3D)
  const raised = frames.find(f => f.mode === 'table')
  assert.ok(raised && raised.moving, 'camera glides to standing after delivery')
  assert.ok(frames.some(f => f.mode === 'table' && f.cue && f.carry > 0 && f.carry < 1), 'shaft moves off the line')
  assert.ok(frames.some(f => f.mode === 'table' && !f.cue && f.skip))
  assert.ok(frames.some(f => f.cue && f.pull > .03), 'backswing')
  assert.ok(frames.find(f => f.skip).now - frames[0].now > 720, 'delayed skip')
  const sources = await p.evaluate(() => window.foley)
  assert.ok(sources.some(s => !s.loop && s.duration > .12), 'audible strike source')
  assert.ok(sources.some(s => s.loop), 'rolling baize source')
  assert.equal(await action(p, 'replay').isVisible(), false)
  await p.waitForFunction(() => window.poses.some(m => Math.abs(m[1]) + Math.abs(m[2]) > .0001))
  if (await action(p, 'skip').isVisible()) await p.keyboard.press('Space')
  await settleView(p)
  const rest = await p.evaluate(() => window.poses.at(-1))
  const nextAim = angle(await picture(p))
  assert.ok(Math.abs(rest[1]) + Math.abs(rest[2]) > .0001, 'resting white retains its orientation')
  await p.locator('#instant-replay').click()
  await p.waitForFunction(() => window.picture.rolling)
  await drag(p, 640, 400, 90, 22)
  await p.waitForFunction(() => window.picture.rolling && window.picture.pose.lookYaw > .08)
  const startOrbit = (await picture(p)).pose.azimuth
  await drag(p, 640, 400, -102, 0, 'right')
  await p.waitForFunction(a => window.picture.rolling && window.picture.pose.azimuth > a + .45, startOrbit)
  await p.mouse.wheel(0, -120)
  await p.waitForFunction(() => window.picture.rolling && window.picture.pose.zoom > 1.1)
  await p.keyboard.press('w')
  await p.waitForFunction(() => window.picture.rolling && window.picture.pose.crouchInspect)
  await p.keyboard.press('s')
  await p.waitForFunction(() => window.picture.rolling && !window.picture.pose.crouchInspect)
  await visible(p, 'skip')
  await press(p, 'menu')
  assert.equal(await p.locator('#instant-replay').isVisible(), false)
  assert.equal(await action(p, 'skip').isVisible(), false)
  await press(p, 'close')
  const beforeSkip = await picture(p)
  await p.keyboard.down('d')
  await p.waitForFunction(a => window.picture.pose.azimuth < a - .01, beforeSkip.pose.azimuth)
  await press(p, 'skip')
  await p.waitForFunction(() => !document.querySelector('#table-tools').hidden)
  const onReturn = (await picture(p)).pose.azimuth
  await p.waitForFunction(a => window.picture.pose.azimuth < a - .025, onReturn)
  await p.keyboard.up('d')
  await settleView(p)
  near(angle(await picture(p)), nextAim)
  assert.equal(await action(p, 'skip').isVisible(), false)
  assert.deepEqual(await p.evaluate(() => window.poses.at(-1)), rest)
  const walked = (await picture(p)).pose
  const line = walked.station.direction
  const bearing = Math.atan2(line.z, line.x) + walked.azimuth
  await p.keyboard.down('x')
  await p.keyboard.up('x')
  await settleView(p)
  near((await picture(p)).pose.azimuth, walked.azimuth, 1e-7)
  await p.keyboard.press('w')
  await settleView(p)
  const entered = (await picture(p)).shot.direction
  near(entered.x, Math.cos(bearing), 1e-7)
  near(entered.z, Math.sin(bearing), 1e-7)
  await p.keyboard.press('s')
  await p.keyboard.press('r')
  await settleView(p)
  assert.deepEqual(await p.evaluate(() => window.poses.at(-1)), rest)
  await p.keyboard.press('Backspace')
  await settleView(p)
  assert.equal(await p.evaluate(() => window.poses.at(-1)[1]), 0)
  assert.equal(await placing(p), false, 'retry keeps an accepted in-hand position')
  await p.mouse.move(inside.x, inside.y)
  await settleView(p)
  near((await picture(p)).balls[0].x, delivery.balls[0].x)
  near((await picture(p)).balls[0].z, delivery.balls[0].z)
  await p.keyboard.press('p')
  await placement(p).waitFor({ state: 'attached' })
  await settleView(p)
  const cursor = await project(p, { x: -1.18, z: -.095 }, 0)
  await p.mouse.move(cursor.x, cursor.y)
  await settleView(p)
  assert.ok((await picture(p)).placement.legal)
  await p.keyboard.press('a', { delay: 315 })
  await settleView(p)
  const projectedRing = await project(p, (await picture(p)).placement.point, 0)
  near(projectedRing.x, cursor.x, .01)
  near(projectedRing.y, cursor.y, .01)
  await p.keyboard.press('Escape')
  assert.ok(await action(p, 'retry').isDisabled(), 'a retry consumes the last shot')
  assert.equal(await p.locator('#instant-replay').isVisible(), false)
  await minimum(p)
  await shoot(p)
  await settleView(p)
  assert.equal(await p.locator('#scores .player').count(), 1)
  assert.equal(await p.locator('#scores .score').textContent(), '0')
  assert.equal(await p.locator('#desk').isVisible(), false, 'no foul decision for a solo player')
  await press(p, 'more')
  assert.equal(await action(p, 'concede').isVisible(), false)
  await press(p, 'more')
  await press(p, 'retry')
  await settleView(p)
  assert.equal(await p.evaluate(() => window.poses.at(-1)[1]), 0)
  await end(p)
  await press(p, 'duo')
  await p.locator('#allow-retry').check()
  await press(p, 'start-duo')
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

// Use a real break that pots just one red. Locate the blue again after
// the pack separates, since it need not come to rest on its spot.
async function openWithRed(p) {
  // From the D, split the outside of the pack without first aiming at
  // a particular red. Three wheel notches leave a cut on the blue.
  await placement(p).waitFor({ state: 'attached' })
  await settleView(p)
  const spot = await project(p, { x: -1.084, z: .128 }, 0)
  await p.mouse.click(spot.x, spot.y)
  await placement(p).waitFor({ state: 'detached' })
  await p.keyboard.press('w')
  await p.locator('#table').evaluate(table => {
    for (let i = 0; i < 3; i++) table.dispatchEvent(new WheelEvent('wheel', { deltaY: 120 }))
  })
  await settleView(p)
  const opening = (await picture(p)).shot
  assert.equal(opening.power, .68)
  assert.deepEqual(opening.direction, { x: 1, z: 0 })
  await shoot(p)
  await visible(p, 'nominate')
  await settleView(p)
  return opening
}

async function checkNomination(p) {
  await press(p, 'practice')
  await press(p, 'start-practice')
  const opening = await openWithRed(p)
  const target = () => p.locator('#ball-on > span').getAttribute('aria-label')
  assert.equal(await p.locator('#scores .score').textContent(), '1')
  assert.equal(await target(), 'Colour')
  assert.deepEqual((await picture(p)).pose.direction, opening.direction)
  await p.keyboard.press('w')
  await settleView(p)
  const ambiguous = (await picture(p)).shot
  assert.equal(ambiguous.power, .5)
  assert.deepEqual(ambiguous.direction, opening.direction)
  await p.keyboard.press('Space')
  await visible(p, 'nominate-19')
  await press(p, 'nominate-clear')
  assert.ok(!(await picture(p)).rolling)
  await p.keyboard.press('s')
  await settleView(p)
  const layout = (await picture(p)).balls
  const dx = layout[19].x - layout[0].x, dz = layout[19].z - layout[0].z
  const scale = .04 / Math.hypot(dx, dz)
  const thin = await project(p, { x: layout[19].x - dz * scale, z: layout[19].z + dx * scale })
  await pickLine(p, thin)
  await settleView(p)
  const aim = (await picture(p)).pose.direction
  assert.equal(await target(), 'Colour', 'standing over an intended ball does not yet declare it')
  await p.keyboard.press('w')
  await settleView(p)
  const aimed = await picture(p)
  assert.equal(await target(), 'Blue')
  assert.deepEqual(aimed.shot.direction, aim)
  const [white, blue] = [aimed.balls[0], aimed.balls[19]]
  const miss = Math.abs((blue.x - white.x) * aim.z - (blue.z - white.z) * aim.x)
  assert.ok(miss > blue.r && miss < 2 * blue.r, 'a thin cut must stay thin')
  near(miss, .04 / Math.hypot(1, scale), .0001)
  for (const skip of [true, false]) {
    await p.locator('#instant-replay').click()
    await p.waitForFunction(() => window.picture.rolling)
    await p.keyboard.press('w')
    await p.waitForFunction(() => window.picture.rolling && window.picture.pose.crouchInspect)
    await p.keyboard.press('s')
    await p.waitForFunction(() => window.picture.rolling && !window.picture.pose.crouchInspect)
    if (skip) {
      await visible(p, 'skip')
      await p.keyboard.press('Space')
    }
    await p.waitForFunction(() => !window.picture.rolling)
    await p.keyboard.press('w')
    await settleView(p)
    assert.equal(await target(), 'Blue', 'watching the break should not cancel the next colour')
    assert.deepEqual((await picture(p)).shot, aimed.shot, 'the prepared cut survives a replay')
  }
  await p.keyboard.press('s')
  assert.equal(await target(), 'Colour')
  await p.keyboard.press('w')
  assert.equal(await target(), 'Blue')
  await press(p, 'nominate')
  assert.equal(await action(p, 'nominate-19').getAttribute('aria-pressed'), 'true')
  await press(p, 'nominate-21')
  await settleView(p)
  assert.equal(await target(), 'Black')
  assert.deepEqual((await picture(p)).shot, aimed.shot, 'manual nomination must not turn the cue')
  await p.keyboard.press('Shift+d')
  await settleView(p)
  assert.equal(await target(), 'Black', 'the manually declared colour stays fixed')
  const manual = (await picture(p)).shot
  assert.notDeepEqual(manual.direction, aim)
  await shoot(p)
  await visible(p, 'retry')
  await p.keyboard.press('Backspace')
  await p.keyboard.press('w')
  await settleView(p)
  assert.equal(await target(), 'Black')
  assert.deepEqual((await picture(p)).shot, manual)
  await press(p, 'nominate')
  await press(p, 'nominate-clear')
  assert.equal(await target(), 'Blue')
  assert.deepEqual((await picture(p)).shot, manual)
  await end(p)
  console.log('Real break, thin cut, auto colour, manual declaration and retry passed.')
}

async function checkPaceLink() {
  const link = new URL(url)
  link.hash = 'practice/pace'
  const p = await open(link.href)
  try {
    await p.locator('#game[data-stance="cue"]').waitFor({ state: 'attached' })
    assert.equal(await p.locator('#drill-power').innerText(), '50%')
    if (!offline) {
      await settleView(p)
      const initial = await picture(p)
      near(initial.balls[0].x, -1.04)
      near(initial.balls[0].z, .145)
      near(angle(initial), .067732486)
      near(initial.shot.elevation, .03502355, 1e-7)
      // Input is a lift above the bridge. The natural angle survives a
      // detent in either direction, even when the player also holds Shift.
      for (const [deltaY, extra] of [[-120, .024], [-120, .048], [120, .024], [120, 0]]) {
        await p.locator('#table').evaluate((table, deltaY) => {
          table.dispatchEvent(new WheelEvent('wheel', { deltaY, shiftKey: true, altKey: true }))
        }, deltaY)
        await settleView(p)
        const shot = (await picture(p)).shot
        near(shot.elevation, initial.shot.elevation + extra, 1e-7)
        assert.equal(shot.power, .5)
      }
    }
    await p.mouse.move(590, 340)
    await p.mouse.wheel(0, 120)
    await p.waitForFunction(() => document.querySelector('#power').value === '56')
    await shoot(p)
    if (!offline) {
      await settleView(p)
      const white = (await picture(p)).balls[0]
      // Measured stop after the second rail, including the return leg.
      near(white.x, -1.416, .015)
      near(white.z, .71494, .015)
    }
    await p.keyboard.press('Backspace')
    await p.keyboard.press('w')
    assert.equal(await p.locator('#drill-power').innerText(), '56%')
    await p.mouse.wheel(0, -120)
    await p.waitForFunction(() => document.querySelector('#power').value === '50')
    if (!offline) {
      await settleView(p)
      near(angle(await picture(p)), .067732486)
    }
    // Follow a power-specific link from a fresh document, as in the
    // standalone comparison page. A zero setting must survive boot.
    await p.goto('about:blank')
    link.hash = 'practice/pace/0'
    await p.goto(link.href)
    await p.locator('#game[data-stance="cue"]').waitFor({ state: 'attached' })
    assert.equal(await p.locator('#drill-power').innerText(), '0%')
    assert.equal(await p.locator('#power').inputValue(), '0')
    if (!offline) {
      await settleView(p)
      near(angle(await picture(p)), .067732486)
      assert.equal((await picture(p)).shot.power, 0)
    }
  } finally {
    await p.close()
  }
  console.log('Pace control link, one wheel detent, two cushions and retry passed.')
}

async function checkBridge(p) {
  await press(p, 'practice')
  await press(p, 'start-free')
  await press(p, 'layouts')
  await press(p, 'layout-empty')
  await settleView(p)
  const { balls: [white], pose: { direction } } = await picture(p)
  const point = await project(p, { x: white.x - direction.x * .64, z: white.z - direction.z * .64 })
  await press(p, 'ball-7')
  await p.mouse.click(point.x, point.y)
  await settleView(p)
  await p.keyboard.press('w')
  await settleView(p)
  // The black, behind the white, prevents a centre-ball strike.
  const saved = (await picture(p)).shot
  assert.ok(saved.vertical > .80 && saved.vertical < .95, JSON.stringify(saved))
  assert.equal(await p.locator('#requested-tip').evaluate(el => el.hidden), false)
  const spin = () => p.locator('#tip span').evaluate(el => parseFloat(el.style.top))
  near(await spin(), 50 - saved.vertical * 43, .001)
  const lift = async deltaY => {
    await p.locator('#table').evaluate((canvas, deltaY) => {
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, altKey: true }))
    }, deltaY)
    await settleView(p)
    return (await picture(p)).shot
  }
  const raised = await lift(-120)
  assert.equal(raised.vertical, 0)
  assert.deepEqual(raised.direction, saved.direction)
  near(await spin(), 50)
  assert.deepEqual(await lift(120), saved)
  await shoot(p)
  await visible(p, 'retry')
  await p.keyboard.press('Backspace')
  await p.keyboard.press('w')
  await settleView(p)
  assert.deepEqual((await picture(p)).shot, saved)
  // A retry must remember the chosen centre, not the automatic follow.
  await p.keyboard.press('s')
  await settleView(p)
  const free = await project(p, { x: .6, z: .78 })
  await pickLine(p, free)
  await settleView(p)
  await p.keyboard.press('w')
  await settleView(p)
  assert.equal((await picture(p)).shot.vertical, 0)
  assert.equal(await p.locator('#requested-tip').evaluate(el => el.hidden), true)
  near(await spin(), 50)
  await end(p)
  console.log('Bridge clearance, reversal, retry and turning back into free space passed.')
}

async function checkDrills(p) {
  await press(p, 'practice')
  await press(p, 'start-free')
  for (const name of ['weight', 'half-ball', 'double']) {
    if (name !== 'weight') await press(p, 'edit')
    await press(p, 'layouts')
    await press(p, 'layout-' + name)
    await p.keyboard.press('w')
    await p.locator('#game[data-stance="cue"]').waitFor({ state: 'attached' })
    const power = name === 'weight' ? '32' : '50'
    assert.equal(await p.locator('#power').inputValue(), power)
    assert.equal(await p.locator('#drill-power').innerText(), power + '%')
    assert.ok(await p.locator('#drill-power').isVisible())
    if (!offline) {
      await settleView(p)
      await p.evaluate(() => { window.foley.length = 0 })
    }
    // Let the complete stroke play. A skip would not exercise the sounds.
    await p.keyboard.press('Space')
    await p.waitForFunction(() => !document.querySelector('[data-do="retry"]').disabled &&
      !document.querySelector('#table-tools').hidden)
    if (!offline) {
      await settleView(p)
      assert.equal((await picture(p)).balls[1].active, false)
      const sounds = await p.evaluate(() => window.foley.filter(f => !f.loop).map(f => Math.round(f.duration * 1000)))
      assert.ok(sounds.includes(440), 'the red reached the net')
      if (name === 'weight') assert.ok(sounds.includes(90), 'a rubber facing rang')
      if (name === 'half-ball') assert.ok(sounds.includes(85), 'the back leather caught a fast ball')
    }
    await p.keyboard.press('Backspace')
    await p.keyboard.press('w')
    if (!offline) {
      await settleView(p)
      assert.equal((await picture(p)).balls[1].active, true)
    }
    assert.equal(await p.locator('#power').inputValue(), power)
    if (name === 'half-ball') {
      const before = angle(await picture(p))
      await p.keyboard.press('Shift+ArrowRight')
      await settleView(p)
      assert.notEqual(angle(await picture(p)), before)
    } else {
      await p.mouse.move(600, 320)
      await p.mouse.wheel(0, 120)
      await p.waitForFunction(percentage => document.querySelector('#power').value === percentage, String(Number(power) + 6))
      assert.equal(await p.locator('#drill-power').innerText(), (Number(power) + 6) + '%')
      await shoot(p)
      if (offline) break
      await settleView(p)
      assert.equal((await picture(p)).balls[1].active, true, 'the firmer shot stays up')
    }
  }
  await end(p)
  console.log('Preset stroke, pocket contact, retry and change of pace passed.')
}

async function checkFree(p) {
  await press(p, 'practice')
  await press(p, 'start-free')
  await settleView(p)
  const initialLine = (await picture(p)).pose.direction
  await press(p, 'layouts')
  await press(p, 'layout-straight')
  await press(p, 'rack')
  assert.equal(await action(p, 'ball-7').isVisible(), false)
  await press(p, 'rack')
  await settleView(p)
  await press(p, 'ball-7')
  await p.locator('#table').click({ position: { x: 427, y: 298 } })
  assert.ok(await action(p, 'remove').isEnabled())
  await settleView(p)
  const black = await project(p, 21)
  await drag(p, black.x, black.y, 51, 22)
  await settleView(p)
  near((await project(p, 21)).x, black.x + 51, 2)
  const beforeStep = (await picture(p)).balls[21]
  const pixel = await project(p, 21)
  const shiftBall = async (key, from, mm) => {
    await p.keyboard.press(key)
    await settleView(p)
    const b = (await picture(p)).balls[21]
    near(Math.hypot(b.x - from.x, b.z - from.z) * 1000, mm, .0001)
    return b
  }
  const step = await shiftBall('ArrowRight', beforeStep, 1)
  assert.ok((await project(p, 21)).x > pixel.x)
  await shiftBall('Shift+ArrowUp', step, .25)
  assert.ok((await project(p, 21)).y < pixel.y)
  await press(p, 'remove')
  await settleView(p)
  assert.equal((await picture(p)).balls[21].active, false)
  await press(p, 'done')
  await settleView(p)
  assert.deepEqual((await picture(p)).pose.direction, initialLine)
  await shoot(p)
  await settleView(p)
  const cleared = await picture(p)
  assert.equal(cleared.balls.filter(b => b.active).length, 1)
  near(angle(cleared), -Math.PI / 2)
  await press(p, 'retry')
  await press(p, 'edit')
  await press(p, 'layouts')
  await press(p, 'layout-empty')
  await settleView(p)
  await press(p, 'ball-1')
  await p.locator('#table').click({ position: { x: 700, y: 378 } })
  assert.ok(await action(p, 'remove').isEnabled())
  await settleView(p)
  const second = await project(p, { x: -.21, z: .09 })
  await p.mouse.click(second.x, second.y)
  await settleView(p)
  const custom = (await picture(p)).balls
  assert.equal(custom.filter(b => b.active && b.n === 1).length, 2)
  await p.keyboard.press('w')
  await settleView(p)
  assert.equal((await picture(p)).pose.mode, 'cue')
  await press(p, 'edit')
  await press(p, 'layouts')
  await press(p, 'layout-rack')
  await p.keyboard.press('Escape')
  await settleView(p)
  assert.deepEqual((await picture(p)).balls, custom, 'cancel restores the last committed layout')
  await press(p, 'menu')
  await press(p, 'restart')
  await press(p, 'restart-now')
  await settleView(p)
  assert.deepEqual((await picture(p)).balls, custom, 'restart restores the saved layout')
  await shoot(p)
  await p.keyboard.press('w')
  await press(p, 'edit')
  await press(p, 'layouts')
  await press(p, 'layout-empty')
  await p.keyboard.press('v')
  assert.equal(await action(p, 'cancel-edit').isVisible(), true, 'a view toggle leaves the editor open')
  await press(p, 'cancel-edit')
  await press(p, 'retry')
  await settleView(p)
  assert.deepEqual((await picture(p)).balls, custom, 'cancel also preserves one-shot retry')
  await end(p)
  console.log('Custom layouts, adding and removing balls and a free-table retry passed.')
}

async function checkSingle(p) {
  for (const level of ['easy', 'challenge']) {
    await press(p, 'single')
    await press(p, 'level-' + level)
    await p.keyboard.press('w')
    await shoot(p)
    await p.locator('#scores .right.active').waitFor()
    await visible(p, 'skip')
    await press(p, 'skip')
    await end(p)
  }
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
  await p.locator('#words').fill('bad <input>')
  await p.locator('#words').press('Enter')
  assert.equal(await p.evaluate(() => document.activeElement.id), 'words')
  await p.locator('#words').fill('Play on')
  await p.locator('#words').press('Enter')
  await p.locator('#messages p').filter({ hasText: 'Play on' }).waitFor()
  assert.equal(await p.evaluate(() => document.activeElement.id), 'table')
  await p.keyboard.press('a')
  await p.keyboard.press('d')
  assert.equal(await p.locator('#words').inputValue(), '')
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
  assert.equal(await p.evaluate(() => document.activeElement.id), 'table')
  await p.keyboard.press('d')
  const direction = await p.evaluate(() => window.picture.pose.direction.z)
  await p.waitForFunction(() => window.picture.pose.direction.z < 0)
  assert.ok(direction <= 0)
  assert.equal(await p.locator('#words').inputValue(), '')
  await p.keyboard.press('a')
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
  await p.locator('#format').selectOption('35')
  await p.locator('#allow-retry').check()
  await press(p, 'start-duo')
  await visibleText(p, 'Archer')
  await visibleText(p, 'Banks')
  await visibleText(p, '(35)')
  await p.keyboard.press('w')
  await p.keyboard.press('v')
  await p.locator('#game[data-stance="table"]').waitFor({ state: 'attached' })
  await p.keyboard.press('v')
  await p.locator('#game[data-stance="cue"]').waitFor({ state: 'attached' })
  await settleView(p)
  assert.equal((await picture(p)).pose.mode, 'cue')
  const shaft = await p.evaluate(() => {
    const { shot: { direction: d, elevation }, pose: { cue } } = window.picture
    const centre = window.view.project(cue)
    const edge = window.view.project({ x: cue.x - d.z * cue.r, z: cue.z + d.x * cue.r })
    const radius = Math.hypot(edge.x - centre.x, edge.y - centre.y)
    for (let t = .06; t < .4; t += .01) {
      const point = window.view.project({ x: cue.x - t * d.x, z: cue.z - t * d.z }, cue.y + t * Math.tan(elevation))
      if (point.y > centre.y + radius + 12) return point
    }
    throw new Error('Cue shaft is not accessible')
  })
  await p.mouse.move(shaft.x, shaft.y)
  await p.mouse.down()
  await p.mouse.move(shaft.x, shaft.y + 90, { steps: 6 })
  const drawnPower = await p.locator('#power').inputValue()
  assert.equal(drawnPower, '50', 'passing over the cue should only change the view')
  await p.keyboard.press('Space')
  await visible(p, 'skip')
  await p.keyboard.press('Space')
  await p.mouse.up()
  assert.equal(await action(p, 'skip').isVisible(), false, 'the old pointer must not fire the next shot')
  await p.keyboard.press('Shift+r')
  assert.equal(await p.locator('#power').inputValue(), drawnPower)
  await p.keyboard.press('w')
  await settleView(p)
  await drag(p, shaft.x, shaft.y, 0, 83)
  await settleView(p)
  assert.ok((await picture(p)).pose.lookPitch > .05)
  assert.equal(await p.locator('#power').inputValue(), '50')
  assert.equal(await action(p, 'skip').isVisible(), false)
  assert.ok((await picture(p)).shot, 'releasing the look gesture must not deliver a shot')
  await press(p, 'menu')
  await press(p, 'restart')
  await press(p, 'restart-now')
  await p.keyboard.press('Escape')
  await settleView(p)
  await pickLine(p, await project(p, 19))
  await p.keyboard.press('w')
  await p.locator('#table').evaluate(table => {
    for (let i = 0; i < 7; i++) table.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
  })
  assert.equal(await p.locator('#power').inputValue(), '15')
  await shoot(p)
  await visible(p, 'respond-play-again')
  await p.locator('#rule-banner').filter({ hasText: 'Free ball' }).waitFor()
  await p.keyboard.press('w')
  await p.keyboard.press('Space')
  await visibleText(p, 'Select Play On to choose a free ball')
  await press(p, 'respond-play-on')
  await visible(p, 'nominate-clear')
  await settleView(p)
  const line = angle(await picture(p))
  await p.locator('#desk button[data-do^="nominate-"]:not([data-do="nominate-clear"])').first().click()
  await settleView(p)
  near(angle(await picture(p)), line, 1e-9)
  await press(p, 'nominate')
  await press(p, 'nominate-clear')
  await settleView(p)
  near(angle(await picture(p)), line, 1e-9)
  await end(p)
  console.log('Mouse look, cancelled cross-turn release and free-ball takeover passed.')
}

async function checkClocks(p) {
  await p.clock.install()
  await press(p, 'duo')
  await p.locator('#clock').selectOption('15')
  await press(p, 'start-duo')
  assert.equal(await action(p, 'retry').isVisible(), false)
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

// Test the actual occupied rectangles, including text after web fonts load.
async function clearHUD(p, label) {
  const collisions = await p.evaluate(async () => {
    await document.fonts.ready
    const names = ['.left.player', '.right.player', '.middle', '#pause', '#instant-replay', '#stances',
      '#dock', '#desk', '.actions', '#placement', '#shortcuts']
    const rects = [], issues = []
    for (const name of names) {
      const elem = document.querySelector(name)
      if (!elem?.getClientRects().length || getComputedStyle(elem).visibility === 'hidden') continue
      const r = elem.getBoundingClientRect()
      if (r.left < 0 || r.top < 0 || r.right > innerWidth + .5 || r.bottom > innerHeight + .5) issues.push(name + ' clipped')
      for (const b of elem.matches('button') ? [elem] : elem.querySelectorAll('button:enabled')) {
        if (!b.getClientRects().length || getComputedStyle(b).visibility === 'hidden') continue
        const box = b.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        if (!b.contains(hit)) issues.push(b.dataset.do + ' blocked by ' + (hit?.id || hit?.tagName))
      }
      for (const [other, q] of rects) {
        if (Math.min(r.right, q.right) > Math.max(r.left, q.left) + .5 &&
          Math.min(r.bottom, q.bottom) > Math.max(r.top, q.top) + .5) issues.push(name + ' overlaps ' + other)
      }
      rects.push([name, r])
    }
    return issues
  })
  assert.deepEqual(collisions, [], label + ' ' + JSON.stringify(p.viewportSize()) + ' ' + collisions.join(', '))
}

async function checkSmallDisplays(p) {
  await end(p)
  await action(p, 'duo').tap()
  await p.locator('#format').selectOption('35')
  await p.locator('#clock').selectOption('60')
  await p.locator('#first').fill('Alexandra Lawrence')
  await p.locator('#second').fill('Kenneth Montgomery')
  await p.locator('#allow-retry').check()
  await action(p, 'start-duo').tap()
  await visibleText(p, '(35)')
  const sizes = [[320, 568], [390, 844], [768, 1024], [568, 320], [734, 390], [844, 390]]
  for (const [width, height] of sizes) {
    await p.setViewportSize({ width, height })
    await clearHUD(p, 'cue ball in hand')
  }
  await action(p, 'cue').tap()
  await minimum(p)
  await action(p, 'strike').tap()
  await visible(p, 'respond-replace')
  await p.locator('#desk .cause').waitFor()
  for (const [width, height] of sizes) {
    await p.setViewportSize({ width, height })
    await clearHUD(p, 'after a miss')
  }
  await action(p, 'respond-replace').tap()
  await visible(p, 'strike')
  await clearHUD(p, 'after replacement')
  assert.equal(await p.locator('#turn').isVisible(), false, 'avoid two stacked notices')
  await end(p)
  await action(p, 'practice').tap()
  await action(p, 'start-free').tap()
  await action(p, 'done').tap()
  await p.setViewportSize({ width: 320, height: 568 })
  await clearHUD(p, 'free table')
  await action(p, 'edit').tap()
  await visible(p, 'done')
  console.log('Small screens, long names, series clock, foul choices and cue controls passed.')
}

async function checkPlan() {
  const p = await open(url, false, true)
  try {
    await press(p, 'practice')
    await press(p, 'start-practice')
    await p.keyboard.press('Escape')
    await p.locator('#game[data-stance="table"] #scores .player').waitFor()
    assert.ok(await p.locator('#table').evaluate(c => !!c.getContext('2d')))
    await minimum(p)
    await shoot(p)
    await visible(p, 'replay')
    await press(p, 'retry')
    assert.equal(await p.locator('#power').inputValue(), '0')
    console.log('Canvas fallback without WebGL, shot and retry passed.')
  } finally {
    await p.close()
  }
}

async function checkTouch() {
  const p = await open(url, true)
  try {
    await action(p, 'duo').tap()
    await p.locator('#format').selectOption('3')
    await action(p, 'start-duo').tap()
    await visibleText(p, '(3)')
    await settleView(p)
    assert.equal(await p.locator('#placement').isVisible(), true, 'touch-only placement hint')
    const white = await project(p, 0, 0)
    await p.touchscreen.tap(white.x, white.y)
    await placement(p).waitFor({ state: 'detached' })
    assert.equal((await picture(p)).shot, null)
    await action(p, 'spin').tap()
    await p.locator('#tip').tap({ position: { x: 70, y: 24 } })
    assert.ok(await p.locator('#tip span').evaluate(s => parseFloat(s.style.top) < 30))
    assert.equal(await p.evaluate(() => document.activeElement.id), 'table')
    const slider = p.locator('#lift')
    await slider.tap()
    assert.equal(await p.evaluate(() => document.activeElement.id), 'table')
    await p.keyboard.press('a')
    await p.waitForFunction(() => window.picture.pose.direction.z > 0)
    await p.keyboard.press('d')
    await action(p, 'reset-spin').tap()
    await p.locator('#spin-panel [data-do="spin"]').tap()
    await p.setViewportSize({ width: 844, height: 390 })
    await action(p, 'cue').tap()
    await settleView(p)
    assert.ok((await picture(p)).showPower3D)
    await action(p, 'strike').tap()
    await action(p, 'skip').tap()
    await p.locator('#scores .active').getByText('Player 2').waitFor()
    await checkSmallDisplays(p)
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
    await settleView(host)
    const accepted = (await picture(host)).balls[0]
    const point = await project(host, { x: -1.16, z: .146 }, 0)
    await host.mouse.move(point.x, point.y)
    await guest.waitForFunction(() => Math.abs(window.picture.placement?.point?.x + 1.16) < .003)
    assert.deepEqual((await picture(guest)).balls[0], accepted)
    await host.mouse.click(point.x, point.y)
    await settleView(host)
    const spot = (await picture(host)).balls[0]
    await guest.waitForFunction(x => !window.picture.placement && window.picture.balls[0].x === x, spot.x)
    assert.equal((await picture(guest)).shot, null)
    await host.keyboard.press('p')
    await settleView(host)
    const next = await project(host, { x: -1.25, z: -.03 }, 0)
    await host.mouse.move(next.x, next.y)
    await guest.waitForFunction(() => Math.abs(window.picture.placement?.point?.x + 1.25) < .003)
    assert.deepEqual((await picture(guest)).balls[0], spot, 'remote hover keeps the last agreed white')
    await host.keyboard.press('Escape')
    await guest.waitForFunction(x => !window.picture.placement && window.picture.balls[0].x === x, spot.x)
    await host.keyboard.press('w')
    await host.keyboard.press('Shift+d')
    await guest.locator('#game[data-preview]').waitFor({ state: 'attached' })
    await guest.waitForFunction(() => window.picture.pose.mode === 'table' && window.picture.shot && !window.picture.guides)
    assert.deepEqual((await picture(guest)).balls[0], spot)
    await host.keyboard.press('s')
    await guest.waitForFunction(() => window.picture.shot === null)
    await host.keyboard.press('w')
    await action(guest, 'cue').tap()
    await guest.waitForFunction(() => !!window.picture.shot)
    await host.keyboard.press('d')
    await settleView(host)
    await guest.waitForFunction(d => window.picture.shot?.direction.z === d, (await picture(host)).shot.direction.z)
    await action(guest, 'table').tap()
    await shoot(host)
    // The other browser plays at its own speed. On a software GPU this
    // replay can end during the host's turn, before a remote click arrives.
    const skipGuest = () => guest.waitForFunction(() => {
      const skip = document.querySelector('#skip')
      if (!skip.hidden) { skip.click(); return true }
      return !!document.querySelector('#game:not([data-waiting]) #dock:not([hidden])')
    })
    await skipGuest()
    await visible(guest, 'strike')
    await visibleText(host, 'Guest at the table')
    await guest.locator('#instant-replay').tap()
    await skipGuest()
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
    await openWithRed(guest)
    await host.waitForFunction(() => {
      const skip = document.querySelector('#skip')
      if (!skip.hidden) skip.click()
      return document.querySelector('.right .score')?.textContent === '1'
    })
    const hostOn = name => host.locator(`#ball-on [aria-label="${name}"]`).waitFor()
    await hostOn('Colour')
    await press(guest, 'nominate')
    await press(guest, 'nominate-21')
    await hostOn('Black')
    await press(guest, 'nominate')
    await press(guest, 'nominate-clear')
    await hostOn('Colour')
    await guest.keyboard.press('s')
    await settleView(guest)
    const blue = await project(guest, 19)
    await pickLine(guest, blue)
    await guest.keyboard.press('w')
    await hostOn('Blue')
    await guest.keyboard.press('s')
    await hostOn('Colour')
    assert.deepEqual(await host.locator('.score').allTextContents(), await guest.locator('.score').allTextContents())
    await end(host)
    await visible(guest, 'single')
  } finally {
    await guest.close()
  }
  console.log('Two seats, D preview, stance, refresh, replacement, scores and guest colour declarations passed.')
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

async function checkPortable(p) {
  assert.equal(await action(p, 'private').count(), 0)
  const workers = []
  p.on('worker', worker => workers.push(worker.url()))
  await press(p, 'about')
  const credits = await p.locator('#sheet a[href^="blob:"]').evaluate(async a => (await fetch(a.href)).text())
  assert.match(credits, /saira-extra-condensed/i)
  await press(p, 'close')
  await press(p, 'practice')
  await press(p, 'start-practice')
  await p.keyboard.press('w')
  await p.locator('#game[data-stance="cue"]').waitFor({ state: 'attached' })
  await shoot(p)
  await visible(p, 'retry')
  await p.keyboard.press('Backspace')
  assert.equal(await placing(p), false)
  await p.keyboard.press('p')
  await placement(p).waitFor({ state: 'attached' })
  await end(p)
  await checkDrills(p)
  await checkSingle(p)
  assert.equal(new Set(workers.filter(url => url.startsWith('blob:'))).size, 2)
  console.log('Offline play with bundled AI, appeal worker and credits passed.')
}

async function checkWebsite(page) {
  await checkFrame(page)
  await checkNomination(page)
  await checkFree(page)
  await checkBridge(page)
  await checkDrills(page)
  await checkControls(page)
  await checkSingle(page)
  await checkEndpoint(page)
  await checkTouch()
  await checkPlan()
  await checkRoom(page)
  await checkScorecards(page)
  await checkClocks(page)
}

try {
  const page = await open()
  if (offline) await checkPortable(page)
  else await checkWebsite(page)
  await checkPaceLink()
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
