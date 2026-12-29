// Ported regression cases from PCOL Snooker Enhancements' rules-core and
// game-integration suites. Simulated impacts are explicit referee fixtures.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Frame } from '../src/game/frame.ts'
import { finishFrame, newMatch } from '../src/game/match.ts'
import { BAULK, D_RADIUS, POCKETS, RADIUS, SPOTS } from '../src/game/table.ts'
import type { Ball, Shot, Simulation } from '../src/game/types.ts'
import { powerForSpeed, simulate } from '../src/physics/index.ts'
import {
  COLOURS, FOUL, RED, canPlaceCue, concede, directAttack, inspect, newFrame, nominate,
  placeCue, remainingPoints, respond, settle, targets, validateShot
} from '../src/rules/index.ts'
import { snooker, visibility } from '../src/rules/geometry.ts'

const shot: Shot = { direction: { x: 1, z: 0 }, power: .4, side: 0, vertical: 0, elevation: 0 }
const diameter = 2 * RADIUS

function simulation(frame: Frame, override: Partial<Simulation> = {}): Simulation {
  return {
    balls: structuredClone(frame.balls), duration: 0, events: [], frames: [],
    firstHits: [], potted: [], outOfBounds: [], jumpFoul: false, pushedTouching: [],
    cueStrikes: 1, ...override
  }
}

function stroke(frame: Frame, firstHits: number[] = [], potted: number[] = [], extra: Partial<Simulation> = {}) {
  return settle(frame, shot, simulation(frame, { firstHits, potted, ...extra }), 3)
}

function move(balls: Ball[], i: number, x: number, z = 0) {
  Object.assign(balls[i], { x, z, active: true })
}

function layout(ballOn = RED, reds = 1): Frame {
  const f = newFrame(0, 7)
  f.inHand = false
  f.ballOn = ballOn
  for (const b of f.balls) {
    if (b.n === 1) b.active = b.i <= reds
    else if (b.n > 1) {
      b.active = ballOn === COLOURS || (1 << b.n) >= ballOn
      b.x = (b.n - 4) * .16
      b.z = -.55
    }
  }
  move(f.balls, 0, 0)
  if (reds) move(f.balls, 1, 1)
  else if (ballOn !== COLOURS) move(f.balls, 14 + Math.log2(ballOn), 1)
  return f
}

function pot(f: Frame, i: number) {
  const before = f.ballOn === COLOURS ? nominate(f, i) : f
  const after = stroke(before, [i], [i])
  assert.ok(after.last && after.last.score > 0)
  return after
}

test('solo practice keeps the same player, scores the break and respots colours normally', () => {
  const initial = layout(RED, 2)
  const score = (f: Frame, i: number) =>
    settle(f, shot, simulation(f, { firstHits: [i], potted: [i] }), 2, 'practice')
  const red = score(initial, 1)
  assert.equal(red.ballOn, COLOURS)
  const black = score(nominate(red, 21), 21)
  assert.ok(black.balls[21].active)
  assert.equal(black.ballOn, RED)
  assert.equal(black.breakPoints, 8)
  const miss = settle(black, shot, simulation(black, { firstHits: [2] }), 3, 'practice')
  assert.equal(miss.player, 0)
  assert.equal(miss.breakPoints, 0)
  assert.equal(miss.stats[0].highBreak, 8)
  const scratch = settle(miss, shot, simulation(miss, { potted: [0] }), 4, 'practice')
  assert.deepEqual(scratch.scores, [8, 0])
  assert.equal(scratch.stats[0].shots, 4)
  assert.equal(scratch.stats[0].foulPoints, 4)
  assert.equal(scratch.stats[1].shots, 0)
  assert.equal(scratch.last?.score, -4)
  assert.equal(scratch.inHand, true)
  assert.ok(canPlaceCue(scratch, scratch.balls[0]))
  assert.deepEqual(scratch.actions, [])
  assert.equal(scratch.previous, undefined)
  assert.equal(scratch.freeBall, false)
  assert.equal(scratch.player, 0)
  assert.equal(scratch.winner, null)
  assert.deepEqual(initial.scores, [0, 0])
})

test('solo practice continues past a winning lead and cannot lose on three misses or tie on Black', () => {
  let f = layout(1 << 7, 0)
  f.scores = [70, 0]
  f = settle(f, shot, simulation(f, { firstHits: [21] }), 1, 'practice')
  assert.equal(f.winner, null)
  const complete = settle(f, shot, simulation(f, { firstHits: [21], potted: [21] }), 1, 'practice')
  assert.equal(complete.winner, 0)
  assert.equal(complete.scores[0], 77)
  assert.equal(complete.ballOn, 0)
  assert.equal(f.balls[21].active, true, 'final shot is reversible')
  const last = layout(1 << 7, 0)
  const foul = settle(last, shot, simulation(last), 1, 'practice')
  assert.equal(foul.winner, 0)
  assert.equal(foul.respottedBlack, false)
  assert.deepEqual(foul.actions, [])
  let reds = newFrame()
  for (let i = 0; i < 4; i++) {
    reds = settle(reds, shot, simulation(reds), 2, 'practice')
    assert.equal(reds.winner, null)
    assert.equal(reds.player, 0)
    assert.deepEqual(reds.actions, [])
  }
  assert.equal(reds.stats[0].foulPoints, 16)
})

test('opening state, D placement and the public stroke gate preserve the caller state', () => {
  const f = newFrame(1, 123)
  assert.equal(f.player, 1)
  assert.equal(f.balls.length, 22)
  assert.equal(targets(f).length, 15)
  assert.equal(inspect(f).remaining, 147)
  assert.equal(validateShot(f, shot), null)
  const start = structuredClone(f)
  const valid = { x: BAULK - D_RADIUS, z: 0 }
  for (const point of [SPOTS[4], { x: BAULK + .001, z: .1 },
    { x: valid.x - 1e-5, z: 0 }, { x: NaN, z: 0 }]) {
    assert.equal(canPlaceCue(f, point), false)
    assert.equal(placeCue(f, point), f)
  }
  const placed = placeCue(f, valid)
  assert.equal(placed.balls[0].x, valid.x)
  assert.equal(placed.inHand, true)
  const safe = stroke(placed, [1])
  assert.equal(safe.inHand, false)
  assert.equal(safe.player, 0)
  assert.equal(placeCue(safe, valid), safe)
  assert.deepEqual(f, start)
  assert.equal(concede(f), f)
  for (const bad of [{ power: -.001 }, { power: NaN }, { side: Infinity }, { vertical: -1.1 }, { elevation: -1 },
    { direction: { x: 0, z: 0 } }]) assert.ok(validateShot(f, { ...shot, ...bad }))
})

for (const free of [false, true]) {
  const maximum = free ? 155 : 147
  test('full ' + maximum + ' clearance, last optional colour, final black and visit counters', () => {
    let f = newFrame(1, 0)
    f.freeBall = free
    if (free) {
      assert.equal(remainingPoints(f), 155)
      assert.ok(validateShot(f, shot))
      assert.equal(nominate(f, 1), f)
      assert.equal(remainingPoints(nominate(f, null)), 147)
      f = pot(nominate(f, 21), 21)
      assert.equal(f.balls[21].active, true)
      assert.equal(f.breakPoints, 1)
      f = pot(f, 21)
    }
    for (let i = 1; i <= 15; i++) {
      assert.equal(f.ballOn, RED)
      f = pot(f, i)
      assert.equal(f.ballOn, COLOURS)
      assert.equal(f.balls[i].active, false)
      assert.equal(remainingPoints(f), (15 - i) * 8 + 34)
      assert.equal(targets(f).length, 6)
      f = pot(f, 21)
      assert.ok(f.balls[21].active)
      assert.equal(f.winner, null)
      if (i === 7) assert.equal(f.stats[1].fifties, 1)
    }
    for (let i = 16; i <= 21; i++) {
      assert.equal(f.ballOn, 1 << (i - 14))
      assert.equal(f.winner, null)
      assert.deepEqual(targets(f).map(b => b.i), [i])
      f = pot(f, i)
      assert.equal(f.balls[i].active, false)
    }
    assert.deepEqual(f.scores, [0, maximum])
    assert.equal(f.player, 1)
    assert.equal(f.winner, 1)
    assert.equal(f.ballOn, 0)
    assert.equal(f.stats[1].shots, free ? 38 : 36)
    assert.equal(f.stats[1].seconds, 3 * f.stats[1].shots)
    assert.equal(f.stats[1].highBreak, maximum)
    assert.equal(f.stats[1].fifties, 0)
    assert.equal(f.stats[1].centuries, 1)
    assert.equal(remainingPoints(f), 0)
    assert.equal(stroke(f, [21], [21]), f)
  })
}

test('colour is fixed by aim before impact, or explicitly declared if obstructed, tangent or tied', () => {
  const f = layout(COLOURS, 0)
  move(f.balls, 19, .6)
  move(f.balls, 21, 1)
  assert.equal(inspect(f, shot.direction).inferredColour, 5)
  assert.equal(stroke(f).last?.score, -5)
  assert.equal(stroke(f, [21], [21]).last?.score, -7)
  assert.equal(stroke(nominate(f, 21), [21], [21]).last?.score, 7)
  assert.equal(nominate(nominate(f, 21), null).nominatedColour, null)
  move(f.balls, 1, .3)
  assert.ok(inspect(f, shot.direction).needsColour)
  assert.equal(stroke(f, [19], [19]), f)
  f.balls[1].active = f.balls[21].active = false
  move(f.balls, 19, .6, diameter)
  assert.ok(validateShot(f, shot))
  move(f.balls, 19, .6, diameter - 1e-6)
  assert.equal(validateShot(f, shot), null)
  move(f.balls, 19, .6, .03)
  move(f.balls, 21, .6, -.03)
  assert.ok(validateShot(f, shot))
  assert.equal(stroke(nominate(f, 19), [19, 21]).last?.score, -7)
})

test('multiple reds score, simultaneous red and colour is a foul but no miss', () => {
  const f = newFrame()
  assert.equal(stroke(f, [1, 2], [1, 2]).last?.score, 2)
  const illegal = stroke(f, [1, 21], [1, 21])
  assert.equal(illegal.last?.score, -7)
  assert.equal(illegal.last?.miss, false)
  assert.ok(illegal.balls[21].active)
  assert.equal(illegal.balls[1].active, false)
  assert.deepEqual(illegal.actions, ['play-on', 'play-again'])
})

test('combined offences give only the highest penalty, leave reds down and return colours', () => {
  const f = layout()
  const sim = simulation(f, {
    firstHits: [19], potted: [1, 0, 20], outOfBounds: [21], jumpFoul: true, cueStrikes: 2
  })
  const before = structuredClone({ f, sim })
  const after = settle(f, shot, sim)
  assert.deepEqual({ f, sim }, before)
  assert.deepEqual(after.scores, [0, 7])
  assert.equal(after.last?.foulCode, FOUL.FIRST_HIT | FOUL.POTTING | FOUL.OFF_TABLE |
    FOUL.CUE_POTTED | FOUL.JUMP | FOUL.DOUBLE_HIT)
  assert.equal(after.stats[0].foulPoints, 7)
  assert.equal(after.stats[1].foulPoints, 0)
  assert.equal(after.balls[1].active, false)
  assert.ok(after.balls[20].active && after.balls[21].active)
  assert.equal(after.ballOn, 4)
  assert.ok(after.inHand)
  assert.ok(canPlaceCue(after, after.balls[0]))
  assert.ok(validateShot(after, shot))
  assert.equal(stroke(after), after)
})

test('takeover, play again and replacement isolate hand placement, scores and visits', () => {
  const f = placeCue(newFrame(), { x: BAULK - .14, z: .13 })
  const after = stroke(f, [], [0])
  assert.ok(after.actions.includes('replace'))
  const viewed = placeCue(after, { x: BAULK - .08, z: -.08 })
  const next = respond(viewed, 'play-on')
  assert.equal(next.player, 1)
  assert.equal(next.inHand, true)
  assert.deepEqual(next.balls[0], viewed.balls[0])
  const again = respond(viewed, 'play-again')
  assert.equal(again.player, 0)
  assert.equal(again.inHand, true)
  assert.deepEqual(again.balls[0], after.balls[0])
  const restored = respond(viewed, 'replace')
  assert.equal(restored.player, 0)
  assert.equal(restored.inHand, false)
  assert.deepEqual(restored.balls, f.balls)
  for (const decision of [next, again, restored]) {
    assert.deepEqual(decision.scores, [0, 4])
    assert.equal(decision.stats[0].shots, 1)
    assert.equal(decision.previous, undefined)
    assert.equal(respond(decision, 'replace'), decision)
  }
})

test('a warned third miss from an actually replaced full-ball layout awards the frame regardless of score', () => {
  for (const scores of [[20, 0], [0, 31]] as [number, number][]) {
    let f = layout()
    f.scores = scores
    for (let n = 1; n <= 2; n++) {
      f = stroke(f)
      assert.equal(f.last?.fullBall, true)
      assert.equal(f.previous?.previous, undefined)
      assert.deepEqual(JSON.parse(JSON.stringify(f)), f)
      f = respond(f, 'replace')
      assert.equal(f.misses, n)
      assert.equal(f.winner, null)
    }
    const otherChoice = respond(stroke(f, [1], [20]), 'play-again')
    assert.equal(otherChoice.misses, 0)
    assert.equal(otherChoice.winner, null)
    assert.equal(otherChoice.last?.miss, false)
    f = stroke(f)
    assert.equal(f.winner, 1)
    assert.equal(f.last?.miss, true)
    assert.deepEqual(f.scores, [scores[0], scores[1] + 12])
    assert.deepEqual(f.actions, [])
  }
  const once = respond(stroke(layout()), 'replace')
  assert.equal(respond(stroke(once), 'play-again').misses, 0)
})

test('free ball tests both edges, miss tests any visible part, warning tests centre contact', () => {
  const f = layout()
  assert.equal(visibility(f.balls, RED, null), 'full')
  move(f.balls, 21, .5, .045)
  assert.equal(snooker(f.balls, RED).snookered, true)
  assert.equal(visibility(f.balls, RED, null), 'thin')
  const thin = stroke(f)
  assert.equal(thin.freeBall, true)
  assert.equal(thin.last?.miss, true)
  assert.equal(respond(thin, 'replace').misses, 0)
  move(f.balls, 21, .5, .0266)
  assert.equal(visibility(f.balls, RED, null), 'thin')
  move(f.balls, 21, .5)
  const hidden = stroke(f)
  assert.equal(visibility(f.balls, RED, null), 'review')
  assert.equal(hidden.last?.miss, false)
  assert.deepEqual(hidden.actions, ['play-on', 'play-again', 'call-miss', 'no-miss'])
  const waived = respond(hidden, 'no-miss')
  assert.deepEqual(waived.actions, ['play-on', 'play-again'])
  assert.equal(waived.player, hidden.player)
  assert.equal(waived.freeBall, true)
  assert.equal(waived.last?.miss, false)
  assert.equal(respond(waived, 'call-miss'), waived)
  assert.equal(respond(waived, 'play-again').player, 0)
  const called = respond(hidden, 'call-miss')
  assert.equal(called.player, 0)
  assert.equal(called.misses, 0)
  assert.equal(called.last?.miss, true)
  move(f.balls, 2, .7, .6)
  assert.equal(snooker(f.balls, RED).snookered, false)
  move(f.balls, 21, 1.2)
  assert.equal(snooker(f.balls, RED).snookered, false)
})

test('snookers before OR after penalties remove the ordinary miss option', () => {
  const f = layout(1 << 4, 0)
  f.scores = [57, 32]
  const foul = stroke(f, [20])
  assert.deepEqual(foul.scores, [57, 38])
  assert.deepEqual(foul.actions, ['play-on', 'play-again'])
  assert.equal(respond(foul, 'replace'), foul)
  const finalRed = layout()
  finalRed.scores = [0, 32]
  assert.deepEqual(stroke(finalRed).actions, ['play-on', 'play-again'])
  finalRed.scores = [0, 31]
  assert.ok(stroke(finalRed).actions.includes('replace'))
})

test('an uncertain snooker across the D is decided before computing a score-dependent miss', () => {
  const f = layout()
  f.scores = [0, 32]
  const balls = structuredClone(f.balls)
  for (let i = 16; i <= 21; i++) move(balls, i, .5, (i - 18.5) * .055)
  const pending = stroke(f, [], [0], { balls })
  assert.deepEqual(pending.actions, ['award-free', 'no-free'])
  assert.equal(inspect(pending).canConcede, false)
  const denied = respond(pending, 'no-free')
  assert.deepEqual(denied.actions, ['play-on', 'play-again'])
  const awarded = respond(pending, 'award-free')
  assert.equal(awarded.freeBall, true)
  assert.equal(remainingPoints(awarded), 43)
  assert.equal(awarded.last?.miss, true)
  assert.ok(awarded.actions.includes('replace'))
  assert.equal(respond(awarded, 'play-again').freeBall, false)
  const taking = respond(awarded, 'play-on')
  assert.ok(validateShot(taking, shot))
  assert.equal(validateShot(nominate(taking, null), shot), null)
  assert.deepEqual(targets(nominate(taking, 21)).map(b => b.i), [21])
})

test('touching tolerance, playing away, push strokes and cue-tip repeats are distinct', () => {
  const f = layout(RED, 2)
  move(f.balls, 1, -diameter - .000201)
  assert.deepEqual(inspect(f).touching, [])
  move(f.balls, 1, -diameter - .000188)
  assert.deepEqual(inspect(f).touching, [1])
  assert.equal(stroke(f).last?.score, 0)
  assert.equal(stroke(f, [21], [2]).last?.score, 1)
  assert.equal(stroke(f, [21], [21]).last?.score, -7)
  assert.equal(stroke(f, [1], [], { pushedTouching: [1] }).last?.foulCode, FOUL.PUSH)
  assert.equal(stroke(f, [], [], { cueStrikes: 2 }).last?.foulCode, FOUL.DOUBLE_HIT)
  move(f.balls, 21, 0, diameter)
  assert.equal(stroke(f, [1], [], { pushedTouching: [1, 21] }).last?.score, -7)
  move(f.balls, 1, -.2)
  assert.equal(stroke(f).last?.score, -4)
  f.ballOn = COLOURS
  move(f.balls, 19, .6)
  assert.equal(inspect(f, shot.direction).needsColour, true)
  assert.equal(stroke(nominate(f, 21)).last?.score, 0)
  assert.equal(stroke(nominate(f, 19)).last?.score, -5)
})

test('free red has red value, can cannon another red in, and must be contacted first', () => {
  const f = nominate({ ...layout(), freeBall: true }, 21)
  const both = stroke(f, [1, 21], [1, 21])
  assert.equal(both.last?.score, 2)
  assert.equal(both.balls[1].active, false)
  assert.equal(both.balls[21].active, true)
  assert.equal(both.ballOn, COLOURS)
  assert.equal(stroke(f, [21], [1]).last?.score, 1)
  assert.equal(stroke(f, [1], [1]).last?.score, -4)
  const off = stroke(f, [21], [], { outOfBounds: [21] })
  assert.equal(off.last?.score, -4)
  assert.ok(off.balls[21].active)
  move(f.balls, 1, -diameter)
  assert.equal(stroke(f).last?.score, -4)
  move(f.balls, 21, 0, diameter)
  assert.equal(stroke(f, [19], [1]).last?.score, 1)
})

test('a free colour scores only once, advancement depends on the real ball on', () => {
  const f = nominate({ ...layout(4, 0), freeBall: true }, 21)
  assert.equal(remainingPoints(f), 29)
  for (const potted of [[16], [16, 21], [21]]) {
    const settled = stroke(f, [21], potted)
    assert.equal(settled.last?.score, 2)
    assert.equal(settled.ballOn, potted.includes(16) ? 8 : 4)
    assert.equal(settled.balls[16].active, !potted.includes(16))
    assert.equal(settled.balls[21].active, true)
  }
  const illegal = stroke(f, [21], [16, 0])
  assert.equal(illegal.last?.score, -4)
  assert.equal(illegal.ballOn, 4)
  assert.ok(illegal.balls[16].active)
})

test('free-ball safety checks nearest blockers on each edge, all reds and the final two colours', () => {
  const f = nominate({ ...layout(), freeBall: true }, 21)
  move(f.balls, 21, .6, -.05)
  move(f.balls, 20, .4, .05)
  move(f.balls, 18, .7, .06)
  assert.deepEqual(snooker(f.balls, RED).effective.sort(), [20, 21])
  assert.equal(stroke(f, [21]).last?.foulCode, FOUL.FREE_BALL_SNOOKER)
  move(f.balls, 20, .4)
  move(f.balls, 21, .7)
  assert.deepEqual(snooker(f.balls, RED).effective, [20])
  assert.equal(stroke(f, [21]).last?.foulCode, 0)
  move(f.balls, 20, 0, .5)
  move(f.balls, 2, 0, .8)
  assert.deepEqual(snooker(f.balls, RED).effective, [])
  assert.equal(stroke(f, [21]).last?.foulCode, 0)
  const lastTwo = nominate({ ...layout(64, 0), freeBall: true }, 21)
  move(lastTwo.balls, 21, .5)
  assert.equal(stroke(lastTwo, [21]).last?.score, 0)
})

test('colour spotting uses own spots first, then the highest vacant spot', () => {
  const f = newFrame()
  move(f.balls, 1, SPOTS[6].x)
  move(f.balls, 19, .15, .35)
  move(f.balls, 20, .6, -.3)
  move(f.balls, 21, 1.2, .3)
  const final = stroke(f, [1], [20, 21])
  assert.equal(final.balls[21].x, SPOTS[7].x)
  assert.equal(final.balls[20].x, SPOTS[5].x)
  assert.equal(final.balls[20].z, SPOTS[5].z)
})

test('with all spots occupied, pink goes towards Black first and only then towards baulk', () => {
  const f = newFrame()
  f.ballOn = COLOURS
  for (const b of f.balls) if (b.n === 1) b.active = false
  move(f.balls, 20, .6, -.3)
  move(f.balls, 1, SPOTS[6].x + .025)
  const gap = diameter + .00002
  const top = pot(f, 20)
  assert.ok(Math.abs(top.balls[20].x - (f.balls[1].x + gap)) < 1e-9)
  for (let j = 0; j < 8; j++) move(f.balls, j + 1, SPOTS[6].x + j * .07)
  for (let j = 0; j < 4; j++) move(f.balls, j + 9, 1.534 + j * .07)
  const baulk = pot(f, 20)
  assert.ok(Math.abs(baulk.balls[20].x - (SPOTS[6].x - gap)) < 1e-9)
  assert.equal(baulk.balls[20].z, 0)
})

test('one over allows concession at handover, seventeen over ends a broken visit', () => {
  const f = layout()
  f.scores = [35, 0]
  assert.equal(inspect(stroke(f, [1])).canConcede, false)
  f.scores[0] = 36
  const trailing = stroke(f, [1])
  assert.equal(inspect(trailing).canConcede, true)
  assert.equal(concede(trailing).winner, 0)
  assert.deepEqual(concede(trailing).scores, [36, 0])
  f.scores[0] = 51
  assert.equal(stroke(f, [1]).winner, null)
  f.scores[0] = 52
  assert.equal(stroke(f, [1]).winner, 0)
  const extending = pot(f, 1)
  assert.equal(extending.winner, null)
  assert.equal(stroke(nominate(extending, 21), [21]).winner, 0)
  f.scores[0] = 56
  const foul = stroke(f)
  assert.equal(foul.winner, null)
  assert.ok(inspect(foul).canConcede)
  assert.equal(respond(foul, 'play-on').winner, 0)
  assert.equal(respond(foul, 'play-again').winner, null)
  const low = layout(COLOURS, 0)
  low.scores = [0, 46]
  assert.equal(pot(low, 16).winner, 1)
})

test('an eight-point lead on the final Black respects the leading player’s ongoing visit', () => {
  const f = layout(64, 0)
  f.scores = [2, 0]
  const black = pot(f, 20)
  assert.equal(black.winner, null)
  assert.equal(black.ballOn, 128)
  assert.equal(stroke(black, [21]).winner, 0)
  assert.equal(pot(black, 21).winner, 0)
  f.scores = [0, 14]
  assert.equal(pot(f, 20).winner, 1)
  f.scores = [0, 13]
  assert.equal(pot(f, 20).winner, null)
})

test('final black fouls end the frame immediately or tie the scores for a new Black draw', () => {
  const f = layout(128, 0)
  f.scores = [40, 35]
  const lost = stroke(f, [21], [0, 21])
  assert.deepEqual(lost.scores, [40, 42])
  assert.equal(lost.winner, 1)
  assert.deepEqual(lost.actions, [])
  f.scores = [42, 35]
  const tie = stroke(f, [], [0])
  assert.deepEqual(tie.scores, [42, 42])
  assert.deepEqual(tie.actions, ['take', 'pass'])
  assert.equal(tie.breakPoints, 0)
  assert.equal(tie.inHand, true)
  assert.equal(tie.balls[21].x, SPOTS[7].x)
  assert.ok(tie.respottedBlack)
  assert.equal(tie.player, 1)
  const take = respond(tie, 'take')
  assert.equal(take.player, 1)
  assert.equal(stroke(take).winner, 0)
  const pass = respond(tie, 'pass')
  assert.equal(pass.player, 0)
  const safety = stroke(pass, [21])
  assert.equal(safety.winner, null)
  assert.equal(pot(safety, 21).winner, 1)
  f.seed = 8
  f.scores = [35, 42]
  const tiedPot = pot(f, 21)
  assert.equal(tiedPot.player, 0)
  assert.equal(tiedPot.breakPoints, 0)
  assert.equal(tiedPot.stats[0].highBreak, 7)
  assert.equal(tiedPot.balls[21].active, true)
})

test('direct and long pot figures only count identified attacks, with success on a legal pot', () => {
  const f = layout()
  const direction = { ...POCKETS[5] }
  move(f.balls, 0, -direction.x * .45, -direction.z * .45)
  move(f.balls, 1, direction.x * .4, direction.z * .4)
  const attack = { ...shot, direction }
  const route = directAttack(f, attack)
  assert.equal(route?.targetIndex, 1)
  assert.equal(route?.pocketIndex, 5)
  assert.equal(route?.long, true)
  assert.equal(directAttack(f, { ...attack, power: .08 }), null)
  for (const scratch of [false, true]) {
    const sim = simulation(f, { firstHits: [1], potted: scratch ? [1, 0] : [1] })
    const stats = settle(f, attack, sim, 2.5).stats[0]
    assert.equal(stats.seconds, 2.5)
    assert.equal(stats.attempts, 1)
    assert.equal(stats.longAttempts, 1)
    assert.equal(stats.pots, scratch ? 0 : 1)
    assert.equal(stats.longPots, stats.pots)
  }
})

test('recorded and trial simulations both pot the last red into the middle and allow a colour', () => {
  const f = layout()
  move(f.balls, 0, 0, -.35)
  move(f.balls, 1, 0, .36)
  const hit = { ...shot, power: powerForSpeed(1.2), direction: { x: 0, z: 1 } }
  const live = simulate(f.balls, hit)
  const trial = simulate(f.balls, hit, { record: false })
  assert.deepEqual(live.firstHits, [1])
  assert.deepEqual(live.potted, [1])
  const settled = settle(f, hit, live)
  assert.deepEqual(settle(f, hit, trial), {
    ...settled, balls: settled.balls.map(({ qx, qy, qz, qw, ...b }) => b)
  })
  assert.equal(settled.stats[0].pots, 1)
  assert.equal(settled.stats[0].attempts, 1)
  assert.equal(settled.ballOn, COLOURS)
  assert.equal(settled.scores[0], 1)
  assert.equal(remainingPoints(settled), 34)
})

test('best of three alternates breakers, clears frame data and finishes on two wins', () => {
  let match = newMatch({ bestOf: 3 })
  for (const winner of [0, 1, 1] as const) {
    let f = newFrame(match.breaker, 9)
    assert.deepEqual(f.scores, [0, 0])
    assert.equal(f.stats[f.player].shots, 0)
    if (f.player !== winner) f = stroke(f, [1])
    for (let i = 1; i <= 15; i++) f = pot(pot(f, i), 21)
    for (let i = 16; i <= 21; i++) f = pot(f, i)
    assert.equal(f.winner, winner)
    match = finishFrame(match, f.winner)
    assert.equal(match.breaker, (match.wins[0] + match.wins[1]) % 2)
  }
  assert.deepEqual(match.wins, [1, 2])
  assert.equal(match.winner, 1)
})
