import assert from 'node:assert/strict'
import test from 'node:test'
import { HALF_LENGTH as A, HALF_WIDTH as B, POCKETS, RADIUS as R, rack } from '../src/game/table.ts'
import type { Ball, Shot } from '../src/game/types.ts'
import { ballTransfer, collide, cushion } from '../src/physics/contact.ts'
import { strike } from '../src/physics/delivery.ts'
import type { Body } from '../src/physics/motion.ts'
import { bed } from '../src/physics/bed.ts'
import { Replay } from '../src/game/replay.ts'
import { newFrame } from '../src/rules/index.ts'
import { canRest, cushionPaths, flats, railDistance } from '../src/physics/geometry.ts'
import { cueSpeed, initialDirection, powerForSpeed, rollingDistance, simulate, speedForDistance, SLIDE_DECEL, type CueContact } from '../src/physics/index.ts'

function ball(i: number, x = 0, z = 0): Ball {
  return { i, n: i ? 1 : 0, r: R, x, y: R, z, active: true }
}

function stroke(power: number, x = 1, z = 0, extra?: Partial<Shot>): Shot {
  return { direction: { x, z }, power, side: 0, vertical: 0, elevation: 0, ...extra }
}

test('cue and natural-roll inverse functions agree over pocket and break speeds', () => {
  for (const power of [.001, .02, .1, .25, .5, .8, 1]) {
    const v = cueSpeed(power)
    assert.ok(Math.abs(powerForSpeed(v) - power) < 1e-9)
    assert.ok(Math.abs(speedForDistance(rollingDistance(v)) - v) < 1e-9)
  }
  for (const [spin, side] of [[0, 1], [.5, -.75], [-1, .4]]) {
    let last = -1
    for (let i = 0; i <= 1000; i++) {
      const p = i / 1000
      const v = cueSpeed(p, spin, side)
      assert.ok(v > last && Math.abs(powerForSpeed(v, spin, side) - p) < 1e-12)
      last = v
    }
  }
  assert.equal(powerForSpeed(12), 1)
  assert.equal(powerForSpeed(-1), 0)
})

test('the wheel endpoints and the default stroke reproduce the measured centre-ball travel', () => {
  // Distances in metres. Sample at a fixed time before the cushion rather
  // than a frame index, which varies with speed and the replay sample rate.
  const elevation = Math.asin(.0350163914)
  for (const [power, early, stop] of [
    [0, .01857, .04713], [.02, .02892, .10001], [.08, .06521, .39077],
    [.14, .11035, .89563], [.2, .16539, 1.62689], [.26, .23171, 2.59190],
    [.44, .50282], [.5, .61174], [.56, .72928], [1, 1.85418]
  ]) {
    const start = ball(0, -1.04, -.145)
    const sim = simulate([start], stroke(power, 1, 0, { elevation }))
    const travel = (t: number) => {
      const i = sim.frames.findIndex(f => f.t >= t)
      assert.ok(i > 0)
      const a = sim.frames[i - 1], b = sim.frames[i]
      return a.xyz[0] + (b.xyz[0] - a.xyz[0]) * (t - a.t) / (b.t - a.t) - start.x
    }
    assert.ok(Math.abs(travel(.2004) - early) < .0015, `initial travel at ${power}`)
    if (stop !== undefined) {
      assert.equal(sim.events.length, 0)
      assert.ok(Math.abs(sim.balls[0].x - start.x - stop) < .004, `stop at ${power}`)
    }
    if (power === .5) assert.ok(Math.abs(travel(1.002) - 2.39688) < .005)
    assert.ok(sim.frames.every(f => Math.abs(f.xyz[1] - R) < 1e-6), 'no artificial hop at a flat bridge')
  }
})

test('level centre strikes slide, then roll to a stop without drift or reversal', () => {
  for (const power of [.02, .05, .1, .2]) {
    const s = simulate([ball(0)], stroke(power))
    const speed = cueSpeed(power)
    // For a solid sphere struck without rotation, v at rolling is 5/7 of u.
    const distance = speed ** 2 * (24 / 49) / (2 * SLIDE_DECEL) + rollingDistance(speed * 5 / 7)
    assert.ok(Math.abs(s.balls[0].x - distance) < .0001)
    assert.equal(s.balls[0].z, 0)
    assert.equal(s.balls[0].y, R)
    assert.equal(s.events.length, 0)
    assert.ok(s.frames.every(({ xyz }, i) => !i || xyz[0] >= s.frames[i - 1].xyz[0]))
  }
})

test('soft straight reds and the following white both stop at pocket weight', () => {
  // Centre spacing, stroke, red travel and white run-on after contact (m).
  // Vary the approach independently of power, keeping both balls off the rails.
  for (const [spacing, power, red, white] of [
    [.18, .08, .146, .024], [.18, .14, .436, .076], [.18, .2, .871, .162],
    [.52, .14, .238, .040], [.52, .2, .667, .121], [1.06, .2, .349, .060]
  ]) {
    const target = -1.04 + spacing
    const s = simulate([ball(0, -1.04, -.145), ball(1, target, -.145)],
      stroke(power, 1, 0, { elevation: .035 }))
    assert.deepEqual(s.events.map(e => e.kind), ['ball'])
    assert.ok(Math.abs(s.balls[1].x - target - red) < .007, `red at ${spacing} / ${power}`)
    assert.ok(Math.abs(s.balls[0].x - target + 2 * R - white) < .004, `white at ${spacing} / ${power}`)
  }
})

test('on the same straight pot, screw draws back and follow carries through', () => {
  const balls = [ball(0, 0, -.25), ball(1)]
  const results = [-1, 0, 1].map(vertical => simulate(balls, stroke(.33, 0, 1, { vertical })))
  assert.ok(results[0].balls[0].z < -.25)
  assert.ok(results[1].balls[0].z > 0)
  assert.ok(results[2].balls[0].z > results[1].balls[0].z + .5)
  for (const s of results) {
    assert.deepEqual(s.firstHits, [1])
    assert.deepEqual(s.potted, [1])
  }
})

test('running side changes the rebound and the reflected stroke is symmetric', () => {
  const ends = [-1, 0, 1].map(side => {
    const s = simulate([ball(0, 1.3)], stroke(powerForSpeed(1.05), 1, 0, { side }))
    assert.equal(s.events[0].kind, 'cushion')
    const end = s.balls[0]
    // At this weight the plain white just crosses its start line. A full
    // tip of side trades some of the return distance for lateral travel.
    const distance = A - R - end.x
    assert.ok(side ? distance > .37 && distance < .42 : distance > .47 && distance < .51)
    return end
  })
  assert.ok(ends[1].x < ends[2].x)
  assert.equal(ends[1].z, 0)
  assert.ok(ends[2].z > .055 && ends[2].z < .08)
  assert.ok(Math.abs(ends[0].z + ends[2].z) < 1e-7)
  assert.ok(Math.abs(ends[0].x - ends[2].x) < 1e-7)
})

test('the launch guide shares initial squirt while elevated side subsequently curves back', () => {
  const shot = stroke(.48, 1, 0, { side: .65, elevation: Math.PI / 18 })
  const d = initialDirection(shot)
  assert.ok(Math.abs(Math.hypot(d.x, d.z) - 1) < 1e-12)
  assert.ok(d.z < 0)
  const s = simulate([ball(0)], shot)
  const first = s.frames[1].xyz
  assert.ok(Math.abs(first[0] * d.z - first[2] * d.x) < 1e-7)
  const later = s.frames[18].xyz
  assert.ok(later[2] > later[0] * d.z / d.x + .005)
  assert.deepEqual(initialDirection(stroke(.4, 0, 1)), { x: 0, z: 1 })
})

test('the rail ray reaches the pocket leather through a real gap', () => {
  assert.equal(cushionPaths.length, 6)
  const straight = { x: 0, z: 1 }
  assert.ok(Math.abs(railDistance(ball(0, .4), straight, R) - B + R) < 1e-9)
  const jaw = railDistance(ball(0, .056), straight, R)
  assert.ok(jaw > B - R && jaw < B)
  const inside = railDistance(ball(0, .04), straight, R)
  assert.ok(inside > B && inside < B + R)
  assert.ok(Math.abs(railDistance(ball(0), straight, R) - POCKETS[4].z - POCKETS[4].r + R) < 1e-9)
  assert.ok(Math.abs(railDistance(ball(0), { x: 1, z: 0 }, 0) - A) < 1e-9)
})

test('both shoulders of each middle pocket turn smoothly and agree with ball placement', () => {
  for (const side of [-1, 1]) for (const sign of [-1, 1]) {
    const hit = (u: number) => railDistance({ x: side * u, z: 0 }, { x: 0, z: sign }, R)
    // Square approaches, in metres, across the jaw, shoulder and nose.
    for (const [u, expected] of [[.056, .888014], [.072, .876873], [.082, .874495], [.088, .873077]]) {
      const d = hit(u)
      assert.ok(Math.abs(d - expected) < .0014)
      assert.ok(canRest({ x: side * u, z: sign * d }, R))
      assert.ok(!canRest({ x: side * u, z: sign * (d + .00001) }, R))
    }
    const step = .00001
    for (const join of [.086843, .108419]) {
      const left = (hit(join) - hit(join - step)) / step
      const right = (hit(join + step) - hit(join)) / step
      assert.ok(Math.abs(left - right) < .0002)
    }
  }
})

test('crossing a straight-to-jaw tangent does not switch rubber response in one step', () => {
  const rails = flats.filter(f => f.pocket === undefined)
  assert.equal(rails.length, 6)
  for (const { x, z, nx, nz, length } of rails) {
    for (const end of [-1, 1]) for (const [power, degrees] of [[.245, 45], [.44, 60], [.82, 45]]) {
      const angle = degrees * Math.PI / 180
      const along = end * Math.sin(angle), normal = -Math.cos(angle)
      const dx = nz * along + nx * normal, dz = -nx * along + nz * normal
      // Start 25 cm from impact. Move only the contact point along
      // the tangent, crossing from a rail event to a numbered jaw.
      const [rail, jaw] = [-1e-8, 1e-8].map(offset => {
        const s = (end > 0 ? length : 0) + end * offset
        const w = ball(0, x + nz * s + nx * R - .25 * dx, z - nx * s + nz * R - .25 * dz)
        assert.ok(canRest(w, R))
        return simulate([w], stroke(power, dx, dz, { elevation: .0350236 }), { record: false })
      })
      assert.equal(rail.events[0].kind, 'cushion')
      assert.equal(jaw.events[0].kind, 'cushion')
      assert.equal(rail.events[0].pocket, undefined)
      assert.notEqual(jaw.events[0].pocket, undefined)
      const a = rail.balls[0], b = jaw.balls[0]
      assert.equal(a.active, b.active)
      if (a.active) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < .00002)
    }
  }
})

test('thirty-degree cut pots enter all six pockets, drop below the cloth, then disappear', () => {
  for (const [index, p] of POCKETS.entries()) {
    const dx = Math.sign(p.x) * Math.SQRT1_2
    const dz = Math.sign(p.z) * (p.x === 0 ? 1 : Math.SQRT1_2)
    const x = dx * Math.sqrt(3) / 2 - dz / 2
    const z = dz * Math.sqrt(3) / 2 + dx / 2
    const red = ball(1, p.x - .46 * dx, p.z - .46 * dz)
    const cue = ball(0, red.x - 2 * R * dx - .42 * x, red.z - 2 * R * dz - .42 * z)
    const s = simulate([cue, red], stroke(.3, x, z, { elevation: .035 }))
    assert.deepEqual(s.potted, [1])
    assert.deepEqual(s.outOfBounds, [])
    assert.equal(s.events.find(e => e.kind === 'pot')?.pocket, index)
    assert.ok(s.frames.some(f => f.xyz[4] < .02 && f.xyz[4] > -.08))
    assert.equal(s.balls[1].active, false)
    assert.ok(s.balls[1].y < -.1)
  }
})

test('the back leather on a clean fast pot is separate from the rubber jaws', () => {
  for (const [index, p] of POCKETS.entries()) {
    const dx = Math.sign(p.x) * Math.SQRT1_2
    const dz = Math.sign(p.z) * (dx ? Math.SQRT1_2 : 1)
    const input = [ball(0, p.x - .54 * dx, p.z - .54 * dz)]
    const s = simulate(input, stroke(.7, dx, dz, { elevation: .035 }))
    assert.deepEqual(s.events.map(e => [e.kind, e.pocket]), [['leather', index], ['pot', index]])
    assert.ok(s.events[0].t < s.events[1].t)
  }
})

test('a millimetre separates a hanger from a drop across the front of each pocket', () => {
  // Two measured unobstructed stopping distances and independent shelf
  // depths. The same stroke works on either side of the centre line.
  for (const p of POCKETS) for (const offset of [-.018, 0, .018]) {
    const lip = p.x ? -.02255 : .0005
    const x = Math.sign(p.x) * A + p.nx * lip - p.nz * offset
    const z = Math.sign(p.z) * B + p.nz * lip + p.nx * offset
    for (const [power, range] of [[.02, .1000084], [.08, .3907698]]) {
      const shot = stroke(power, p.nx, p.nz, { elevation: .03502355 })
      const play = (distance: number) => simulate([ball(0, x - p.nx * distance, z - p.nz * distance)], shot)
      const short = play(range + .0005), over = play(range - .0005)
      assert.ok(short.balls[0].active && Math.hypot(short.balls[0].x - x, short.balls[0].z - z) < .001)
      assert.deepEqual(over.potted, [0])
      assert.ok(over.duration > short.duration && over.duration < 8)
    }
  }
})

test('a further millimetre sideways can turn a rattle into a rejection', () => {
  const rattle = simulate([ball(0, .053, B - .339)], stroke(powerForSpeed(.9), 0, 1))
  assert.deepEqual(rattle.events.map(e => e.kind), ['cushion', 'cushion', 'pot'])
  assert.ok(rattle.events.every(e => e.pocket === 4))
  const wide = simulate([ball(0, .054, B - .339)], stroke(powerForSpeed(.9), 0, 1))
  assert.equal(wide.events[0].kind, 'cushion')
  assert.ok(wide.balls[0].active && wide.balls[0].z < B - R)
})

test('pocket weight, running along a cushion and hitting the far jaw give different outcomes', () => {
  // The first two lines rattle in at pocket weight, and stay up if forced.
  // The last line runs down the rail into the far jaw of the corner.
  for (const [corner, degrees, offset, firmPot] of [
    [false, 0, .047, false], [true, 73, -.020, false], [true, 73, .056, true]
  ] as const) for (const sign of [-1, 1]) for (const power of [.34, .5]) {
    const angle = degrees * Math.PI / 180
    const dx = Math.sin(angle), dz = Math.cos(angle)
    const x = (corner ? A : 0) + dz * offset - dx * .59, z = B - dx * offset - dz * .59
    const s = simulate([ball(0, x, sign * z)], stroke(power, dx, sign * dz, { elevation: .035 }))
    assert.equal(s.events[0].kind, 'cushion')
    const jaw = (sign < 0 ? 0 : 3) + (corner ? 2 : 1)
    if (offset < 0) {
      // This approach runs on the straight rubber before the first jaw.
      assert.equal(s.events[0].pocket, undefined)
      assert.deepEqual(s.events.slice(1, 3).map(e => [e.kind, e.pocket]), [['cushion', jaw], ['cushion', jaw]])
    } else assert.equal(s.events[0].pocket, jaw)
    assert.deepEqual(s.outOfBounds, [])
    assert.equal(s.potted.includes(0), power === .34 || firmPot)
    assert.ok(s.duration < 10)
  }
})

test('a pocket rattle at break speed does not catapult a level strike over a cushion', () => {
  for (const [corner, angle, offset] of [[false, 23, .1 / 3], [true, 58, .16 / 3]] as const) {
    const dx = Math.sin(angle * Math.PI / 180), dz = Math.cos(angle * Math.PI / 180)
    const x = (corner ? A : 0) + dz * offset - dx * .575, z = B - dx * offset - dz * .575
    const input = [ball(0, x, z)]
    const shot = stroke(.95, dx, dz, { elevation: .035 })
    const result = simulate(input, shot)
    assert.deepEqual(result.outOfBounds, [])
    assert.ok(result.events.filter(e => e.kind === 'cushion').length >= 2)
    assert.ok(result.frames.every(f => f.xyz[1] < .066))
    assert.deepEqual(result.events, simulate(input, shot, { record: false }).events)
  }
})

test('a high-speed grazing contact narrower than one integration step is preserved', () => {
  const shot = stroke(1)
  const s = simulate([ball(0), ball(1, .1, 2 * R - .000001)], shot)
  assert.deepEqual(s.firstHits, [1])
  assert.ok(s.events[0].t < .02)
  assert.ok(s.events[0].speed < .06)
  const miss = simulate([ball(0), ball(1, .1, 2 * R + .000001)], shot)
  assert.deepEqual(miss.firstHits, [])
})

test('the referee receives both objects on a split hit and only one on a staggered hit', () => {
  const shoot = (offset: number) => simulate([
    ball(0), ball(1, .4, R), ball(2, .4 + offset, -R)
  ], stroke(.34))
  const split = shoot(0)
  assert.deepEqual(split.firstHits, [1, 2])
  assert.ok(Math.abs(split.balls[0].z) < 1e-7)
  assert.ok(Math.abs(split.balls[1].z + split.balls[2].z) < 1e-7)
  assert.ok(Math.abs(split.balls[1].x - split.balls[2].x) < 1e-7)
  assert.deepEqual(shoot(.0001).firstHits, [1])
})

test('playing away, pushing a touching ball, and a close double contact are distinct', () => {
  const touching = [ball(0), ball(1, 2 * R)]
  const away = simulate(touching, stroke(.2, -1))
  assert.deepEqual(away.pushedTouching, [])
  assert.deepEqual(away.firstHits, [])
  const push = simulate(touching, stroke(.2))
  assert.deepEqual(push.pushedTouching, [1])
  const double = simulate([ball(0), ball(1, 2 * R + .001)], stroke(.3))
  assert.deepEqual(double.pushedTouching, [])
  assert.equal(double.cueStrikes, 2)
})

test('loft, airborne contact, near-side landing and leaving the table have distinct outcomes', () => {
  const shot = stroke(powerForSpeed(5.65), 1, 0, { elevation: Math.PI / 3 })
  const over = simulate([ball(0), ball(1, .3)], shot)
  assert.ok(over.frames.some(f => f.xyz[1] > 3 * R))
  assert.ok(over.events.some(e => e.kind === 'cloth' && e.speed > 1))
  assert.ok(over.jumpFoul)
  const near = simulate([ball(0), ball(1, .89)], shot)
  assert.equal(near.events[0].kind, 'ball')
  assert.equal(near.jumpFoul, false)
  const off = simulate([ball(0, A - .15, .2)], shot)
  assert.deepEqual(off.outOfBounds, [0])
  assert.deepEqual(off.potted, [])
  const beyond = simulate([ball(0, 0, B - .25)], stroke(.8, 0, 1, { elevation: .7 }))
  assert.deepEqual(beyond.outOfBounds, [0])
  assert.deepEqual(beyond.potted, [])
})

test('a deflection off the first red may carry the cue over another red', () => {
  const balls = [ball(0), ball(1, .075, .025), ball(2, .20, -.125)]
  const s = simulate(balls, stroke(.72, 1, 0, { elevation: Math.PI / 4 }))
  assert.deepEqual(s.firstHits, [1])
  assert.ok(s.frames.some(({ t, xyz }) => t > s.events[0].t && xyz[1] > 3 * R &&
    Math.hypot(xyz[0] - xyz[6], xyz[2] - xyz[8]) < R))
  assert.equal(s.jumpFoul, false)
  assert.equal(s.cueStrikes, 1)
})

test('a full-power break is repeatable with or without frames and leaves no overlaps', () => {
  const layout = rack()
  const shot = stroke(1, 2.09, -.09, { elevation: .035 })
  const s = simulate(layout, shot)
  assert.deepEqual(layout, rack())
  const trial = simulate(layout, shot, { record: false })
  assert.deepEqual(trial, { ...s, frames: [], balls: s.balls.map(({ qx, qy, qz, qw, ...b }) => b) })
  assert.ok(s.events.length > 10 && s.duration < 20)
  assert.equal(s.frames[0].t, 0)
  assert.equal(s.frames.at(-1)?.t, s.duration)
  assert.ok(s.frames.every((f, i) => i === 0 || f.t > s.frames[i - 1].t))
  assert.ok(s.events.every((e, i) => i === 0 || e.t >= s.events[i - 1].t))
  for (const a of s.balls.filter(b => b.active)) {
    assert.ok(Math.abs(a.x) <= A && Math.abs(a.z) <= B)
    assert.equal(a.y, R)
    for (const b of s.balls) {
      if (b.active && b.i > a.i) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 2 * R - 1e-6)
    }
  }
})

function body(): Body {
  return { ...ball(0), vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0,
    pocket: -1, awake: true, restedAt: 0 }
}

test('ball contacts conserve planar momentum and never add kinetic energy', () => {
  const energy = (b: Body) => b.vx ** 2 + b.vy ** 2 + b.vz ** 2 + .4 * (b.sx ** 2 + b.sy ** 2 + b.sz ** 2)
  let last = 1
  for (const speed of [.02, .15, .5, 1, 2, 4, 8, 10]) {
    const transfer = ballTransfer(speed)
    assert.ok(transfer < last && transfer >= .986)
    last = transfer
    for (const vz of [-1, 0, 1]) for (const sy of [-2, 0, 2]) for (const sz of [-speed, 0, speed]) {
      const a = { ...body(), vx: speed, vz, sy, sz }
      const b = { ...body(), i: 1, n: 1, x: 2 * R }
      const before = energy(a) + energy(b)
      collide(a, b)
      assert.ok(Math.abs(b.vx - speed * transfer) < 1e-10)
      assert.ok(Math.abs(a.vx + b.vx - speed) + Math.abs(a.vz + b.vz - vz) < 1e-10)
      assert.ok(energy(a) + energy(b) <= before + 1e-12)
    }
  }
})

test('normal restitution softens with impact and a spinning contact widens or checks the rebound', () => {
  const ratios = [.1, 1, 3, 8].map(speed => {
    const b = { ...body(), vx: speed }
    cushion(b, -1, 0)
    return -b.vx / speed
  })
  assert.ok(ratios.every((e, i) => e >= .92 && e <= .96 && (!i || e < ratios[i - 1])))
  const [check, plain, running] = [-1.6, 0, 1.6].map(sy => {
    const b = { ...body(), vx: 2, vz: .8, sy }
    cushion(b, -1, 0)
    return b
  })
  assert.ok(check.vz < plain.vz && plain.vz < .8 && running.vz > .8)
  assert.ok(check.vx === running.vx && running.sy < 1.6 && check.sy > -1.6)
  for (const sz of [-2, 2]) {
    const b = { ...body(), vx: 2, sz }
    cushion(b, -1, 0)
    assert.ok(b.sz * sz > 0 && Math.abs(b.sz) < 2)
  }
})

test('the rail cannot add energy to rolling, sliding or airborne balls', () => {
  const energy = (b: Body) => b.vx ** 2 + b.vy ** 2 + b.vz ** 2 + .4 * (b.sx ** 2 + b.sy ** 2 + b.sz ** 2)
  for (const vx of [.05, .7, 3, 8]) for (const vz of [-2, 0, 3]) {
    for (const vy of [-.08, 0, .9]) for (const sx of [-2, 0, 1]) {
      for (const sz of [-vx, 0, vx, .03]) for (const sy of [-1, 0, 1]) {
        const b = { ...body(), vx, vy, vz, sx, sy, sz, y: vy ? R + .005 : R }
        const before = energy(b)
        cushion(b, -1, 0)
        assert.ok(energy(b) <= before && b.vx < 0)
        if (!vy) assert.equal(b.vy, 0)
      }
    }
  }
})

test('a level shot starts on the cloth even when reusing a body from an airborne trial', () => {
  const b = body()
  strike(b, stroke(.67, 1, 0, { elevation: .45 }))
  assert.ok(b.vy > 0)
  strike(b, stroke(.4))
  assert.equal(b.vy, 0)
})

test('a square approach meets the nose at the measured ball-centre limits on all four sides', () => {
  for (const sign of [-1, 1]) {
    for (const [x, z, limit] of [[sign, 0, 1.77075], [0, sign, .87035]]) {
      const cue = ball(0, -1.04, -.145)
      const ray = railDistance(cue, { x, z }, R)
      assert.ok(Math.abs(ray + cue.x * x + cue.z * z - limit) < 1e-6)
      for (const power of [.4, .7, 1]) {
        const contacts: CueContact[] = []
        simulate([cue], stroke(power, x, z, { elevation: .03502355 }), { record: false, contacts })
        const first = contacts[0]
        assert.equal(first.kind, 'cushion')
        assert.ok(Math.abs(first.x * x + first.z * z - limit) < 1e-6)
      }
    }
  }
})

test('a near-normal bank preserves length and lateral travel on both sides through successive rails', () => {
  // Same bridge and bearing, measured at fixed instants. Do not use a
  // pocket verdict alone: different speeds can fall into the same pocket.
  for (const sign of [-1, 1]) {
    for (const [power, t, along, lateral, count] of [
      [.5, 2.505, .4200, .4599, 1], [.62, 2.505, -.9740, .5806, 1],
      [.8, 2.004, -.5023, .6728, 2], [.92, 1.503, .4688, .6742, 2], [1, 2.004, -.0432, .8177, 3]
    ]) {
      const start = ball(0, -1.04, sign * .145)
      const shot = stroke(power, .99709517, sign * .0676392, { elevation: .03502355 })
      const sim = simulate([start], shot)
      const i = sim.frames.findIndex(f => f.t >= t)
      assert.ok(i > 0)
      const a = sim.frames[i - 1], b = sim.frames[i]
      const value = (axis: number) => a.xyz[axis] + (b.xyz[axis] - a.xyz[axis]) * (t - a.t) / (b.t - a.t)
      assert.equal(sim.events.filter(e => e.kind === 'cushion' && e.t < t).length, count)
      assert.ok(Math.abs(value(0) - along) < (count === 1 ? .009 : .024), `length at ${power} and ${t}s`)
      assert.ok(Math.abs(value(2) - sign * lateral) < .012, `lateral at ${power} and ${t}s`)
    }
  }
})

test('two-rail returns preserve running angle and pace on long and short cushions', () => {
  // Aim at the same first contact from several angles. Check independently
  // measured second contacts and stops, including mirrored approaches.
  for (const sign of [-1, 1]) for (const [short, degrees, power, x2, z2, stopX, stopZ] of [
    [false, 18, .36, .12242, B - R, .18939, .76313],
    [false, 34, .46, .50026, B - R, 1.52347, -.18344],
    [false, 55, .36, A - R, .10660, 1.58173, .21821],
    [true, 34, .36, .68049, B - R, .22051, .58917],
    [true, 34, .46, .26042, B - R, -1.69594, .01368],
    [true, 55, .36, 1.32492, B - R, .79095, .04347]
  ] as const) {
    const a = degrees * Math.PI / 180
    const dx = short ? Math.cos(a) : Math.sin(a)
    const dz = short ? Math.sin(a) : -Math.cos(a)
    const x = short ? A - R - dx * .512 : -.64 - dx * .405
    const z = short ? -.15 - dz * .512 : R - B - dz * .405
    const contacts: CueContact[] = []
    const s = simulate([ball(0, x, z * sign)], stroke(power, dx, dz * sign, { elevation: .03502355 }),
      { record: false, contacts })
    assert.ok(s.balls[0].active)
    assert.equal(contacts.length, 2)
    assert.ok(Math.hypot(contacts[1].x - x2, contacts[1].z - z2 * sign) < .031)
    assert.ok(Math.hypot(s.balls[0].x - stopX, s.balls[0].z - stopZ * sign) < .08)
  }
})

test('an oblique rebound keeps its speed and heading after the initial slide', () => {
  // Measure from the collision, not the nearest video frame. Replaying the
  // whole return catches a plausible contact angle followed by bad roll.
  for (const [angle, distance, bearing] of [[0, .394, 0], [30, .388, 33], [45, .399, 52], [72, .474, 80]]) {
    const a = angle * Math.PI / 180, x = Math.sin(a), z = Math.cos(a)
    const start = ball(0, .76 - x * .74, B - R - z * .74)
    const s = simulate([start], stroke(.42, x, z, { elevation: .035 }))
    const at = s.events[0].t
    assert.equal(s.events[0].kind, 'cushion')
    const j = s.frames.findIndex(f => f.t >= at + .3)
    const prev = s.frames[j - 1], next = s.frames[j]
    const k = (at + .3 - prev.t) / (next.t - prev.t)
    const value = (i: number) => prev.xyz[i] + (next.xyz[i] - prev.xyz[i]) * k
    const dx = value(0) - .76, dz = B - R - value(2)
    assert.ok(Math.abs(Math.hypot(dx, dz) - distance) < .013)
    assert.ok(Math.abs(Math.atan2(dx, dz) * 180 / Math.PI - bearing) < 1)
  }
})

test('cloth damps a pure spinner without translating it, including the last fraction of a tick', () => {
  const b = { ...body(), sy: -.1 }
  const sim = simulate([ball(0)], stroke(0))
  bed(b, 1 / 240, sim)
  assert.ok(b.sy > -.1 && b.sy < 0)
  for (let i = 2; i <= 240; i++) bed(b, i / 240, sim)
  assert.equal(Math.abs(b.sy), 0)
  assert.equal(b.x, 0)
  assert.equal(b.z, 0)
})

test('world-space rolling, draw and side use the correct quaternion axes and preserve orientation at rest', () => {
  for (const sign of [-1, 1]) {
    const spin = simulate([ball(0)], stroke(.3, 1, 0, { side: sign }))
    assert.ok(spin.frames[1].rot![1] * sign > 0)
    const alongX = simulate([ball(0)], stroke(.3, 1, 0, { vertical: sign }))
    const alongZ = simulate([ball(0)], stroke(.3, 0, 1, { vertical: sign }))
    assert.ok(alongX.frames[1].rot![2] * sign < 0)
    assert.ok(alongZ.frames[1].rot![0] * sign > 0)
    for (const f of spin.frames) {
      assert.equal(f.rot?.length, 4)
      assert.ok(Math.abs(Math.hypot(...f.rot!) - 1) < 1e-6)
    }
    const next = simulate(spin.balls, stroke(0))
    assert.deepEqual(next.frames[0].rot, spin.frames.at(-1)!.rot)
  }
})

test('replay follows the short quaternion arc, can seek back, and reads legacy samples', () => {
  const before = newFrame()
  before.balls = [ball(0)]
  const shot = stroke(.4, 1, 0, { vertical: 1 })
  const sim = simulate(before.balls, shot)
  const a = sim.frames[0], b = sim.frames[1]
  const replay = new Replay({ before, after: before, shot, sim, elapsed: 0 })
  assert.deepEqual([...replay.rotations], [0, 0, 0, 1])
  b.rot = b.rot!.map(x => -x)
  replay.at(sim.duration, () => {})
  replay.at(b.t / 2, () => {})
  assert.ok(Math.abs(Math.hypot(...replay.rotations) - 1) < 1e-6)
  assert.ok(Math.abs(replay.rotations[2] + Math.sin(Math.acos(-b.rot[3]) / 2)) < 1e-6)
  assert.ok(Math.abs(replay.balls[0].x - (a.xyz[0] + b.xyz[0]) / 2) < 1e-7)
  for (const f of sim.frames) delete f.rot
  const legacy = new Replay({ before, after: before, shot, sim, elapsed: 0 })
  legacy.at(b.t, () => {})
  assert.deepEqual([...legacy.rotations], [0, 0, 0, 1])
})
