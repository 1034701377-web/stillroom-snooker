import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { cameraRig } from '../src/render/camera.ts'
import type { Pose } from '../src/render/view.ts'
import { HALF_LENGTH as A, HALF_WIDTH as B, rack } from '../src/game/table.ts'
import { heading } from '../src/game/aim.ts'

function pose(angle = 0): Pose {
  return { mode: 'table', cue: rack()[0], zoom: 1, tilt: .47, direction: heading(angle), azimuth: 0 }
}

const sizes = [[1280, 800], [1280, 720], [1680, 720], [1024, 768], [834, 1112],
  [390, 844], [844, 390], [360, 780], [320, 568], [1440, 900]]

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
          if (state.editing) {
            const bottom = (point.y + 1) * height / 2
            assert.ok(bottom > (width < 720 ? 112 : 63), 'the rack must stay below the playing surface')
          }
        }
      }
    }
  }
})
