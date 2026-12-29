import assert from 'node:assert/strict'
import test from 'node:test'
import { HALF_LENGTH as A, HALF_WIDTH as B, POCKETS, RADIUS as R } from '../src/game/table.ts'
import { bed } from '../src/physics/bed.ts'
import type { Body } from '../src/physics/motion.ts'
import { bodies, emptySimulation } from '../src/physics/flight.ts'
import { canRest, railDistance } from '../src/physics/geometry.ts'
import { simulate } from '../src/physics/index.ts'
import { nextHit } from '../src/physics/sweep.ts'

const ball = (x: number, z: number) => ({ i: 0, n: 0, x, y: R, z, r: R, active: true })
const energy = (b: Body) => b.vx ** 2 + b.vy ** 2 + b.vz ** 2 + .4 * (b.sx ** 2 + b.sy ** 2 + b.sz ** 2)

function inside(i: number, back: number, across: number) {
  const p = POCKETS[i]
  const [b] = bodies([ball(p.x + back * p.nx - across * p.nz, p.z + back * p.nz + across * p.nx)])
  b.pocket = i
  b.awake = true
  return b
}

test('a grazing corner ray meets the short leather before the back semicircle', () => {
  const angle = 9 * Math.PI / 180, off = -.024
  const x = Math.sin(angle), z = -Math.cos(angle)
  for (const [i, p] of POCKETS.entries()) {
    if (!p.x) continue
    const sx = Math.sign(p.x), sz = -Math.sign(p.z)
    const start = ball(sx * (A - z * off - .53 * x), sz * (-B + x * off - .53 * z))
    const direction = { x: sx * x, z: sz * z }
    assert.ok(canRest(start, R))
    const t = railDistance(start, direction, R)
    const u = start.x + t * direction.x - p.x, v = start.z + t * direction.z - p.z
    assert.ok(t > .55 && t < .56 && u * p.nx + v * p.nz < 0)
    assert.ok(Math.abs(Math.abs(v * p.nx - u * p.nz) - (p.r - R)) < 1e-10)
    const shot = { direction, power: .87, elevation: .03502355, side: 0, vertical: 0 }
    const s = simulate([start], shot)
    assert.equal(s.events[0].kind, 'leather')
    assert.equal(s.events[0].pocket, i)
    assert.deepEqual(s.potted, [0])
    assert.deepEqual(s.events, simulate([start], shot, { record: false }).events)
  }
})

test('the hide picks up both sides immediately beyond each offset corner facing', () => {
  for (const [i, p] of POCKETS.entries()) for (const sign of [-1, 1]) {
    if (!p.x) continue
    // At 27 mm the centre has passed the end of the rubber but still
    // overlaps the front of the shelf in plan. Only correct 1 mm.
    const b = inside(i, -.027, sign * (p.r - R + .001)), s = emptySimulation()
    b.y = .022
    b.vx = -sign * p.nz
    b.vz = sign * p.nx
    b.vy = -.2
    const x = b.x, z = b.z, before = energy(b)
    bed(b, .1, s)
    assert.equal(s.events[0]?.kind, 'leather')
    assert.ok(Math.abs(Math.hypot(b.x - x, b.z - z) - .001) < 1e-10)
    assert.ok(Math.abs((b.x - x) * p.nx + (b.z - z) * p.nz) < 1e-10)
    assert.ok(energy(b) <= before)
  }
})

test('incidence is independent of sampling across both directions of the leather join', () => {
  for (const [i, p] of POCKETS.entries()) for (const sign of [-1, 1]) {
    if (!p.x) continue
    const radius = p.r - R
    // Start at the analytically known impact, then sample up to a
    // millisecond later. Cross the diameter in both directions.
    for (const back of [-.0004, .0004]) for (const dt of [.0001, .001]) {
      const u = Math.max(0, back) / radius, v = sign * Math.sqrt(1 - u * u)
      const forward = back < 0 ? 2 : -2
      const across = (.4 - u * forward) / v
      const b = inside(i, back + forward * dt, radius * v + across * dt)
      b.y = .021
      b.vx = forward * p.nx - across * p.nz
      b.vz = forward * p.nz + across * p.nx
      const sim = emptySimulation(), before = energy(b)
      bed(b, .1, sim, dt)
      assert.equal(sim.events.length, 1)
      assert.equal(sim.events[0].kind, 'leather')
      assert.ok(Math.abs(sim.events[0].speed - .4) < 1e-10)
      assert.ok(energy(b) <= before)
    }
  }
})

test('a tangent slide around the hide converges under substep refinement', () => {
  for (const [i, p] of POCKETS.entries()) {
    const radius = p.r - R, speed = 2, seconds = .025
    // Contact acceleration is v²/r. Coulomb shear gives dv/dt = -mu v²/r.
    const expected = speed / (1 + .36 * speed * seconds / radius)
    function run(n: number) {
      const b = inside(i, radius, 0), sim = emptySimulation(), dt = seconds / n
      b.vx = -speed * p.nz
      b.vz = speed * p.nx
      b.y = .024
      b.vy = -.18
      for (let k = 1; k <= n; k++) {
        b.x += b.vx * dt
        b.z += b.vz * dt
        b.y += (b.vy - .5 * 9.81 * dt) * dt
        b.vy -= 9.81 * dt
        const before = energy(b)
        bed(b, k * dt, sim, dt)
        assert.ok(b.active && energy(b) <= before + 1e-12)
      }
      assert.ok(!sim.events.some(e => e.kind === 'leather'))
      return Math.abs(Math.hypot(b.vx, b.vz) - expected)
    }
    const coarse = run(24), fine = run(192)
    assert.ok(fine < coarse && fine < .008)
  }
})

test('neither an existing fall nor a slow catch in the net gains kinetic energy', () => {
  for (const [i, p] of POCKETS.entries()) {
    const b = inside(i, p.r - R + .0001, 0), s = emptySimulation()
    b.vx = .1 * p.nx
    b.vz = .1 * p.nz
    b.y = .016
    b.vy = -2
    const before = energy(b)
    bed(b, .1, s)
    assert.equal(s.events[0].kind, 'leather')
    assert.ok(energy(b) <= before + 1e-12)
    b.vx = b.vz = 0
    b.y = .0039
    const falling = energy(b)
    bed(b, .11, s)
    bed(b, .12, s)
    assert.deepEqual(s.potted, [0])
    assert.ok(!b.active && energy(b) <= falling + 1e-12)
  }
})

test('a ball can catch the back leather after clearing the jaw, before reaching the net', () => {
  for (const [i, p] of POCKETS.entries()) {
    for (const speed of [.1, 1.6]) {
      const b = inside(i, p.r - R - .008, 0), sim = emptySimulation()
      b.y = .0039
      b.vy = -1
      b.vx = speed * p.nx
      b.vz = speed * p.nz
      for (let n = 0; n < 20; n++) {
        const before = energy(b)
        bed(b, n * .003, sim, .003)
        assert.equal(b.active, false)
        assert.ok(energy(b) <= before + 1e-12)
        assert.ok(Math.hypot(b.x - p.x, b.z - p.z) + R <= p.r + 1e-12)
        b.x += b.vx * .003
        b.z += b.vz * .003
        b.y += b.vy * .003
      }
      assert.deepEqual(sim.potted, [0])
      assert.deepEqual(sim.events.map(e => e.kind), speed > 1 ? ['pot', 'leather'] : ['pot'])
      if (speed > 1) {
        assert.equal(sim.events[1].pocket, i)
        assert.equal(sim.events[1].t, .006)
        assert.ok(Math.abs(sim.events[1].speed - speed) < 1e-9)
      }
    }
  }
})

test('the well contains a sideways drop under both ends of the slate chord', () => {
  for (const [i, p] of POCKETS.entries()) for (const sign of [-1, 1]) {
    const b = inside(i, R - p.shelf + .0002, 0), sim = emptySimulation()
    b.y = .0038
    b.vy = -.5
    b.vx = -3 * sign * p.nz - .2 * p.nx
    b.vz = 3 * sign * p.nx - .2 * p.nz
    for (let n = 0; n < 22; n++) {
      const before = energy(b)
      bed(b, n / 240, sim)
      const x = b.x - p.x, z = b.z - p.z
      assert.ok(energy(b) <= before + 1e-12)
      assert.ok(Math.hypot(x, z) + R <= p.r + 1e-12)
      assert.ok(x * p.nx + z * p.nz + p.shelf >= R - 1e-12)
      b.x += b.vx / 240
      b.z += b.vz / 240
      b.y += b.vy / 240
    }
    assert.deepEqual(sim.potted, [0])
  }
})

test('a jaw crossed in the same step as the drop only counts before capture', () => {
  for (const i of [1, 4]) for (const sign of [-1, 1]) {
    const b = inside(i, 0, sign * .033)
    b.vx = -sign * POCKETS[i].nz
    b.vy = -1
    const sweep = () => nextHit([b], [b], .0015, 0)
    b.y = .0055
    const hit = sweep()
    assert.equal(hit.first, b)
    assert.ok(Math.abs(hit.t - .00075) < 1e-10)
    b.y = .0043
    assert.equal(sweep().first, undefined)
  }
})
