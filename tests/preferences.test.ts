import test from 'node:test'
import assert from 'node:assert/strict'
import { readPreferences } from '../src/ui/preferences.ts'

test('missing or corrupt preferences always give a fresh default set', () => {
  const original = readPreferences(null)
  for (const value of ['', '[', '[]', 'null', 'true', '7']) assert.deepEqual(readPreferences(value), original)
  original.audio = false
  assert.equal(readPreferences(null).audio, true)
})

test('only recognised preference values survive a reload', () => {
  const saved = { audio: false, hints: true, dots: true, clock: 600, bestOf: 35, difficulty: 'challenge' }
  const defaults = readPreferences(null)
  assert.deepEqual(readPreferences(JSON.stringify({ ...saved, extra: true })), { ...defaults, ...saved })
  assert.deepEqual(readPreferences(JSON.stringify({
    audio: 'false', clock: -1, bestOf: 2, difficulty: 'test', hints: 1, dots: true, adaptive: false
  })), { ...defaults, dots: true, adaptive: false })
})
