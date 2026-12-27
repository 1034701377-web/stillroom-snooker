import assert from 'node:assert/strict'
import test from 'node:test'
import { clockStatus, finishFrame, newMatch } from '../src/game/match.ts'

test('each supported format alternates the break through a deciding frame', () => {
  for (let bestOf = 1; bestOf <= 35; bestOf += 2) {
    let match = newMatch({ bestOf }, 1)
    for (let i = 0; i < bestOf; i++) {
      assert.equal(match.winner, null)
      assert.equal(match.breaker, 1 - i % 2)
      match = finishFrame(match, i % 2 ? 0 : 1)
    }
    assert.equal(match.winner, 1)
    assert.equal(match.wins[1], (bestOf + 1) / 2)
    assert.equal(finishFrame(match, 0), match)
  }
  for (const bestOf of [0, 2, 37, 0.5, NaN]) assert.throws(() => newMatch({ bestOf }))
})

test('a future shot clock resets independently from the frame deadline', () => {
  const { format } = newMatch({ bestOf: 1, clock: { frameMs: 600000, shotMs: 15000, onExpiry: 'referee' } })
  assert.equal(clockStatus(format, 23000, 15000).expired, 'shot')
  assert.equal(clockStatus(format, 24000, 1000).shot, 14000)
  assert.equal(clockStatus(format, 600100, 1000).expired, 'frame')
  assert.equal(clockStatus({ bestOf: 7 }, 9999999, 80000).expired, null)
})
