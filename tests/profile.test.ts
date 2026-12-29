import test from 'node:test'
import assert from 'node:assert/strict'
import { deliver, execution, loadProfile, newProfile, observeShot, recordShot } from '../src/ai/profile.ts'
import { directAttack, newFrame, settle } from '../src/rules/index.ts'
import { HALF_LENGTH, HALF_WIDTH, POCKETS, RADIUS } from '../src/game/table.ts'
import { simulate } from '../src/physics/index.ts'

function take(cue: number, red: number, dx: number, power: number) {
  const frame = newFrame(0, 9)
  frame.inHand = false
  for (const b of frame.balls) b.active = [0, 1, 21].includes(b.i)
  Object.assign(frame.balls[0], { x: 0, z: cue })
  Object.assign(frame.balls[1], { x: 0, z: red })
  const shot = { direction: { x: dx, z: Math.sqrt(1 - dx * dx) }, power, vertical: 0, side: 0, elevation: .035 }
  const sim = simulate(frame.balls, shot, { record: false })
  return [frame, shot, sim, settle(frame, shot, sim)] as const
}

test('a real red followed by an in-off agrees with the scorecard and cannot inflate the profile', () => {
  // The long follow at 44% now stops on the shelf. Two extra points
  // carry the white over the lip, after the same legal first contact.
  const held = take(-.81, .04, 0, .44)
  assert.deepEqual(held[2].potted, [1])
  assert.equal(observeShot(newProfile(), ...held).global.pots, 1)
  for (const stroke of [take(.62, .80, 0, .22), take(-.81, .04, 0, .46)]) {
    assert.deepEqual(stroke[2].potted, [1, 0])
    assert.equal(stroke[3].last?.score, -4)
    const profile = observeShot(newProfile(), ...stroke)
    assert.equal(profile.global.attempts, 1)
    assert.equal(profile.global.pots, stroke[3].stats[0].pots)
    assert.equal(profile.global.pots, 0)
    assert.equal(execution(profile, 'matched').confidence, 0)
  }
})

test('a playable sliver is not graded as a forced escape, while a fully covered red is', () => {
  const frame = newFrame(0, 9)
  frame.inHand = false
  for (const b of frame.balls) b.active = [0, 1, 21].includes(b.i)
  Object.assign(frame.balls[0], { x: 0, z: 0 })
  Object.assign(frame.balls[1], { x: 1, z: 0 })
  const shot = { direction: { x: Math.sqrt(1 - .052 ** 2), z: .052 }, power: .22, vertical: 0, side: 0, elevation: .035 }
  for (const z of [-.027, 0]) {
    Object.assign(frame.balls[21], { x: .5, z })
    const sim = simulate(frame.balls, shot, { record: false })
    assert.deepEqual(sim.firstHits, z ? [1] : [21])
    const after = settle(frame, shot, sim)
    const updated = observeShot(newProfile(), frame, shot, sim, after)
    assert.equal(updated.escape.weight, z ? 0 : 1)
  }
})

test('a red catching one or both middle jaws counts once, whether it drops or stays out', () => {
  // Same 140 mm gap, middle pocket, centre ball. Mirror the observed
  // pots and the wider contacts that came back onto the bed.
  for (const [cut, hits, score] of [[.064, 1, 1], [.0686, 2, 1], [.074, 2, 0], [.078, 2, 0]]) {
    for (const sign of [-1, 1]) {
      const stroke = take(.34, .48, sign * cut, .4)
      const profile = observeShot(newProfile(), ...stroke)
      assert.equal(stroke[2].events.filter(e => e.kind === 'cushion' && e.i === 1).length, hits)
      assert.equal(stroke[3].last?.score, score)
      assert.equal(profile.standard.attempts, 1)
      assert.equal(profile.global.pots, score)
    }
  }
})

test('routine successes and unexpected failures contribute different amounts of evidence', () => {
  const routine = take(.33, .48, 0, .4), miss = take(.33, .48, .078, .4)
  assert.equal(routine[3].last?.score, 1)
  assert.equal(miss[3].last?.score, 0)
  let made = newProfile(), missed = newProfile()
  for (let i = 0; i < 30; i++) {
    made = observeShot(made, ...routine)
    missed = observeShot(missed, ...miss)
  }
  assert.equal(made.global.pots, 30)
  assert.equal(missed.standard.attempts, 30)
  const a = execution(made, 'matched'), b = execution(missed, 'matched')
  assert.ok(a.confidence < .15)
  assert.ok(b.confidence > 3 * a.confidence)
  assert.ok(b.angle > a.angle)
  for (const p of [made, missed]) {
    const [easy, matched, challenge] = (['easy', 'matched', 'challenge'] as const).map(d => execution(p, d))
    assert.ok(easy.angle > matched.angle && matched.angle > challenge.angle)
    assert.ok(easy.longAngle > matched.longAngle && matched.longAngle > challenge.longAngle)
  }
})

test('delivery and the scorecard agree on direct shots near the half-diagonal cutoff', () => {
  const frame = newFrame(0, 9)
  frame.inHand = false
  for (const b of frame.balls) b.active = [0, 1, 21].includes(b.i)
  const pocket = POCKETS[5], direction = { x: .9, z: Math.sqrt(1 - .9 ** 2) }
  const shot = { direction, power: .4, vertical: 0, side: 0, elevation: .035 }
  const plan = { kind: 'attack', target: 1, pocket: 5, shot } as const
  const skill = { ...execution(newProfile(), 'matched'), angle: .0005, longAngle: .006 }
  Object.assign(frame.balls[1], { x: pocket.x - direction.x, z: pocket.z - direction.z })
  // At full contact neither ball travels the intervening diameter.
  const threshold = Math.hypot(HALF_LENGTH, HALF_WIDTH) + 2 * RADIUS
  for (const d of [threshold - .004, threshold + .004]) {
    Object.assign(frame.balls[0], { x: pocket.x - direction.x * d, z: pocket.z - direction.z * d })
    const attack = directAttack(frame, shot)
    assert.equal(attack?.long, d > threshold)
    const sigma = attack?.long ? skill.longAngle : skill.angle
    const uniform = { ...skill, angle: sigma, longAngle: sigma }
    assert.deepEqual(deliver(frame, plan, skill, () => 1), deliver(frame, plan, uniform, () => 1))
  }
})

test('loading a v1 profile keeps intact historical aggregates and isolates damaged fields', t => {
  const key = 'stillroom.ai.v1'
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let saved = ''
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => k === key ? saved : null,
    setItem(k: string, value: string) {
      assert.equal(k, key)
      saved = value
    }
  } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  const history = newProfile()
  history.seen = 52
  for (const c of [history.global, history.standard]) {
    c.attempts = 21
    c.pots = 16
    c.weight = 11
    c.slow = [-8, -6, -5, -6, -10]
    c.recent = [-3, -2, -1, -2, -2]
  }
  saved = JSON.stringify(history)
  assert.deepEqual(loadProfile(), history)
  const corrupt = structuredClone(history)
  corrupt.long.weight = -8
  corrupt.position.weight = -10
  saved = JSON.stringify(corrupt)
  const restored = loadProfile()
  assert.deepEqual(restored.global, history.global)
  assert.deepEqual(restored.long, newProfile().long)
  assert.ok(Object.values(execution(restored, 'matched')).every(Number.isFinite))
  const update = recordShot(...take(.34, .48, 0, .4))
  assert.equal(update.seen, 53)
  assert.equal(update.global.attempts, 22)
  assert.equal(update.standard.pots, 17)
  assert.deepEqual(loadProfile(), update)
})
