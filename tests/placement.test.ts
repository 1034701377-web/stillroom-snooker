import assert from 'node:assert/strict'
import test from 'node:test'
import { InstancedMesh, Matrix4 } from 'three'
import { BAULK, D_RADIUS, RADIUS } from '../src/game/table.ts'
import type { Point } from '../src/game/types.ts'
import { createEquipment } from '../src/render/equipment.ts'
import type { Picture } from '../src/render/view.ts'
import { canPlaceCue, newFrame, placeCue } from '../src/rules/index.ts'
import { placementTarget } from '../src/ui/placement.ts'

test('the in-hand marker is on the cloth, constrained by the D and separate from the accepted white', () => {
  const frame = newFrame()
  const original = structuredClone(frame)
  const cursor = { x: 25, y: 62 }
  const previous = frame.balls[0]
  const project = (point: Point | null, confirm = false) => placementTarget({
    point(x, y, height) {
      assert.deepEqual({ x, y, height }, { ...cursor, height: 0 })
      return point
    }
  }, frame, previous, cursor, confirm)
  const inside = { x: -1.21, z: -.09 }
  assert.deepEqual(project(inside), inside)
  assert.equal(project(null), null)
  assert.equal(project({ x: 0, z: 0 }), null)
  const left = project({ x: BAULK - D_RADIUS - .002, z: 0 })!
  assert.equal(left.x, BAULK - D_RADIUS)
  const brown = frame.balls[18]
  assert.equal(project(brown, true), null)
  const limit = project(brown)!
  assert.ok(canPlaceCue(frame, limit))
  assert.ok(Math.abs(limit.z - 2 * RADIUS) < .0002)
  const edge = { x: BAULK + .002, z: previous.z }
  assert.equal(project(edge, true), previous)
  const confirmed = placeCue(frame, project(inside, true)!)
  assert.deepEqual(confirmed.balls[0], { ...previous, ...inside })
  assert.deepEqual(frame, original)
})

test('during placement both instance buffers omit the white and they restore it exactly once', () => {
  const { balls } = newFrame()
  const { group, updateBalls } = createEquipment(false)
  const view: Picture = {
    pose: { mode: 'table', direction: { x: 1, z: 0 }, cue: balls[0], azimuth: 0, tilt: .47, zoom: 1 },
    shot: null, selected: null, balls, guides: false, pullback: 0
  }
  const buffers = ['Phenolic balls', 'Contact shadows'].map(name => group.getObjectByName(name))
  for (const placement of [undefined, balls[0], { x: -1.21, z: -.09 }, undefined]) {
    updateBalls({ ...view, placement })
    for (const mesh of buffers) {
      assert.ok(mesh instanceof InstancedMesh)
      assert.equal(mesh.count, balls.length - (placement ? 1 : 0))
      const matrix = new Matrix4()
      for (let i = 0; i < mesh.count; ++i) {
        mesh.getMatrixAt(i, matrix)
        const { x, z } = balls[placement ? i + 1 : i]
        assert.ok(Math.hypot(x - matrix.elements[12], z - matrix.elements[14]) < 1e-6)
      }
    }
  }
})
