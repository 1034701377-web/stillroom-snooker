import test from 'node:test'
import assert from 'node:assert/strict'
import { spectatorFrame, tablePreview } from '../src/app/tablePreview.ts'
import { openingShot } from '../src/game/session.ts'
import { COLOURS, newFrame, nominate, placeCue } from '../src/rules/index.ts'

test('a remote in-hand marker, acceptance and cancel never modify the agreed position', () => {
  const frame = newFrame()
  const original = structuredClone(frame)
  const shot = openingShot('online', frame, null)
  const target = { x: -1.16, z: .14 }
  const hover = tablePreview(frame, shot, false, target)
  const { x, z } = frame.balls[0]
  assert.deepEqual(hover, { ...shot, stance: 'placing', cuePosition: target, cueOrigin: { x, z } })
  assert.equal(spectatorFrame(frame, hover), frame)
  const placed = placeCue(frame, target)
  const again = tablePreview(placed, shot, false, { x: -1.23, z: -.09 })
  assert.deepEqual(again.cueOrigin, target)
  assert.deepEqual(spectatorFrame(frame, again), placed)
  assert.equal(spectatorFrame(frame, { ...again, cueOrigin: undefined }), frame)
  for (const visible of [false, true]) {
    const preview = tablePreview(placed, shot, visible, null)
    assert.equal(preview.stance, visible ? 'cue' : 'table')
    assert.deepEqual(preview.cuePosition, target)
    assert.deepEqual(spectatorFrame(frame, preview), placed)
    assert.deepEqual(spectatorFrame(frame, tablePreview(frame, shot, visible, null)), original)
  }
  assert.equal(spectatorFrame(frame, null), frame)
  assert.equal(spectatorFrame(frame, shot), frame)
  assert.deepEqual(frame, original)
})

test('a manual remote declaration travels separately from the line, and Auto releases it', () => {
  const frame = { ...newFrame(), inHand: false, ballOn: COLOURS }
  const shot = openingShot('online', frame, null)
  const pick = tablePreview(nominate(frame, 21), shot, true, null)
  assert.deepEqual(pick, { ...shot, stance: 'cue', nomination: 21 })
  const shown = spectatorFrame(frame, pick)
  assert.equal(shown.nominatedColour, 7)
  assert.equal(frame.nominatedColour, null)
  const released = tablePreview(frame, shot, true, null)
  assert.equal(released.nomination, null)
  assert.equal(spectatorFrame(shown, released).nominatedColour, null)
  const free = { ...newFrame(), inHand: false, freeBall: true }
  assert.equal(tablePreview(free, shot, false, null).nomination, undefined)
  const freePick = tablePreview(nominate(free, 18), shot, true, null)
  assert.equal(spectatorFrame(free, freePick).freeBallNominee, 18)
  const declined = tablePreview(nominate(free, null), shot, false, null)
  assert.equal(spectatorFrame(free, declined).freeBallDeclined, true)
  assert.equal(free.freeBallDeclined, false)
  assert.equal(free.freeBallNominee, null)
})
