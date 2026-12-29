import test from 'node:test'
import assert from 'node:assert/strict'
import { contactOpacity, cueLift, guide, sightline, towards } from '../src/game/aim.ts'
import { openingShot } from '../src/game/session.ts'
import { arrange, freeResult, layout, layouts, LayoutEditor, legalPoint } from '../src/game/practice.ts'
import { Replay } from '../src/game/replay.ts'
import type { Shot } from '../src/game/types.ts'
import { HALF_LENGTH, HALF_WIDTH, POCKETS, pocketArc, pocketDepth, RADIUS as R, rack, SPOTS } from '../src/game/table.ts'
import { initialDirection, simulate } from '../src/physics/index.ts'
import { inspect, newFrame, settle, validateShot } from '../src/rules/index.ts'

test('each preset has a legal, playable cue and stable identities', () => {
  for (const preset of layouts) {
    const balls = layout(preset)
    assert.equal(balls.length, 22)
    assert.equal(balls[0].active, true)
    for (const b of balls) {
      assert.equal(balls[b.i], b)
      if (b.active) assert.ok(legalPoint(balls, b.i, b))
    }
  }
})

test('the pace drill brackets one and two cushions with a single wheel step', () => {
  const setup = LayoutEditor.preset('pace')
  const { balls, opening } = setup
  assert.ok(opening)
  assert.equal(opening.power, .5)
  assert.equal(balls.filter(b => b.active).length, 1)
  assert.ok(balls[0].z > 0 && opening.direction.z > 0)
  assert.ok(opening.elevation >= cueLift(balls, opening))
  for (const power of [.44, .45, .5, .55, .56]) {
    const sim = simulate(balls, { ...opening, power }, { record: false })
    assert.equal(sim.events.filter(e => e.kind === 'cushion').length, power > .5 ? 2 : 1)
    assert.ok(sim.balls[0].active)
    assert.ok(sim.balls[0].z > balls[0].z)
  }
  assert.ok(setup.position(0, { x: 0, z: 0 }))
  assert.equal(setup.opening, undefined)
})

test('the cut, pocket weight and double are ordinary editable practice strokes', () => {
  for (const kind of ['half-ball', 'weight', 'double'] as const) {
    const setup = LayoutEditor.preset(kind)
    const { balls } = setup
    const shot = setup.opening
    assert.ok(shot)
    shot.elevation = cueLift(balls, shot)
    const sim = simulate(balls, shot, { record: false })
    assert.deepEqual(sim.potted, [1])
    const hits = sim.events.filter(e => e.kind === 'cushion' && e.i === 1)
    if (kind === 'half-ball') {
      assert.ok(Math.abs(balls[0].z - balls[1].z - R) < 1e-12)
      assert.equal(hits.length, 0)
      assert.equal(sim.events.find(e => e.kind === 'pot')?.pocket, 2)
    } else if (kind === 'weight') {
      assert.deepEqual(hits.map(e => e.pocket), [1, 1])
      assert.deepEqual(simulate(balls, { ...shot, power: .38 }).potted, [])
    } else {
      assert.deepEqual(hits.map(e => e.pocket), [undefined])
      assert.equal(sim.events.find(e => e.kind === 'pot')?.pocket, 1)
    }
    assert.ok(!setup.position(1, balls[0]))
    assert.ok(setup.opening)
    assert.ok(setup.position(1, { x: balls[1].x + .002, z: balls[1].z }))
    assert.equal(setup.opening, undefined)
  }
})

test('editing rejects collisions, jaws, outside points and removing the white', () => {
  const bare = layout('empty')
  for (const p of [bare[0], ...POCKETS, { x: 2, z: 0 }, { x: NaN, z: 0 }, { x: 0, z: HALF_WIDTH + .001 }]) {
    assert.equal(arrange(bare, 1, p), bare)
  }
  // The centre is still supported at the middle pocket's cushion line.
  assert.ok(legalPoint(bare, 1, { x: 0, z: HALF_WIDTH - R }))
  const next = arrange(bare, 21, SPOTS[7])
  assert.equal(next[21].active, true)
  assert.equal(bare[21].active, false)
  assert.equal(arrange(next, 0, null), next)
  assert.equal(arrange(next, 21, null)[21].active, false)
})

test('the visible well arc closes on the exact straight support line in all six pockets', () => {
  for (const p of POCKETS) {
    const { start, end } = pocketArc(p)
    for (const a of [start, end]) {
      const dx = p.r * Math.cos(a), dz = p.r * Math.sin(a)
      assert.ok(Math.abs(dx * p.nx + dz * p.nz + p.shelf) < 1e-10)
      assert.ok(Math.abs(pocketDepth(p, p.x + dx, p.z + dz)) < 1e-10)
    }
    for (const tangent of [-.018, 0, .018]) {
      const x = p.x - p.shelf * p.nx - tangent * p.nz
      const z = p.z - p.shelf * p.nz + tangent * p.nx
      for (const step of [-.0001, 0, .0001]) {
        const test = { x: x + step * p.nx, z: z + step * p.nz }
        assert.ok(Math.abs(pocketDepth(p, test.x, test.z) - step) < 1e-10)
        assert.equal(legalPoint(layout('empty'), 1, test), step <= 0)
      }
    }
  }
})

test('the editor accepts real hangers but excludes the slate cut, curved jaws and back leather', () => {
  const balls = layout('empty')
  for (const sz of [-1, 1]) {
    const edge = HALF_WIDTH + .0005
    assert.ok(legalPoint(balls, 1, { x: 0, z: sz * (edge - .0001) }))
    assert.ok(!legalPoint(balls, 1, { x: 0, z: sz * (edge + .0001) }))
    assert.ok(!legalPoint(balls, 1, { x: .061, z: sz * (HALF_WIDTH - .005) }))
    assert.ok(!legalPoint(balls, 1, { x: 0, z: sz * (HALF_WIDTH + .112) }))
    for (const sx of [-1, 1]) {
      assert.ok(legalPoint(balls, 1, { x: sx * (HALF_LENGTH - .016), z: sz * (HALF_WIDTH - .016) }))
      assert.ok(!legalPoint(balls, 1, { x: sx * (HALF_LENGTH - .0159), z: sz * (HALF_WIDTH - .0159) }))
      // A real four-rail return comes to rest between these jaws.
      assert.ok(legalPoint(balls, 1, { x: sx * 1.7911373, z: sz * .8672008 }))
      // This resting point from a rail shot is fractionally past the
      // straight cushion in X, but still clear of the rounded facing.
      const hanger = { x: sx * (HALF_LENGTH + .00016), z: sz * (HALF_WIDTH - .04866) }
      const laid = arrange(balls, 1, hanger)
      assert.ok(laid[1].active)
      assert.ok(!legalPoint(laid, 2, { x: hanger.x - sx * .001, z: hanger.z }))
    }
  }
})

test('a corner hanger can play out, but a shallower line catches the near knuckle first', () => {
  for (const end of [true, false]) for (const slope of [1.6, 2]) {
    const cue = { x: HALF_LENGTH + (end ? .00165 : -.0399), z: HALF_WIDTH + (end ? -.0399 : .00165) }
    const length = .35 / Math.hypot(1, slope)
    const red = { x: cue.x - (end ? 1 : slope) * length, z: cue.z - (end ? slope : 1) * length }
    const balls = arrange(arrange(layout('empty'), 0, cue), 1, red)
    assert.equal(balls[0].x, cue.x)
    const shot = { direction: towards(cue, red), side: 0, vertical: 0, power: .35, elevation: .035 }
    shot.elevation = cueLift(balls, shot)
    const guide = sightline(balls, shot)
    const sim = simulate(balls, shot)
    assert.deepEqual(sim.outOfBounds, [])
    if (slope < 2) {
      assert.equal(guide.object?.i, 1)
      assert.deepEqual(sim.firstHits, [1])
    } else {
      assert.equal(guide.object, undefined)
      assert.ok(guide.distance < R)
      assert.equal(sim.events[0].kind, 'cushion')
      assert.equal(sim.events[0].pocket, 5)
    }
  }
})

test('the rack adds consecutive reds and moves a single colour without mutating the original layout', () => {
  const original = layout('empty')
  const draft = new LayoutEditor(original)
  draft.choose(1)
  for (let i = 1; i <= 15; i++) {
    assert.equal(draft.next, i)
    assert.equal(draft.position(i, original[0]), false, 'illegal position cannot consume a red')
    assert.ok(draft.position(i, { x: .08 * i, z: .08 }))
  }
  assert.equal(draft.next, null)
  assert.equal(original.filter(b => b.active).length, 1)
  draft.select(7)
  assert.ok(draft.position(7, { x: .25, z: .32 }))
  assert.equal(draft.next, 7)
  draft.choose(7)
  assert.equal(draft.next, 21)
  assert.ok(draft.position(21, SPOTS[7]))
  draft.choose(7)
  assert.equal(draft.next, 21)
  assert.ok(draft.position(21, { x: 1.06, z: -.12 }))
  assert.equal(draft.position(0, null), false)
  assert.equal(draft.balls.filter(b => b.active).length, 17)
  assert.equal(original[21].active, false)
})

test('the default break is a playable outside red and stored positions survive playback', () => {
  const before = newFrame()
  const saved = JSON.stringify(before)
  const shot = openingShot('practice', before, null)
  shot.elevation = cueLift(before.balls, shot)
  const sim = simulate(before.balls, shot)
  assert.deepEqual(sim.firstHits, [15])
  assert.equal(guide(before.balls, initialDirection(shot)).object?.i, 15)
  const after = settle(before, shot, sim)
  assert.equal(after.last!.foulCode, 0)
  const playback = new Replay({ before, after, shot, sim, elapsed: 2 })
  const heard = new Set<number>()
  for (let ms = 0; ms <= sim.duration * 1000 + 8; ms += 8) {
    playback.at(ms / 1000, index => {
      assert.equal(heard.has(index), false)
      heard.add(index)
    })
  }
  assert.equal(heard.size, sim.events.length)
  assert.equal(JSON.stringify(before), saved)
  for (const b of sim.balls) {
    assert.ok(Math.abs(playback.balls[b.i].x - b.x) < 1e-6)
    assert.ok(Math.abs(playback.balls[b.i].z - b.z) < 1e-6)
  }
})

test('the free table returns an in-off white even if another ball occupies its usual place', () => {
  const balls = layout('empty')
  Object.assign(balls[0], { x: 0, z: .26 })
  const blocked = arrange(balls, 1, rack()[0])
  const sim = simulate(blocked, { direction: { x: 0, z: 1 }, power: .35, side: 0, vertical: 0, elevation: .04 })
  assert.deepEqual(sim.potted, [0])
  const next = freeResult(sim)
  assert.ok(next[0].active && next[1].active && legalPoint(next, 0, next[0]))
  assert.notEqual(next, sim.balls)
})

test('tip height changes the natural bridge and Alt wheel adds lift above it', () => {
  const { balls, opening } = LayoutEditor.preset('pace')
  assert.ok(opening)
  for (const [vertical, expected] of [[-1, .0588335], [-.5, .0469352], [0, .03502355], [.5, .023102], [1, .0111738]]) {
    const shot: Shot = { ...opening, vertical }
    const low = cueLift(balls, shot)
    assert.ok(Math.abs(low - expected) < 1e-7)
    assert.ok(Math.abs(cueLift(balls, shot, .024) - low - .024) < 1e-10)
    assert.ok(Math.abs(cueLift(balls, shot, 2) - low - Math.PI / 4) < 1e-10)
    assert.equal(cueLift(balls, shot, -1), low)
  }
})

test('a ball behind the tip raises the cue, and spin guides use the launch direction', () => {
  const a = layout('empty')
  Object.assign(a[0], { x: -.7, z: 0 })
  const b = arrange(a, 1, { x: -.83, z: 0 })
  const shot = { direction: towards(b[0], SPOTS[5]), power: .4, side: 0, vertical: 0, elevation: .04 }
  assert.ok(cueLift(b, shot) > cueLift(a, shot))
  const f = newFrame()
  f.inHand = false
  f.ballOn = 252
  shot.side = 1
  const d = initialDirection(shot)
  assert.ok(d.z < 0)
  f.balls = arrange(a, 19, { x: a[0].x + d.x, z: a[0].z + d.z })
  assert.equal(guide(f.balls, d).object?.i, 19)
  assert.equal(inspect(f, d).inferredColour, 5)
  assert.equal(validateShot(f, shot), null)
})

test('contact hints fade at half-table without hiding the actual first hit from the rules', () => {
  const balls = layout('empty')
  Object.assign(balls[0], { x: -1, z: 0 })
  const shot = arrange(balls, 1, { x: 1, z: 0 })
  const hit = guide(shot, { x: 1, z: 0 })
  assert.equal(hit.object?.i, 1)
  assert.equal(contactOpacity(hit.end.x - shot[0].x), 0)
  assert.equal(contactOpacity(1), 1)
  assert.ok(contactOpacity(1.6) > contactOpacity(HALF_LENGTH))
  assert.ok(contactOpacity(HALF_LENGTH) > 0)
  assert.equal(contactOpacity(HALF_LENGTH + .000001), 0)
})
