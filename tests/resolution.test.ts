import test from 'node:test'
import assert from 'node:assert/strict'
import { FrameBudget, cachePixels } from '../src/render/resolution.ts'

test('SwiftShader starts its first lean within budget and keeps full detail at rest', () => {
  const budget = new FrameBudget(true)
  const full = 1280 * 720
  assert.equal(budget.scale(1, full, 'still'), 1)
  assert.equal(budget.scale(500, full, 'moving'), .5)
  assert.equal(budget.scale(550, full, 'still'), 1)
  for (let i = 0; i < 600; i++) budget.scale(600 + i * 16, full, 'moving')
  assert.equal(budget.limited, false)
})

test('rest, fine adjustments and isolated slow frames never lower the budget', () => {
  const budget = new FrameBudget()
  let t = 0
  for (const dt of [160, 205, 400, 245, 38, 553, 850]) {
    assert.equal(budget.scale(t += dt, 2e6, 'still'), 1)
  }
  for (const dt of [91, 16, 16, 252, 16, 16, 16, 1000, 33, 34, 33, 33, 34, 33]) {
    assert.equal(budget.scale(t += dt, 2e6, 'moving'), 1)
  }
  assert.equal(budget.limited, false)
})

test('slow rendering above 180 ms counts, and motion quality cannot leak into the final frame', () => {
  const budget = new FrameBudget()
  const full = 1152 * 720
  assert.equal(budget.scale(0, full, 'moving'), 1)
  assert.equal(budget.scale(210, full, 'moving'), 1)
  const sweep = budget.scale(450, full, 'moving')
  assert.ok(sweep > .4 && sweep < .7)
  assert.equal(Math.round(sweep ** 2 * full), 640 * 360)
  const cached = budget.scale(680, full, 'cached')
  assert.ok(cached > sweep && cached <= 1)
  assert.ok(full * cached * cached <= cachePixels)
  for (let i = 1; i < 180; i++) assert.equal(budget.scale(680 + 16 * i, full, 'cached'), cached)
  assert.equal(budget.scale(3800, full, 'still'), 1)
  assert.equal(budget.scale(4200, full, 'moving'), sweep)
  assert.equal(budget.scale(4230, full, 'still'), 1)
  assert.equal(budget.scale(4250, 400 * 240, 'moving'), 1)
})

test('a temporary overload recovers gradually without toggling on every camera frame', () => {
  const budget = new FrameBudget()
  for (let t = 0; t <= 300; t += 50) budget.scale(t, 2e6, 'moving')
  const reduced = budget.scale(316, 2e6, 'moving')
  assert.ok(reduced < 1)
  for (let i = 1; i < 32; i++) assert.equal(budget.scale(316 + 16 * i, 2e6, 'moving'), reduced)
  for (let i = 32; i < 210; i++) budget.scale(316 + 16 * i, 2e6, 'moving')
  assert.equal(budget.limited, false)
})

test('repeated missed refreshes reduce a sweep even when separated by timely frames', () => {
  const budget = new FrameBudget(), full = 1280 * 800
  let t = 0, scale = budget.scale(t, full, 'moving')
  for (const dt of [29, 59, 29, 29, 59, 29, 59, 29, 29, 59]) {
    scale = budget.scale(t += dt, full, 'moving')
  }
  assert.ok(scale > .8 && scale < .9)
  assert.equal(budget.scale(t += 29, full, 'still'), 1)
  assert.equal(budget.scale(t += 29, full, 'moving'), scale)
})

test('a stable 30 Hz view tolerates isolated missed refreshes and a single long stall', () => {
  const budget = new FrameBudget()
  let t = 0
  for (let i = 0; i < 100; i++) {
    const interval = i === 57 ? 510 : i % 9 === 0 ? 67 : 100 / 3
    assert.equal(budget.scale(t += interval, 1280 * 800, 'moving'), 1)
  }
})
