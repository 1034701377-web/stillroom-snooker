import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { cameraRig } from '../src/render/camera.ts'
import { normalPitch, sightPitch, standMs } from '../src/render/stroke.ts'
import type { Pose } from '../src/render/view.ts'
import { HALF_LENGTH as A, HALF_WIDTH as B, rack } from '../src/game/table.ts'
import { guide, heading, normalLift, towards } from '../src/game/aim.ts'

function pose(angle = 0): Pose {
  return { mode: 'table', cue: rack()[0], zoom: 1, tilt: .47, direction: heading(angle), azimuth: 0 }
}

const sizes = [[1280, 800], [1280, 720], [1680, 720], [1024, 768], [834, 1112],
  [390, 844], [844, 390], [360, 780], [320, 568], [1440, 900]]

test('a low desktop eye preserves the white and separates near and far ball sizes', () => {
  const camera = new PerspectiveCamera()
  const balls = rack()
  const view: Pose = { ...pose(), mode: 'cue', tilt: normalPitch, elevation: normalLift }
  cameraRig(camera)(view, 1280, 800, 1)
  const diameter = (index: number, width = 1280) => {
    const b = balls[index]
    const x = (offset: number) => new Vector3(b.x, b.y, b.z + offset).project(camera).x
    return Math.abs(x(b.r) - x(-b.r)) * width / 2
  }
  assert.ok(Math.abs(diameter(0) - 108) < 2)
  assert.ok(Math.abs(diameter(19) - 32) < 1.5)
  assert.ok(diameter(1) < 21)
  // The centre of the picture sits in the gap just above the white.
  const row = (b: typeof view.cue) => (1 - new Vector3(b.x, b.y, b.z).project(camera).y) * 400
  const crown = row(view.cue) - diameter(0) / 2
  assert.ok(crown > 402 && crown < 410)
  assert.ok(Math.abs(row(view.cue) - row(balls[19]) - 205) < 4)
  const white = diameter(0)
  for (const width of [720, 800, 840, 960, 1080, 1920]) {
    cameraRig(camera)(view, width, 800, 1)
    assert.ok(Math.abs(diameter(0, width) - white) < 1)
  }
})

test('lifting the eye over a nearby red keeps a clear long shot visible without zooming out', () => {
  const [cue, red, target] = rack()
  Object.assign(cue, { x: -1.75, z: -.85 })
  Object.assign(red, { x: -1.70, z: -.767 })
  Object.assign(target, { x: 1.75, z: .85 })
  const balls = [cue, red, target], direction = towards(cue, target)
  assert.equal(guide(balls, direction).object, target)
  const tilt = sightPitch(balls, direction)
  assert.ok(tilt > normalPitch)
  const view: Pose = { ...pose(), mode: 'cue', cue, direction, tilt, elevation: normalLift }
  for (const [w, h] of [...sizes, [800, 800], [840, 800], [360, 360], [320, 350]]) {
    const camera = new PerspectiveCamera(), update = cameraRig(camera)
    update({ ...view, tilt: normalPitch }, w, h, 0)
    const lens = camera.fov
    update({ ...view, turn: 'fine' }, w, h, 1)
    assert.equal(camera.fov, lens)
    const white = new Vector3(cue.x, cue.y, cue.z).project(camera)
    const far = new Vector3(target.x, target.y + target.r, target.z).project(camera)
    assert.ok(Math.abs(white.x) < 1e-6 && Math.abs(far.x) < 1e-6)
    assert.ok(far.y < 1 && far.y > white.y, `${w}×${h} lost the long pot`)
    assert.ok(white.y >= -.501, 'leave room for the ferrule below the white')
    if (w === 1280 && h === 800) assert.ok((1 - far.y) * h / 2 > 53, 'clear the match clock')
  }
})

test('an observer can keep circling during the rise without moving the line of the next shot', () => {
  const camera = new PerspectiveCamera()
  const update = cameraRig(camera)
  const view = pose()
  view.station = { cue: view.cue, direction: view.direction }
  update({ ...view, mode: 'cue', tilt: normalPitch }, 1280, 800, 0)
  const steps: number[] = []
  for (let i = 0; i <= 8; ++i) {
    update({ ...view, turn: 'sweep', azimuth: i * .06, stanceMs: 85 * i }, 1280, 800, 500 + i * 85)
    const d = camera.getWorldDirection(new Vector3())
    steps.push(Math.atan2(d.z, d.x))
  }
  for (let i = 1; i < steps.length; ++i) assert.ok(Math.abs(steps[i] - steps[i - 1] - .06) < 1e-6)
  const eye = camera.position.clone()
  update({ ...view, azimuth: .48, cue: rack()[19], direction: heading(-2.8) }, 1280, 800, 1300)
  assert.ok(eye.distanceTo(camera.position) < 1e-8)
})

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

test('a short pot separates the ball silhouettes without changing eye height at a thin edge', () => {
  const balls = rack()
  assert.equal(sightPitch(balls, heading(0)), normalPitch)
  const [white, red] = balls
  for (const b of balls.slice(2)) b.active = false
  for (const range of [.14, .17, .25, .32, .42, .8]) {
    red.x = white.x + range
    red.z = white.z
    const tilt = sightPitch(balls, heading(0))
    const edge = Math.asin(2 * red.r / range)
    for (const a of [-edge - .02, -edge, .01, edge, edge + .02]) {
      assert.equal(sightPitch(balls, heading(a)), tilt)
    }
    if (range >= .42) assert.equal(tilt, normalPitch)
    const eye = new PerspectiveCamera(42, 1, .012, 52)
    cameraRig(eye)({ ...pose(), mode: 'cue', cue: white, tilt }, 1280, 720, 1)
    const project = (b: typeof red, offset: number) =>
      new Vector3(b.x, b.y + offset, b.z).project(eye).y
    assert.ok(project(red, -red.r) > project(white, white.r), String(range))
    assert.equal(sightPitch(balls, heading(Math.PI)), normalPitch)
  }
  red.x = white.x + .18
  red.active = false
  assert.equal(sightPitch(balls, heading(0)), normalPitch)
})

test('bridging above a ball keeps the white and the far end of the diagonal in frame', () => {
  const start = pose()
  const cue = { ...start.cue, x: -A + start.cue.r, z: -B + start.cue.r }
  const direction = heading(Math.atan2(-cue.z, -cue.x))
  for (const [w, h] of sizes) {
    const eye = new PerspectiveCamera(42, 1, .012, 52)
    for (let i = 0; i <= 120; i++) {
      const elevation = i * Math.PI / 360
      const tilt = Math.max(normalPitch, elevation + .085)
      cameraRig(eye)({ ...start, mode: 'cue', direction, cue, tilt, elevation }, w, h, 1)
      const near = new Vector3(cue.x, cue.y, cue.z).project(eye)
      const far = new Vector3(-cue.x, 2 * cue.r, -cue.z).project(eye)
      assert.ok(Math.abs(near.x) < 1e-6 && Math.abs(far.x) < 1e-6)
      assert.ok(near.y > -.5 && near.y < -.1)
      assert.ok(far.y < .85 && far.y > near.y)
    }
  }
})

test('the eye keeps up with a held key on both sides of the angle wrap, even at 10 Hz', () => {
  for (const mode of ['table', 'cue'] as const) {
    const eye = new PerspectiveCamera(42, 1, .012, 52)
    const rig = cameraRig(eye)
    for (let i = 0; i < 80; i++) {
      const angle = Math.PI - .07 + .0492 * i
      const next = { ...pose(angle), mode, tilt: mode === 'cue' ? .188 : .47, turn: 'sweep' as const }
      assert.equal(rig(next, 1152, 720, 1 + i * 100), false)
      const v = eye.getWorldDirection(new Vector3())
      assert.ok(Math.abs(v.x * next.direction.z - v.z * next.direction.x) < 1e-9)
      assert.ok(v.x * next.direction.x + v.z * next.direction.z > 0)
    }
  }
})

test('a change of ends eases in and out, keeps pockets in frame and never flips across 180°', () => {
  const direction = new Vector3()
  for (const [w, h] of sizes) {
    const eye = new PerspectiveCamera(42, 1, .012, 52)
    const rig = cameraRig(eye)
    const start = pose(), end = pose(Math.PI - .01)
    end.cue = { ...end.cue, x: A - .11, z: B - .09 }
    rig(start, w, h, 1)
    const before = eye.position.clone()
    assert.equal(rig(end, w, h, 2150), true)
    assert.ok(before.distanceTo(eye.position) < 1e-6)
    const angles = [0]
    for (let frame = 1; frame <= 52; frame++) {
      if (frame === 20) end.direction = heading(-Math.PI + .01)
      const moving = rig(end, w, h, 2150 + frame * 1000 / 60)
      eye.getWorldDirection(direction)
      const a = Math.atan2(direction.z, direction.x)
      const delta = a - angles.at(-1)!
      const step = Math.atan2(Math.sin(delta), Math.cos(delta))
      assert.ok(step >= -1e-6 && step < .14, String(step))
      angles.push(angles.at(-1)! + step)
      for (const x of [-A - .05, 0, A + .05]) for (const z of [-B - .05, B + .05]) {
        const p = new Vector3(x, .041, z).project(eye)
        assert.ok(Math.max(Math.abs(p.x), Math.abs(p.y)) < 1)
      }
      if (frame === 52) assert.equal(moving, false)
    }
    assert.ok(angles[1] < .01)
    assert.ok(Math.abs(angles.at(-1)! - Math.PI - .01) < 1e-6)
  }
})

test('mouse inspection changes the view without moving the eye or steering the cue', () => {
  for (const mode of ['table', 'cue'] as const) for (const [w, h] of sizes.slice(0, 4)) {
    const eye = new PerspectiveCamera(42, 1, .012, 52)
    const rig = cameraRig(eye)
    const initial = { ...pose(), mode, tilt: mode === 'cue' ? .188 : .47 }
    const target = () => new Vector3(0, initial.cue.r, 0).project(eye)
    rig(initial, w, h, 1)
    const before = target(), position = eye.position.clone()
    const looking = { ...initial, lookYaw: .12, lookPitch: .034 }
    assert.ok(rig(looking, w, h, 10))
    for (let t = 26; t < 610; t += 16) rig(looking, w, h, t)
    assert.equal(rig(looking, w, h, 620), false)
    assert.ok(position.distanceTo(eye.position) < 1e-8)
    assert.ok(target().x > before.x + .06)
    assert.ok(target().y < before.y)
    assert.deepEqual(looking.direction, heading(0))
    for (let t = 636; t < 1220; t += 16) rig(initial, w, h, t)
    assert.equal(rig(initial, w, h, 1230), false)
    assert.ok(before.distanceTo(target()) < 1e-8)
  }
})

test('X centres the line from the white, including from a cushion or a corner', () => {
  const camera = new PerspectiveCamera(42, 1, .012, 52)
  for (const [w, h] of sizes) for (let deg = 0; deg < 360; deg += 10) {
    const standing = pose(deg * Math.PI / 180)
    for (const [x, z] of [[-A + .065, B - .042], [A - .05, -.26], [-.308, -B + .05], [-1.03, .146]]) {
      const cue = { ...standing.cue, x, z }
      cameraRig(camera)({ ...standing, cue, crouchInspect: true }, w, h, 0)
      const d = standing.direction
      for (const step of [0, .18]) {
        const centre = new Vector3(x + step * d.x, cue.r, z + step * d.z).project(camera)
        assert.ok(Math.abs(centre.x) < 1e-6 && Math.abs(centre.y) < .04)
      }
      assert.ok(camera.position.y < .125)
      assert.ok(Math.abs(camera.position.x) < 4.7 && Math.abs(camera.position.z) < 3.75)
      for (const cx of [-A - .05, A + .05]) for (const cz of [-B - .05, B + .05]) {
        const corner = new Vector3(cx, .041, cz).project(camera)
        assert.ok(Math.abs(corner.x) < 1 && Math.abs(corner.y) < 1)
      }
    }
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
