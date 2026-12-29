import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three'
import { normalLift } from '../src/game/bridge.ts'
import { rack } from '../src/game/table.ts'
import { cameraRig } from '../src/render/camera.ts'
import { createCue } from '../src/render/equipment/cue.ts'
import { contactMs, cueMotion, deliveryMs, drawGap, normalPitch, readyGap, riseMs } from '../src/render/stroke.ts'

const shot = { direction: { x: 1, z: 0 }, power: .5, side: 0, vertical: 0, elevation: normalLift }

test('the settled eye sees the same tip and ferrule at every power, and keeps the full draw in frame', () => {
  const [white] = rack()
  const camera = new PerspectiveCamera()
  cameraRig(camera)({ ...shot, mode: 'cue', cue: white, zoom: 1, tilt: normalPitch, azimuth: 0 }, 1280, 800, 0)
  const { cue, updateCue } = createCue()
  const centre = new Vector3().copy(white).project(camera)
  const radius = new Vector3(0, white.r, 0).applyQuaternion(camera.quaternion).add(white).project(camera).y - centre.y
  const ray = new Raycaster()
  function belowCentre(radii: number) {
    ray.setFromCamera(new Vector2(centre.x, centre.y - radii * radius), camera)
    return ray.intersectObject(cue).find(hit => hit.object.visible)?.object.name
  }
  for (const power of [0, .5, 1]) {
    assert.equal(readyGap(power), readyGap(0))
    updateCue(white, { ...shot, power }, readyGap(power))
    cue.updateMatrixWorld()
    assert.equal(belowCentre(.25), undefined)
    assert.equal(belowCentre(.45), 'Ivory ferrule')
    assert.equal(belowCentre(.56), 'Ivory ferrule')
    assert.equal(belowCentre(.8), 'Rosewood and ebony')
  }
  updateCue(white, { ...shot, power: 1 }, drawGap(1))
  assert.ok(cue.position.clone().project(camera).y > -.9)
})

test('delivery never reverses and recovery stays within the length of each backswing', () => {
  const balls = rack()
  for (const power of [0, .01, .1, .25, .5, .755, 1]) {
    const move = cueMotion(balls, { ...shot, power })
    assert.equal(move(-contactMs / 1000), readyGap(power))
    let gap = drawGap(power)
    assert.equal(move(-deliveryMs / 1000), gap)
    for (let ms = 1 - deliveryMs; ms <= 0; ms++) {
      const next = move(ms / 1000)
      assert.ok(next >= 0 && next < gap)
      gap = next
    }
    assert.equal(gap, 0)
    const recovered = move(riseMs / 1000)
    assert.ok(recovered >= readyGap(power) && recovered <= drawGap(power))
  }
})

test('the shadow samples the tapered shaft in world space through elevation, draw and recovery', () => {
  const { cue, shadow, updateCue } = createCue()
  const [white] = rack()
  const pos = shadow.geometry.getAttribute('position')
  const radius = shadow.geometry.getAttribute('radius')
  assert.equal(radius.count, pos.count)
  const heights = shadow.material.uniforms.heights.value as Vector2
  for (const direction of [{ x: 1, z: 0 }, { x: -.8, z: .6 }]) {
    for (const elevation of [normalLift, .19, .71]) for (const carry of [0, .4]) {
      updateCue(white, { ...shot, direction, elevation, side: -.4 }, drawGap(.74), true, undefined, carry)
      cue.updateMatrixWorld()
      shadow.updateMatrixWorld()
      for (let i = 0; i < pos.count; i += 2) {
        const t = pos.getZ(i)
        const shaft = new Vector3(0, t * 1.455, 0).applyMatrix4(cue.matrixWorld)
        const axis = new Vector3(0, 0, t).applyMatrix4(shadow.matrixWorld)
        axis.y = heights.x + t * (heights.y - heights.x)
        assert.ok(axis.distanceTo(shaft) < 1e-10)
        assert.equal(radius.getX(i), radius.getX(i + 1))
        if (i) assert.ok(radius.getX(i) >= radius.getX(i - 2))
        if (t === 0) assert.ok(Math.abs(radius.getX(i) - .0047) < 1e-8)
        if (t === 1) assert.ok(Math.abs(radius.getX(i) - .0145) < 1e-8)
      }
    }
  }
  updateCue(white, null, 0)
  assert.equal(shadow.visible, false)
})
