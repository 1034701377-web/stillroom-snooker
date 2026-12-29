import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseTurn, executeCandidate } from '../src/ai/index.ts'
import { approach } from '../src/ai/escapes.ts'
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
    { 0: [-.8, .84], 1: [1.29, .04], 16: [-.738, .811], 17: [-.84, .752], 18: [-.78, .748], 19: [-.95, .818] },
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
