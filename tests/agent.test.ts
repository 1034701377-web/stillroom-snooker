import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseWithAgent, getPlayer, registerPlayer } from '../src/agent/index.ts'
import type { PlayerDriver, PlayerReply } from '../src/agent/index.ts'
import { executeCandidate } from '../src/ai/profile.ts'
import type { Candidate, TurnDecision, TurnRequest } from '../src/ai/types.ts'
import { COLOURS, newFrame, nominate, placeCue, validateShot } from '../src/rules/index.ts'

const attack: Candidate = {
  kind: 'attack', target: 21, nomination: 21, pocket: 2, placement: { x: -1.2, z: 0 },
  shot: { direction: { x: 1, z: 0 }, power: .41, side: 0, vertical: .15, elevation: .04 },
  predicted: { score: 7, foulCode: 0, firstHits: [21], potted: [21],
    cue: { x: .12345, z: .1 }, nextTarget: 6, hidden: false },
  value: 5, trials: 6
}
const safety: Candidate = {
  ...attack, kind: 'safety', target: 18, nomination: 18, pocket: null,
  shot: { ...attack.shot, power: .18 },
  predicted: { ...attack.predicted, score: 0, firstHits: [18], potted: [], nextTarget: null, hidden: true }
}
const plan: TurnDecision = {
  shot: safety.shot, nomination: safety.nomination, kind: 'safety',
  shortlist: [safety, attack], trials: 12, elapsedMs: 53
}
const position = () => ({ ...newFrame(1), ballOn: COLOURS })
const signal = () => new AbortController().signal

test('a local model selects a route with its own setup and the worker delivery profile', async () => {
  const frame = position(), original = structuredClone(frame)
  const request: TurnRequest = { frame, difficulty: 'matched', seed: 82 }
  const model: PlayerDriver = async turn => {
    assert.equal(turn.lastHumanText, 'Try Black')
    assert.equal(turn.ballOn, 'Any colour')
    assert.equal(turn.candidates[0].pocket, null)
    const best = turn.candidates.find(c => c.predicted.score > 0)!
    assert.equal(best.target, 'Black')
    assert.equal(best.pocket, 'Black-end green-side corner')
    assert.equal(best.predicted.nextTarget, 'Red 6')
    assert.equal(best.predicted.cue?.x, .123)
    // Even a driver that edits its input cannot change the live table or planned stroke.
    turn.balls[0].x = 42
    turn.scores[1] = 999
    best.placement!.x = 42
    best.power = 1
    return { turnId: turn.turnId, candidate: best.id, speech: '  Black\n\u202ethen red.  ' }
  }
  const reply = await chooseWithAgent(frame, plan, model, signal(), { request, lastHumanText: ' Try\tBlack ' })
  assert.deepEqual(frame, original)
  assert.equal(reply?.source, 'agent')
  assert.equal(reply?.speech, 'Black then red.')
  const chosen = reply!.decision
  assert.equal(chosen.nomination, 21)
  assert.equal(chosen.placement?.x, -1.2)
  assert.deepEqual(chosen.shot, executeCandidate(request, attack))
  assert.equal(validateShot(nominate(placeCue(frame, chosen.placement!), chosen.nomination!), chosen.shot!), null)
})

test('only available referee choices are accepted, even if the driver edits its copy', async () => {
  const frame = newFrame()
  frame.actions = ['play-on', 'play-again', 'replace']
  frame.last = { actor: 1, score: -4, reasons: ['No contact'], foulCode: 1, fullBall: true, miss: true }
  const local: TurnDecision = { choice: 'play-on', kind: 'decision', shortlist: [], trials: 0, elapsedMs: 0 }
  const reply = await chooseWithAgent(frame, local, turn => {
    assert.deepEqual(turn.candidates, [])
    assert.equal(turn.last?.score, -4)
    return { turnId: turn.turnId, choice: 'replace', speech: '<img onerror=alert(1)>' }
  }, signal())
  assert.equal(reply?.decision.choice, 'replace')
  assert.equal(reply?.speech, undefined)
  const invalid = await chooseWithAgent(frame, local, turn => {
    turn.choices.push('take')
    return { turnId: turn.turnId, choice: 'take' }
  }, signal())
  assert.deepEqual(invalid, { source: 'local', decision: local })
  assert.equal(frame.actions.includes('take'), false)
})

test('a free ball follows the selected route and stale local setup cannot leak through', async () => {
  const frame = { ...newFrame(), freeBall: true }
  const alternative: Candidate = { ...safety, freeBall: 18, nomination: undefined, placement: undefined }
  const local = { ...plan, freeBall: 21, placement: attack.placement, shortlist: [alternative] }
  const reply = await chooseWithAgent(frame, local, turn => {
    assert.equal(turn.candidates[0].freeBall, 'Brown')
    return { turnId: turn.turnId, candidate: 1 }
  }, signal())
  const chosen = reply!.decision
  assert.equal(chosen.freeBall, 18)
  assert.equal(chosen.nomination, undefined)
  assert.equal(chosen.placement, undefined)
  assert.equal(validateShot(nominate(frame, chosen.freeBall!), chosen.shot!), null)
})

test('stale, malformed and failed replies keep the local decision and discard speech', async () => {
  const frame = position()
  const reply = await chooseWithAgent(frame, plan, turn => {
    assert.equal(Array.from(turn.lastHumanText!).length, 280)
    return { turnId: turn.turnId, candidate: 2, speech: '🎱'.repeat(200) }
  }, signal(), { lastHumanText: '好'.repeat(300) })
  assert.equal(reply?.speech, '🎱'.repeat(120))
  for (const data of [null, 'invalid', {}, { candidate: 0 }, { candidate: '1' }, { candidate: 1.2 },
    { candidate: 3 }, { candidate: 1, turnId: 'expired' }, { choice: 'play-on' },
    { shot: attack.shot }, { choice: 'replace', candidate: 2 }]) {
    const malformed: PlayerDriver = turn => ({ turnId: turn.turnId, speech: 'oops', ...data as object } as PlayerReply)
    assert.deepEqual(await chooseWithAgent(frame, plan, malformed, signal()), { source: 'local', decision: plan })
  }
  const failure = await chooseWithAgent(frame, plan, async () => { throw Error('offline') }, signal())
  assert.deepEqual(failure, { source: 'local', decision: plan })
})

test('aborting or changing the frame invalidates the whole turn', async () => {
  const abort = new AbortController()
  const frame = position()
  const pending = chooseWithAgent(frame, plan, () => new Promise(() => {}), abort.signal)
  abort.abort()
  assert.equal(await pending, null)
  assert.equal(await chooseWithAgent(frame, plan, () => assert.fail(), abort.signal), null)
  const changed = chooseWithAgent(frame, plan, turn => ({ turnId: turn.turnId, candidate: 1 }), signal())
  frame.scores[0]++
  assert.equal(await changed, null)
})

test('timeout or removing a player stops waiting even when its driver ignores cancellation', async () => {
  let driverSignal: AbortSignal
  const driver: PlayerDriver = (_, signal) => {
    driverSignal = signal
    return new Promise(() => {})
  }
  const timeout = await chooseWithAgent(position(), plan, driver, signal(), { timeoutMs: 5 })
  assert.equal(driverSignal!.aborted, true)
  assert.equal(timeout?.source, 'local')
  assert.equal(getPlayer(), undefined)
  registerPlayer(driver)
  const pending = chooseWithAgent(position(), plan, getPlayer()!, signal())
  registerPlayer()
  assert.equal((await pending)?.source, 'local')
  assert.equal(driverSignal!.aborted, true)
  assert.equal(getPlayer(), undefined)
})
