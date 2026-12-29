import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseTurn, executeCandidate } from '../src/ai/index.ts'
import { approach } from '../src/ai/escapes.ts'
import { baulkOptions, returnPace } from '../src/ai/safety.ts'
import { layout, options } from '../src/ai/geometry.ts'
import { BAULK, HALF_WIDTH } from '../src/game/table.ts'
import { snooker } from '../src/rules/geometry.ts'
import { simulate, type CueContact } from '../src/physics/index.ts'
import { newFrame, settle, validateShot } from '../src/rules/index.ts'
import { FOUL } from '../src/rules/stroke.ts'

type Layout = Record<number, [number, number] | null>
function position(layout: Layout, keepRack = false) {
  const frame = newFrame(1, 1872)
  frame.inHand = false
  frame.scores = [6, 4]
  for (const b of frame.balls) {
    const p = layout[b.i]
    if (keepRack && p === undefined) continue
    b.active = !!p
    if (p) [b.x, b.z] = p
  }
  return frame
}

const challenge = { seed: 487, budgetMs: 15_000, maxTrials: 96, difficulty: 'challenge' as const }

test('multi-cushion escapes handle a narrow gap, a rail and a triangle on both sides of the table', () => {
  const drills: Layout[] = [
    { 0: [-.82, .18], 1: [1.32, -.12], 16: [-.76, .17], 17: [-.82, .24], 18: [-.88, .18], 19: [.39, -.65] },
    { 0: [.832, .195], 1: [-1.341, -.218], 16: [.776, .18], 17: [.833, .258], 18: [.89, .2], 19: [-.373, -.641] },
    // Keep the near cluster 22.75 mm off the long cushion. Another 7 mm
    // opens up a legitimate one-cushion route through the same cluster.
    { 0: [-.8, HALF_WIDTH - .049], 1: [1.29, .04], 16: [-.738, HALF_WIDTH - .078],
      17: [-.84, HALF_WIDTH - .137], 18: [-.78, HALF_WIDTH - .141], 19: [-.95, HALF_WIDTH - .071] },
    { 0: [.8, -.18], 1: [-.79, .6], 16: [.72, -.14], 17: [.775, -.25], 18: [.87, -.18], 19: [.9, .4] }
  ]
  for (const drill of drills) for (const sign of [1, -1]) {
    const frame = position(drill)
    for (const b of frame.balls) b.z *= sign
    const before = structuredClone(frame)
    const request = { ...challenge, frame }
    const turn = chooseTurn(request)
    assert.deepEqual(frame, before)
    assert.ok(turn.shot && turn.trials <= request.maxTrials)
    assert.equal(turn.kind, 'escape')
    assert.ok(turn.shortlist.every(c => !c.predicted.foulCode))
    const best = turn.shortlist[0]
    assert.deepEqual(turn.shot, executeCandidate(request, best))
    const contacts: CueContact[] = []
    const sim = simulate(frame.balls, turn.shot, { record: false, contacts })
    assert.equal(settle(frame, turn.shot, sim).last?.foulCode, 0)
    assert.ok(contacts.filter(c => c.kind === 'cushion').length >= 2)
    assert.equal(contacts.at(-1)?.kind, 'ball')
    assert.deepEqual(sim.firstHits, [1])
  }
})

test('a candidate out of a three-ball trap must survive cue clearance and the full collision solver', () => {
  const frame = position({ 0: [.794, .188], 1: [-1.498, .049], 16: [.74, .182],
    17: [.797, .249], 18: [.849, .188], 19: [-.413, -.637] })
  assert.ok(snooker(frame.balls, frame.ballOn, frame.balls[0]).snookered)
  const decision = chooseTurn({ ...challenge, frame })
  const best = decision.shortlist[0]
  assert.equal(best.predicted.foulCode, 0)
  assert.ok(decision.shot && decision.trials <= challenge.maxTrials)
  // Test the chosen line before injecting the player's execution errors.
  const contacts: CueContact[] = []
  const sim = simulate(frame.balls, best.shot, { contacts, record: false })
  assert.equal(settle(frame, best.shot, sim).last!.foulCode, 0)
  assert.deepEqual(sim.firstHits, [1])
  assert.ok(contacts.filter(c => c.kind === 'cushion').length >= 2)
})

test('a boxed-in player attempts a stroke, with the normal foul and referee response', () => {
  const frame = position({ 0: [.08, 0], 1: [1.05, -.22], 16: [.14, 0], 17: [.02, 0],
    18: [.08, .06], 19: [.08, -.06] })
  const turn = chooseTurn({ ...challenge, frame })
  assert.ok(turn.shot && turn.trials > 0 && turn.trials <= challenge.maxTrials)
  assert.equal(validateShot(frame, turn.shot), null)
  assert.ok(turn.shortlist.every(t => t.predicted.foulCode && t.predicted.score < 0))
  const after = settle(frame, turn.shot, simulate(frame.balls, turn.shot, { record: false }))
  assert.ok(after.last!.foulCode & FOUL.FIRST_HIT)
  assert.ok(after.scores[0] >= frame.scores[0] + 4)
  assert.ok(after.actions.includes('play-on'))
})

test('escape correction stops at the first blocker, even when the white later crosses the target', () => {
  const contacts: CueContact[] = [{ x: .2, z: .2, kind: 'ball' }]
  const target = { x: 1, z: .2 }
  const line = approach({ x: 0, z: 0 }, target, contacts, target)
  assert.equal(line.gap, .8)
  assert.equal(line.rails, 0)
  assert.equal(line.correction, 0)
})

test('the delivered safety returns to baulk with cover when the reds are held at the other end', () => {
  const positions: Layout[] = [
    { 0: [-1.69, .1295], 4: null },
    { 0: [-1.3, .1295], 1: null, 5: null, 9: null, 13: null },
    { 0: [-.91, .3145], 6: null, 10: null },
    { 0: [-1.69, .6845], 12: null }
  ]
  // Test the same signed delivery error from opposite sides. A small
  // error can graze a different baulk colour, even on a sound plan.
  let totalCovers = 0
  for (const difficulty of ['matched', 'challenge'] as const) {
    let planned = 0, returns = 0, covers = 0
    for (const drill of positions) for (const sign of [1, -1]) {
      const frame = position(drill, true)
      for (const b of frame.balls) b.z *= sign
      const request = { ...challenge, difficulty, frame }
      const decision = chooseTurn(request)
      assert.ok(decision.shot && decision.trials <= challenge.maxTrials)
      const best = decision.shortlist[0]
      assert.deepEqual(decision.shot, executeCandidate(request, best))
      const path = simulate(frame.balls, best.shot, { record: false })
      const nominal = settle(frame, best.shot, path)
      if (nominal.last!.score === 0 && path.balls[0].x < BAULK && snooker(nominal.balls, nominal.ballOn).snookered) planned++
      const sim = simulate(frame.balls, decision.shot, { record: false })
      const next = settle(frame, decision.shot, sim)
      assert.equal(next.last!.foulCode, 0)
      if (next.last!.score || sim.balls[0].x >= BAULK) continue
      assert.ok(sim.events.some(e => e.kind === 'cushion' && e.i === 0))
      assert.ok(layout(next).quality < .2)
      returns++
      if (snooker(next.balls, next.ballOn).snookered) covers++
    }
    assert.ok(planned >= 4, `${difficulty} should find cover on at least half the layouts`)
    assert.ok(returns >= 6, `${difficulty} should return to baulk on three out of four shots`)
    assert.ok(covers * 2 >= returns, `${difficulty} should convert at least half the returns to snookers`)
    totalCovers += covers
  }
  assert.ok(totalCovers >= 8, 'at least half of all delivered strokes should return with cover')
})

test('a return line cannot supplant an open red, or infer pace from different contacts', () => {
  const frame = position({ 0: [0, .31], 1: [0, -.21], 16: [-1.04, -.29], 17: [-1.04, .29],
    18: [-1.04, 0], 20: [.86, 0], 21: [1.42, 0] })
  const decision = chooseTurn({ ...challenge, frame })
  assert.ok(decision.shot)
  assert.equal(settle(frame, decision.shot, simulate(frame.balls, decision.shot, { record: false })).last!.score, 1)
  const rack = position({ 0: [-1.3, .1295], 2: null }, true)
  const on = options(rack)
  assert.equal(baulkOptions({ ...rack, inHand: true }, on, []).length, 0)
  assert.equal(baulkOptions({ ...rack, freeBall: true }, on, []).length, 0)
  const lanes = baulkOptions(rack, on, [])
  assert.ok(lanes.length > 2)
  const plan = lanes[0]
  const candidate = { ...decision.shortlist[0], ...plan, predicted: { ...decision.shortlist[0].predicted,
    score: 0, firstHits: [plan.target], cue: { x: .25, z: .42 } } }
  const lines = new Map()
  assert.equal(returnPace(lines, candidate), undefined)
  const stronger = { ...candidate, shot: { ...candidate.shot, power: candidate.shot.power + .05 },
    predicted: { ...candidate.predicted, cue: { x: -.63, z: .31 } } }
  assert.equal(returnPace(lines, { ...stronger, predicted: { ...stronger.predicted, firstHits: [0] } }), undefined)
  assert.equal(returnPace(lines, { ...stronger, shot: { ...stronger.shot, direction: lanes[1].shot.direction } }), undefined)
  assert.equal(returnPace(lines, { ...stronger, shot: { ...stronger.shot, vertical: .32 } }), undefined)
  const other = stronger.target === 1 ? 2 : 1
  assert.equal(returnPace(lines, { ...stronger, target: other,
    predicted: { ...stronger.predicted, firstHits: [other] } }), undefined)
  const refined = returnPace(lines, stronger)
  assert.ok(refined && refined.shot.power > stronger.shot.power && refined.shot.power <= .79)

  lines.clear()
  const home = { ...candidate.predicted, cue: { x: BAULK - .3, z: .14 } }
  assert.equal(returnPace(lines, { ...candidate, predicted: home }), undefined)
  const window = returnPace(lines, { ...stronger, predicted: { ...home, cue: { x: BAULK - .1, z: .12 } } })
  assert.equal(window?.shot.power, (candidate.shot.power + stronger.shot.power) / 2)
})
