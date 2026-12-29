import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseWithAgent } from '../src/agent/index.ts'
import type { TurnDecision } from '../src/ai/types.ts'
import { Replay } from '../src/game/replay.ts'
import type { Shot } from '../src/game/types.ts'
import { simulate } from '../src/physics/index.ts'
import { newFrame, settle, validateShot } from '../src/rules/index.ts'
import { validAction, validAim } from '../server/validate.ts'

const shot: Shot = { direction: { x: 1, z: 0 }, power: 0, side: 0, vertical: 0, elevation: 0 }

test('zero-power shot survives rule settlement, wire JSON and replay', () => {
  const frame = newFrame(0, 17)
  const original = structuredClone(frame)
  assert.equal(validateShot(frame, shot), null)
  assert.equal(validAim({ type: 'aim', seq: 0, ...shot }), true)
  const sim = simulate(frame.balls, shot)
  assert.equal(sim.cueStrikes, 1)
  const after = settle(frame, shot, sim, 1)
  assert.equal(after.stats[0].shots, 1)
  const action = { type: 'shot', id: '1'.repeat(32), seq: 0, frame, shot, result: after } as const
  const transmitted = JSON.parse(JSON.stringify(action))
  assert.equal(transmitted.shot.power, 0)
  assert.equal(validAction(frame, transmitted), true)
  const replay = new Replay({ before: frame, shot: transmitted.shot, sim, after, elapsed: 1 })
  replay.at(sim.duration, () => {})
  assert.equal(replay.stroke.shot.power, 0)
  assert.ok(replay.balls.every(ball => Number.isFinite(ball.x) && Number.isFinite(ball.y) && Number.isFinite(ball.z)))
  assert.deepEqual(frame, original)
})

test('a custom player agent can return an explicit zero-power shot', async () => {
  const frame = newFrame(0, 17)
  const fallback: TurnDecision = { shot: { ...shot, power: .5 }, kind: 'attack', shortlist: [], trials: 0, elapsedMs: 0 }
  const result = await chooseWithAgent(frame, fallback, () => ({ shot }), new AbortController().signal)
  assert.equal(result?.source, 'agent')
  assert.equal(result?.decision.shot?.power, 0)
})
