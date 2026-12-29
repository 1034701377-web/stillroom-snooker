import assert from 'node:assert/strict'
import test from 'node:test'
import { InstancedMesh, Matrix4 } from 'three'
import { BAULK, D_RADIUS, HALF_LENGTH, HALF_WIDTH } from '../src/game/table.ts'
import type { Point } from '../src/game/types.ts'
import { createEquipment } from '../src/render/equipment.ts'
import type { Picture } from '../src/render/view.ts'
import { newFrame, placeCue } from '../src/rules/index.ts'
import { noMarker, PlacementCursor, placementTarget } from '../src/ui/placement.ts'

test('the cursor follows the cloth without clamping outside points or moving the accepted white', () => {
  const frame = newFrame()
  const original = structuredClone(frame)
  const cursor = { x: 25, y: 62 }
  const project = (point: Point | null) => placementTarget({
    point(x, y, height) {
      assert.deepEqual({ x, y, height }, { ...cursor, height: 0 })
      return point
    }
  }, frame, cursor)
  const inside = { x: -1.21, z: -.09 }
  assert.deepEqual(project(inside), { point: inside, legal: true })
  assert.deepEqual(project(null), noMarker)
  assert.deepEqual(project({ x: HALF_LENGTH + .001, z: 0 }), noMarker)
  assert.deepEqual(project({ x: 0, z: -HALF_WIDTH - .001 }), noMarker)
  assert.equal(placementTarget({ point: () => assert.fail() }, frame, null), noMarker)
  for (const p of [{ x: 0, z: 0 }, { x: BAULK - D_RADIUS - .002, z: 0 },
    { x: BAULK + .002, z: frame.balls[0].z }, { x: BAULK - .02, z: 0 }]) {
    assert.deepEqual(project(p), { point: p, legal: false })
    assert.equal(placeCue(frame, p), frame)
  }
  assert.ok(project({ x: BAULK - D_RADIUS, z: 0 }).legal)
  assert.ok(project({ x: BAULK, z: frame.balls[0].z }).legal)
  const confirmed = placeCue(frame, project(inside).point!)
  assert.deepEqual(confirmed.balls[0], { ...original.balls[0], ...inside })
  assert.deepEqual(frame, original)
})

test('turning under a stationary pointer changes the target until the mouse leaves', () => {
  const frame = newFrame()
  const cursor = { x: 300, y: 500 }
  let hit: Point | null = null
  const marker = new PlacementCursor(p => placementTarget({ point: () => hit }, frame, p))
  assert.equal(marker.reproject(cursor), false)
  hit = { x: -1.18, z: -.095 }
  assert.ok(marker.reproject() && marker.legal)
  assert.equal(marker.reproject(), false)
  hit = { x: BAULK + .01, z: -.095 }
  assert.ok(marker.reproject())
  assert.deepEqual(marker.point, hit)
  assert.equal(marker.legal, false)
  assert.ok(marker.reproject(null))
  hit = { x: -1.18, z: -.095 }
  assert.equal(marker.reproject(), false)
  assert.equal(marker.point, null)
})

test('the white, its shadow and reflections stay in place under both legal and illegal previews', () => {
  const { balls } = newFrame()
  const { group, updateBalls } = createEquipment(false)
  const view: Picture = {
    pose: { mode: 'table', direction: { x: 1, z: 0 }, cue: balls[0], azimuth: 0, tilt: .47, zoom: 1 },
    shot: null, selected: null, balls, guides: false, pullback: 0
  }
  const buffers = ['Phenolic balls', 'Contact shadows'].map(name => group.getObjectByName(name))
  for (const placement of [undefined, noMarker, { point: { x: -1.21, z: -.09 }, legal: true },
    { point: { x: 0, z: 0 }, legal: false }, undefined]) {
    updateBalls({ ...view, placement })
    for (const mesh of buffers) {
      assert.ok(mesh instanceof InstancedMesh)
      assert.equal(mesh.count, balls.length)
      const matrix = new Matrix4()
      for (let i = 0; i < mesh.count; ++i) {
        mesh.getMatrixAt(i, matrix)
        const { x, z } = balls[i]
        assert.ok(Math.hypot(x - matrix.elements[12], z - matrix.elements[14]) < 1e-6)
      }
    }
  }
})
