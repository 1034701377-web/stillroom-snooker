import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseTurn, executeCandidate, loadProfile, newProfile, observeShot, recordShot } from '../src/ai/index.ts'
import { lanes } from '../src/ai/geometry.ts'
import { deliver, execution } from '../src/ai/profile.ts'
import { attack, seeds } from '../src/ai/seeds.ts'
import { cueLift } from '../src/game/aim.ts'
import { HALF_LENGTH, RADIUS } from '../src/game/table.ts'
import type { Frame } from '../src/game/frame.ts'
import type { Shot } from '../src/game/types.ts'
import { simulate } from '../src/physics/index.ts'
import { canPlaceCue, newFrame, nominate, placeCue, settle, validateShot } from '../src/rules/index.ts'

function position(ballOn: number, ...balls: [number, number, number][]) {
  const f = newFrame(0, 1872)
  f.inHand = false
  f.ballOn = ballOn
  for (const b of f.balls) b.active = false
  for (const [i, x, z] of balls) Object.assign(f.balls[i], { active: true, x, z })
  return f
}

function play(frame: Frame, maxTrials = 24) {
  const request = { frame, difficulty: 'matched' as const, seed: 487, budgetMs: 15_000, maxTrials }
  const decision = chooseTurn(request)
  assert.ok(decision.shot && decision.trials > 0 && decision.trials <= maxTrials)
  assert.deepEqual(decision.shot, executeCandidate(request, decision.shortlist[0]))
  let start = frame
  if (frame.inHand) {
    assert.ok(decision.placement && canPlaceCue(frame, decision.placement))
    start = placeCue(frame, decision.placement)
  }
  if (frame.freeBall) start = nominate(start, decision.freeBall ?? null)
  if (decision.nomination) start = nominate(start, decision.nomination)
  assert.equal(validateShot(start, decision.shot), null)
  assert.equal(decision.shot.elevation, cueLift(start.balls, decision.shot))
  const sim = simulate(start.balls, decision.shot, { record: false })
  return { decision, sim, after: settle(start, decision.shot, sim) }
}

test('break-off trials leave the live rack intact and the stroke clips an outside red', () => {
  const frame = newFrame(1, 20)
  const before = structuredClone(frame)
  const { decision, after, sim } = play(frame, 16)
  assert.deepEqual(frame, before)
  assert.equal(decision.kind, 'break')
  assert.equal(after.last?.foulCode, 0)
  assert.ok([11, 15].includes(sim.firstHits[0]))
  assert.ok(decision.shortlist.every(c => c.predicted.firstHits.length > 0))
})

test('rail-side candidate predictions replay at their reported elevation', () => {
  // Place the white 3 mm off the rail. A break-off is not guaranteed to
  // finish there when the cushion or pack response changes.
  const frame = position(2, [0, -HALF_LENGTH + RADIUS + .003, .12], [1, -.8, .06], [21, 1.46, 0])
  const request = { frame, difficulty: 'matched' as const, seed: 1, budgetMs: 15_000 }
  const decision = chooseTurn(request)
  assert.ok(decision.shot && decision.shot.elevation > .2)
  assert.equal(decision.shot.elevation, cueLift(frame.balls, decision.shot))
  for (const plan of decision.shortlist) {
    const { shot, predicted } = plan
    assert.equal(shot.elevation, cueLift(frame.balls, shot))
    const sim = simulate(frame.balls, shot, { record: false })
    const after = settle(frame, shot, sim)
    assert.deepEqual(predicted.potted, sim.potted)
    assert.deepEqual(predicted.firstHits, sim.firstHits)
    assert.equal(predicted.score, after.last?.score)
    assert.equal(predicted.foulCode, after.last?.foulCode)
    const actual = executeCandidate(request, plan)
    assert.equal(actual.elevation, cueLift(frame.balls, actual))
  }
})

test('error samples clear a ball behind the chosen in-hand position', () => {
  const frame = position(2, [0, -1.1, .18], [1, 0, -.18], [19, -1.22, -.18])
  frame.inHand = true
  const plan = { placement: { x: -1.1, z: -.18 }, target: 1, pocket: null, kind: 'safety' as const,
    shot: { direction: { x: 1, z: 0 }, power: .28, side: 0, vertical: 0, elevation: .035 } }
  const start = placeCue(frame, plan.placement)
  const skill = execution(newProfile(), 'matched')
  for (let i = 0; i < 6; i++) {
    const shot = deliver(frame, plan, skill, Math.random, i)
    assert.ok(shot.elevation > cueLift(frame.balls, shot) + .1)
    assert.equal(shot.elevation, cueLift(start.balls, shot))
  }
})

test('draw, centre and follow preserve the planned object-ball impact speed', () => {
  const frame = position(2, [0, 0, -.81], [1, 0, .1], [21, 1.46, 0])
  const route = lanes(frame, frame.balls[0], [frame.balls[1]])[0]
  const speeds = [-.34, 0, .48].map(vertical => {
    const plan = attack(route, .5, vertical)
    const sim = simulate(frame.balls, plan.shot, { record: false })
    assert.deepEqual(sim.potted, [1])
    return sim.events.find(e => e.kind === 'ball')!.speed
  })
  assert.ok(Math.max(...speeds) - Math.min(...speeds) < .01)
})

test('chooses an explicit colour, a free red and a legal position in the D', () => {
  const colour = position(252, [0, 0, -.35], [1, 1.3, .2], [21, 0, .3], [16, -1.05, .29])
  const black = play(colour)
  assert.equal(black.decision.nomination, 21)
  assert.equal(black.after.last?.score, 7)
  const free = position(2, [0, 0, -.18], [1, .85, -.18], [19, .4, -.18], [21, 0, .45])
  free.freeBall = true
  const result = play(free)
  assert.equal(result.decision.freeBall, 21)
  assert.equal(result.after.last?.score, 1)
  assert.ok(result.after.balls[21].active)
  const hand = position(2, [0, -1, -.18], [1, -1.5, -.6], [19, 0, 0], [21, 1.4, 0])
  hand.inHand = true
  assert.equal(play(hand).after.last?.score, 1)
})

test('escapes a full snooker via a cushion and plays away from a touching ball', () => {
  const blocked = position(2, [0, -1, 0], [1, 1, 0], [19, 0, 0])
  const escape = play(blocked, 48)
  assert.equal(escape.decision.kind, 'escape')
  assert.equal(escape.sim.events[0].kind, 'cushion')
  assert.deepEqual(escape.sim.firstHits, [1])
  assert.equal(escape.after.last?.foulCode, 0)
  const touching = position(2, [0, 0, 0], [1, .0525, 0], [16, .9, 0])
  const away = play(touching)
  assert.equal(away.after.last?.foulCode, 0)
  assert.ok(away.decision.shot!.direction.x < 0)
})

test('foul response and the black toss return a choice without playing a stroke', () => {
  const frame = position(2, [0, 0, -.36], [1, 0, .27], [21, 1.3, 0])
  const shot = { direction: { x: 1, z: 0 }, power: .07, side: 0, vertical: 0, elevation: 0 }
  const foul = settle(frame, shot, simulate(frame.balls, shot, { record: false }))
  assert.ok(foul.actions.includes('replace'))
  const decision = chooseTurn({ frame: foul, difficulty: 'easy' })
  assert.equal(decision.choice, 'play-on')
  assert.equal(decision.shot, undefined)
  assert.equal(decision.trials, 0)
  const black = position(128, [0, -1.1, .12], [21, 1.46, 0])
  black.actions = ['take', 'pass']
  black.inHand = black.respottedBlack = true
  const toss = chooseTurn({ frame: black, difficulty: 'challenge' })
  assert.ok(toss.choice === 'take' || toss.choice === 'pass')
})

test('outcome-blind attack classification updates angular skill separately from control', () => {
  const f = position(2, [0, 0, -.81], [1, 0, .04], [21, 1.46, 0])
  const original = newProfile()
  function practice(shot: Shot) {
    const sim = simulate(f.balls, shot, { record: false })
    const after = settle(f, shot, sim)
    let profile = original
    for (let i = 0; i < 16; i++) profile = observeShot(profile, f, shot, sim, after)
    return profile
  }
  const shot = { direction: { x: 0, z: 1 }, power: .35, side: 0, vertical: 0, elevation: .035 }
  const made = practice(shot)
  const missed = practice({ ...shot, direction: { x: .009, z: Math.sqrt(1 - .009 ** 2) } })
  assert.equal(original.seen, 0)
  assert.equal(made.standard.pots, 16)
  assert.equal(missed.standard.attempts, 16)
  assert.equal(missed.standard.pots, 0)
  assert.equal(practice({ ...shot, power: .06 }).global.attempts, 0)
  const matched = execution(made, 'matched').angle
  assert.ok(execution(made, 'challenge').angle < matched)
  assert.ok(execution(made, 'easy').angle > matched)
  assert.ok(execution(missed, 'matched').angle > matched)

  // Follow an identical planned escape all the way through delivery. Even
  // a precise multi-rail plan must still reflect the profile and level.
  const plan = { shot, target: 1, kind: 'escape' as const, pocket: null }
  function deviation(profile: typeof made, difficulty: 'easy' | 'matched' | 'challenge') {
    const played = executeCandidate({ frame: f, seed: 19, difficulty, profile }, plan)
    return Math.abs(Math.atan2(played.direction.x, played.direction.z))
  }
  for (const profile of [made, missed]) {
    assert.ok(deviation(profile, 'easy') > deviation(profile, 'matched'))
    assert.ok(deviation(profile, 'matched') > deviation(profile, 'challenge'))
    assert.ok(deviation(profile, 'challenge') > 0)
  }
  assert.ok(deviation(missed, 'matched') > deviation(made, 'matched'))
})

test('the local checkpoint holds aggregate evidence and no stroke history', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const saved = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value)
  } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  const frame = position(2, [0, 0, -.4], [1, 0, .24], [21, 1.46, 0])
  const shot = { direction: { x: 0, z: 1 }, power: .33, side: 0, vertical: 0, elevation: .035 }
  const sim = simulate(frame.balls, shot, { record: false })
  const profile = recordShot(frame, shot, sim, settle(frame, shot, sim))
  assert.equal(profile.global.attempts, 1)
  assert.deepEqual(loadProfile(), profile)
  assert.equal(saved.size, 1)
  assert.doesNotMatch([...saved.values()][0], /"balls"|"direction"|"events"|"frames"/)
})

test('positional cuts and escapes include compensated left and right side within the trial budget', () => {
  const cut = position(2, [0, -.3, -.3], [1, 0, .3], [21, 1.46, 0])
  const hidden = position(2, [0, -1, 0], [1, 1, 0], [19, 0, 0])
  for (const frame of [cut, hidden]) {
    const plans = seeds(frame, .001).filter(p => p.kind === (frame === cut ? 'attack' : 'escape'))
    assert.ok(plans.some(p => p.shot.side > 0))
    assert.ok(plans.some(p => p.shot.side < 0))
    if (frame === hidden) assert.ok(plans.some(p => {
      if (!p.shot.side) return false
      const sim = simulate(frame.balls, p.shot, { record: false })
      return sim.events[0]?.kind === 'cushion' && sim.events[1]?.kind === 'cushion' && sim.firstHits[0] === 1
    }))
    const turn = chooseTurn({ frame, difficulty: 'challenge', maxTrials: 32, seed: 2 })
    assert.ok(turn.trials <= 32)
  }
})

test('a scored cut can win the search on position with side off the cushion', () => {
  const frame = position(2, [0, -.72, -.4], [1, .12, .4], [19, 0, 0], [21, 1.4605, 0])
  const turn = chooseTurn({ frame, difficulty: 'challenge', maxTrials: 48, budgetMs: 5000, seed: 2 })
  assert.ok(turn.shot?.side)
  const sim = simulate(frame.balls, turn.shot, { record: false })
  assert.equal(settle(frame, turn.shot, sim).last?.score, 1)
  assert.ok(sim.events.some(e => e.kind === 'cushion' && e.i === 0))
})

test('free ball review checks both edges of every target, including from hand', () => {
  const decide = (frame: Frame) => {
    frame.actions = ['award-free', 'no-free']
    return chooseTurn({ frame, difficulty: 'challenge' }).choice
  }
  const f = position(2, [0, -1, 0], [1, 1, 0], [19, 0, .04])
  assert.equal(decide(f), 'award-free')
  Object.assign(f.balls[2], { x: 1, z: .5, active: true })
  assert.equal(decide(f), 'no-free')
  f.balls[2].active = false
  f.inHand = true
  assert.equal(decide(f), 'no-free')
  for (let i = 16; i <= 21; i++) Object.assign(f.balls[i], { x: .5, z: (i - 18.5) * .055, active: true })
  assert.equal(decide(f), 'award-free')
})
