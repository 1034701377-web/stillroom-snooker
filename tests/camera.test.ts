import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { cameraRig } from '../src/render/camera.ts'
import { standMs } from '../src/render/stroke.ts'
import type { Pose } from '../src/render/view.ts'
import { HALF_LENGTH as A, HALF_WIDTH as B, rack } from '../src/game/table.ts'
import { heading } from '../src/game/aim.ts'

function pose(angle = 0): Pose {
  return { mode: 'table', cue: rack()[0], zoom: 1, tilt: .47, direction: heading(angle), azimuth: 0 }
}

const sizes = [[1280, 800], [1280, 720], [1680, 720], [1024, 768], [834, 1112],
  [390, 844], [844, 390], [360, 780], [320, 568], [1440, 900]]

test('the home composition leaves the rail clear of the menu and tools', () => {
  for (const [w, h] of [...sizes, [630, 600], [768, 1024], [2560, 1080]]) {
    const camera = new PerspectiveCamera(42, 1, .012, 52)
    cameraRig(camera)({ ...pose(), mode: 'home' }, w, h, 1)
    for (const x of [-A - .14, A + .14]) for (const z of [-B - .14, B + .14]) {
      const p = new Vector3(x, .04, z).project(camera)
      assert.ok(Math.abs(p.x) < .97 && Math.abs(p.y) < .95)
      if (w / h < .92) assert.ok(p.y < .1 && p.y > -.8)
      else assert.ok(p.x > -.6)
    }
  }
})

test('a change of stance can reverse from the current eye and then settle with zero fine-aim lag', () => {
  for (const [w, h] of sizes) {
    const eye = new PerspectiveCamera(42, 1, .012, 52)
    const rig = cameraRig(eye), table = pose(Math.PI - .001)
    const low = { ...table, mode: 'cue' as const, tilt: .213 }
    assert.equal(rig(table, w, h, 1), false)
    const standing = eye.position.clone()
    assert.equal(rig(low, w, h, 10), true)
    assert.ok(standing.distanceTo(eye.position) < 1e-6)
    rig(low, w, h, 210)
    const halfway = eye.position.clone()
    assert.ok(halfway.distanceTo(standing) > .1)
    rig(table, w, h, 220)
    assert.ok(eye.position.distanceTo(halfway) < 1e-6)
    assert.equal(rig(table, w, h, 220 + standMs - 1), true)
    assert.equal(rig(table, w, h, 220 + standMs), false)
    assert.ok(standing.distanceTo(eye.position) < 1e-6)
    rig(low, w, h, 800)
    assert.equal(rig(low, w, h, 1400), false)
    const start = eye.position.clone()
    assert.equal(rig({ ...low, direction: heading(-Math.PI + .001) }, w, h, 1420), false)
    assert.ok(eye.position.distanceTo(start) > .0005 && eye.position.distanceTo(start) < .0015)
  }
})

test('all six pockets fit at normal zoom through a full revolution on wide, square and portrait displays', () => {
  const camera = new PerspectiveCamera(42, 1, .012, 52)
  const point = new Vector3()
  for (const [width, height] of sizes) {
    for (let deg = 0; deg < 360; deg += 5) {
      const radians = deg * Math.PI / 180
      const standing = pose(radians)
      for (const state of [standing, { ...standing, tilt: .24 }, { ...standing, tilt: .78 },
        { ...standing, crouchInspect: true }, { ...standing, editing: true, azimuth: radians },
        { ...standing, mode: 'top' as const }]) {
        cameraRig(camera)(state, width, height, 0)
        for (const x of [-A - .05, 0, A + .05]) for (const z of [-B - .05, B + .05]) {
          point.set(x, .041, z).project(camera)
          assert.ok(Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && Math.abs(point.z) < 1,
            `${width}×${height}, ${state.mode} at ${deg}° tilt ${state.tilt} cropped a pocket`)
          if (width < height * .92 && state.mode === 'table' && !state.crouchInspect && !state.editing) {
            assert.ok((1 - point.y) * height / 2 > 98, 'leave room for the score and replay button')
            assert.ok((1 + point.y) * height / 2 > 145, 'referee choices must leave the near pocket clear')
          }
          if (state.editing) {
            const bottom = (point.y + 1) * height / 2
            assert.ok(bottom > (width < 720 ? 112 : 63), 'the rack must stay below the playing surface')
          }
        }
      }
    }
  }
})
