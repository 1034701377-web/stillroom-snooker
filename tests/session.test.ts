import assert from 'node:assert/strict'
import test from 'node:test'
import { practiceLink } from '../src/app/practiceLink.ts'
import { DecisionClock } from '../src/game/clock.ts'
import { newMatch } from '../src/game/match.ts'
import { LayoutEditor } from '../src/game/practice.ts'
import { localFormat, openingShot, playShot, receiveShot, retryAllowed, ruleOnJump } from '../src/game/session.ts'
import { COLOURS, RED, inspect, newFrame, nominate } from '../src/rules/index.ts'

test('practice bypasses match limits and only the striking seat can enable a duo retry', () => {
  const options = { bestOf: 35, clock: 15 }
  const frame = newFrame(0, 971)
  const duo = { seats: [{ name: 'A', allowRetry: true }, { name: 'B' }] } as const
  const match = newMatch(localFormat('duo', options, { seats: [...duo.seats] }))
  assert.equal(match.format.shotClockSeconds, 15)
  assert.equal(match.format.bestOf, 35)
  assert.deepEqual(localFormat('practice', options), { bestOf: 1 })
  assert.deepEqual(localFormat('free', options), { bestOf: 1 })
  assert.deepEqual(localFormat('single', { ...options, clock: 600 }), { bestOf: 35, frameClockSeconds: 600 })
  assert.equal(retryAllowed('duo', match, frame), true)
  assert.equal(retryAllowed('duo', match, { ...frame, player: 1 }), false)
  assert.equal(retryAllowed('practice', match, frame), true)
  assert.equal(retryAllowed('online', match, frame), false)
})

test('one stroke supplies play, redetermination and a remote replay without mutating the original', () => {
  const before = newFrame(0, 722)
  const shot = openingShot('duo', before, null)
  assert.equal(shot.power, .5)
  const restore = { match: newMatch(), frameMs: 2261, lift: .1 }
  const stroke = playShot('duo', before, shot, 1.3, restore)
  const first = structuredClone(stroke)
  const received = receiveShot(before, shot, stroke.after)
  assert.equal(received.after, stroke.after)
  assert.deepEqual(received.sim.balls, stroke.sim.balls)
  assert.equal(received.restore, undefined)
  const revised = ruleOnJump(stroke, !stroke.sim.jumpFoul, false)
  assert.notEqual(revised.sim.jumpFoul, stroke.sim.jumpFoul)
  assert.equal(revised.sim.frames, stroke.sim.frames)
  assert.equal(revised.restore, restore)
  assert.deepEqual(stroke, first)
})

test('looking for a red, declaring a colour or changing the layout cannot steer the next stroke', () => {
  const before = newFrame()
  const initial = openingShot('practice', before, null)
  assert.deepEqual(initial.direction, { x: 1, z: 0 })
  const direction = { x: .8, z: -.6 }
  const stroke = playShot('practice', before, { ...initial, direction, power: .1 }, 0,
    { match: newMatch(), frameMs: 0, lift: 0 })
  const colours = { ...stroke.after, ballOn: COLOURS }
  assert.equal(inspect(colours).inferredColour, null)
  for (const frame of [{ ...colours, ballOn: RED }, colours, nominate(colours, 21)]) {
    for (const mode of ['single', 'practice', 'duo', 'online', 'free'] as const) {
      assert.deepEqual(openingShot(mode, frame, stroke), { ...initial, direction })
    }
  }
})

test('a practice link can set one shot at either stop without changing the next table', () => {
  const base = LayoutEditor.preset('pace')
  for (const power of [0, 1, 14, 56, 98, 100]) {
    const setup = practiceLink('#practice/pace/' + power)
    assert.ok(setup?.opening)
    assert.deepEqual(setup.balls, base.balls)
    const frame = { ...newFrame(), inHand: false, balls: setup.balls }
    const shot = openingShot('free', frame, null, setup)
    assert.deepEqual(shot, { ...base.opening, power: power / 100 })
    assert.equal(openingShot('free', { ...frame, balls: frame.balls.slice() }, null, setup).power, .5)
  }
  assert.equal(practiceLink('#practice/pace')?.opening?.power, .5)
  assert.equal(practiceLink('#practice/weight')?.opening?.power, .32)
  assert.equal(practiceLink('#practice/half-ball/65')?.opening?.power, .65)
  assert.ok(practiceLink('#practice/empty'))
  for (const id of ['#room/1', '#practice/empty/50', '#practice/pace/-1', '#practice/pace/101',
    '#practice/pace/2x', '#practice/pace/', '#practice/other/20', '#practice/pace/10/1']) {
    assert.equal(practiceLink(id), undefined)
  }
})

test('a free table uses the preset only for the unplayed layout and never awards match points', () => {
  const drill = LayoutEditor.preset('weight')
  const start = { ...newFrame(), inHand: false, balls: drill.balls }
  const shot = openingShot('free', start, null, drill)
  assert.deepEqual(shot, drill.opening)
  assert.notEqual(shot, drill.opening)
  const stroke = playShot('free', start, shot, 2, { match: newMatch(), frameMs: 0, lift: 0 })
  assert.deepEqual(stroke.after.scores, [0, 0])
  assert.deepEqual(stroke.after.actions, [])
  assert.equal(stroke.after.balls[1].active, false)
  assert.deepEqual(openingShot('free', stroke.after, stroke, drill).direction, shot.direction)
})

test('the clock starts at zero, excludes pauses and replay, then enforces expiry even without a display', () => {
  const clock = new DecisionClock(), frame = newFrame(0, 18)
  const format = { bestOf: 1, shotClockSeconds: 15 }
  assert.equal(clock.read(0, frame, format, false).wakeAfter, 1000)
  assert.equal(clock.read(1234, frame, format, false).wakeAfter, 766)
  clock.pause(2000)
  assert.equal(clock.read(53000, frame, format, true).remaining, 13000)
  assert.equal(clock.read(58000, frame, format, false).remaining, 13000)
  assert.equal(clock.read(70999, frame, format, false).expired, undefined)
  const next = clock.read(71000, frame, format, false).expired!
  assert.equal(next.scores[1], 5)
  assert.equal(clock.frameMs, 15000)
  assert.equal(clock.shotSeconds, 15)
  clock.reset(2000)
  assert.equal(clock.frameMs, 2000)
  assert.equal(clock.shotSeconds, 0)
})

test('retry restores both clocks to cue contact and excludes time spent watching the balls', () => {
  const clock = new DecisionClock(), frame = newFrame(0, 18)
  const format = { bestOf: 3, shotClockSeconds: 15 }
  clock.reset(48000, 11750)
  assert.equal(clock.read(90000, frame, format, false).remaining, 3250)
  clock.pause(90500)
  assert.equal(clock.shotSeconds, 12.25)
  assert.equal(clock.frameMs, 48500)
  assert.equal(clock.read(102000, frame, format, false).remaining, 2750)
  assert.ok(clock.read(104750, frame, format, false).expired)
})

test('shot and frame clocks remain separate during choices and a re-spotted black cannot expire twice', () => {
  const clock = new DecisionClock(), frame = newFrame(0, 18)
  const format = { bestOf: 1, shotClockSeconds: 5, frameClockSeconds: 8 }
  const decision = { ...frame, actions: ['play-again' as const] }
  const reading = clock.read(0, decision, format, false)
  assert.equal(reading.remaining, 8000)
  assert.ok(reading.frameClock)
  assert.equal(clock.read(4000, frame, format, false).remaining, 4000)
  assert.equal(clock.shotSeconds, 0)
  const next = clock.read(8000, frame, format, false).expired!
  assert.ok(next.respottedBlack)
  clock.reset(clock.frameMs)
  const tie = clock.read(16000, next, { bestOf: 1, frameClockSeconds: 8 }, false)
  assert.equal(tie.remaining, null)
  assert.equal(tie.expired, undefined)
  assert.equal(tie.wakeAfter, undefined)
  clock.read(17000, next, { bestOf: 1 }, false)
  assert.equal(clock.shotSeconds, 1)
})
