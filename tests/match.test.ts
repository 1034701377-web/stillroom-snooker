import assert from 'node:assert/strict'
import test from 'node:test'
import { FOUL, newFrame, respond } from '../src/rules/index.ts'
import { applyClockTimeout, clockStatus, finishFrame, newMatch } from '../src/game/match.ts'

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

test('a shot clock resets independently from the frame deadline', () => {
  const { format } = newMatch({ bestOf: 1, clock: { frameMs: 600000, shotMs: 15000, onExpiry: 'referee' } })
  assert.equal(clockStatus(format, 23000, 15000).expired, 'shot')
  assert.equal(clockStatus(format, 24000, 1000).shot, 14000)
  assert.equal(clockStatus(format, 600100, 1000).expired, 'frame')
  assert.equal(clockStatus({ bestOf: 7 }, 9999999, 80000).expired, null)
})

test('seconds clocks award time fouls without a phantom stroke, clear the break and respect nominations', () => {
  const format = newMatch({ bestOf: 3, shotClockSeconds: 15, frameClockSeconds: 600 }).format
  assert.throws(() => newMatch({ bestOf: 3, shotClockSeconds: -1 }))
  const f = newFrame(1)
  f.inHand = false
  f.breakPoints = 23
  f.misses = 2
  assert.equal(clockStatus(format, 20000, 14999).shot, 1)
  assert.equal(applyClockTimeout(f, format, 20000, 14999), f)
  const next = applyClockTimeout(f, format, 20000, 15001)
  assert.deepEqual(next.scores, [5, 0])
  assert.equal(next.player, 0)
  assert.equal(next.last?.foulCode, FOUL.TIMEOUT)
  assert.equal(next.stats[1].seconds, 15)
  assert.equal(next.stats[1].foulPoints, 5)
  assert.equal(next.stats[1].shots, 0)
  assert.equal(next.breakPoints, 0)
  assert.equal(next.misses, 0)
  assert.deepEqual(f.scores, [0, 0])
  const colour = applyClockTimeout({ ...f, ballOn: 252, nominatedColour: 7 }, format, 30000, 15000)
  assert.deepEqual(colour.scores, [7, 0])
  assert.equal(colour.ballOn, 2)
  assert.equal(colour.nominatedColour, null)
  assert.equal(applyClockTimeout({ ...f, ballOn: 64 }, format, 30000, 15000).last?.score, -6)
})

test('frame expiry has priority, a tie gets one Black toss and a finished frame stays finished', () => {
  const format = { bestOf: 1, shotClockSeconds: 15, frameClockSeconds: 600 }
  const f = newFrame(0, 17)
  const tied = applyClockTimeout(f, format, 600000, 15000)
  assert.equal(tied.respottedBlack, true)
  assert.equal(tied.balls.filter(b => b.active).length, 2)
  const taken = respond(tied, 'take')
  assert.equal(applyClockTimeout(taken, format, 601000, 0), taken)
  assert.equal(applyClockTimeout(taken, format, 615000, 15000).winner, 0)
  f.scores = [23, 22]
  const done = applyClockTimeout(f, format, 600000, 15000)
  assert.equal(done.winner, 0)
  assert.equal(applyClockTimeout(done, format, 600000, 15000), done)
})

test('duo seats retain independent retry flags and aggregate counters while taking the maximum high break', () => {
  let m = newMatch({ bestOf: 3, duo: { seats: [
    { name: 'A', allowRetry: true }, { name: 'B', allowRetry: false }
  ] } })
  const stats = newFrame().stats
  stats[0].highBreak = 80
  stats[1].attempts = 10
  m = finishFrame(m, 0, stats)
  stats[0].highBreak = 40
  m = finishFrame(m, 1, stats)
  assert.equal(m.stats![0].highBreak, 80)
  assert.equal(m.stats![1].attempts, 20)
  assert.equal(m.stats![0].attempts, 0)
  assert.equal(m.format.duo?.seats[m.breaker].allowRetry, true)
  assert.equal(m.format.duo?.seats[1].name, 'B')
})
