import assert from 'node:assert/strict'
import test from 'node:test'
import { HALF_WIDTH, RADIUS as R } from '../src/game/table.ts'
import { simulate } from '../src/physics/index.ts'

function ball(i: number, x: number, z: number) {
  return { i, n: i, x, y: R, z, r: R, active: true }
}

test('the middle jaws admit the measured cuts at each pace and reject the next wider lines', () => {
  // One red, centre ball, 140 mm apart. Some wider lines can reach a
  // different pocket later, so identify the well that actually took it.
  for (const [power, inside, outside] of [
    [.24, .07, .075], [.27, .0703, .073], [.4, .07, .0703], [.565, .0664, .0683]
  ]) for (const end of [-1, 1]) for (const side of [-1, 1]) for (const dx of [inside, outside]) {
    const pair = [ball(0, 0, end * .34), ball(1, 0, end * .48)]
    const direction = { x: side * dx, z: end * Math.sqrt(1 - dx * dx) }
    const shot = { direction, power, side: 0, vertical: 0, elevation: .03502355 }
    const sim = simulate(pair, shot, { record: false })
    const pot = sim.events.find(e => e.kind === 'pot' && e.i === 1)
    assert.equal(pot?.pocket === (end > 0 ? 4 : 1), dx === inside, `power ${power}, dx ${dx}`)
    assert.equal(sim.balls[0].active, true)
    assert.deepEqual(sim.outOfBounds, [])
  }
})

test('slow and firm square approaches have distinct middle pocket limits', () => {
  for (const [power, inside, outside] of [[.14, .052, .054], [.44, .046, .048]]) {
    for (const end of [-1, 1]) for (const x of [inside, outside]) {
      const cue = ball(0, x, end * (HALF_WIDTH - .31))
      const shot = { direction: { x: 0, z: end }, power, side: 0, vertical: 0, elevation: .0350236 }
      const sim = simulate([cue], shot, { record: false })
      assert.deepEqual(sim.potted, x === inside ? [0] : [], `power ${power}, x ${x}`)
    }
  }
})
