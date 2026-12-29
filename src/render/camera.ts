import * as THREE from 'three'
import { clamp } from '../game/aim.ts'
import { HALF_LENGTH, HALF_WIDTH, RADIUS as R } from '../game/table.ts'
import type { Pose } from './view.ts'
import { diffuserY } from './light.ts'
import { lowerMs, normalPitch, smooth, standMs } from './stroke.ts'

const radians = Math.PI / 180
const halfFov = (fov: number) => Math.tan(fov * radians * .5)
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const mix = THREE.MathUtils.lerp
// A smooth circuit around the bed. Stand just over a metre behind the
// cushion at either end of each axis. Turning never changes the lens or
// eye height to keep a corner in shot.
function standingEye(az: number, tilt: number, zoom: number) {
  const depth = (2.11 + 1.01 * Math.cos(az) ** 2) / zoom
  // Stand at 1.62 m, with up to 10 cm of headroom each way. Ease off
  // before the eye crosses the shade. X handles a low inspection.
  const eyeY = .78 + .1 * Math.tanh(6 * (tilt - .47))
  const rise = eyeY - R
  return { pitch: Math.atan2(rise, depth), distance: Math.hypot(depth, rise) }
}

// Project each of the outer corners into the camera basis. The distance
// must fit the nearest corner as well as the widest projected rail.
function fit(az: number, tilt: number, aspect: number, fov: number, top: number, bottom: number,
  y: number, centre?: THREE.Vector3) {
  const tan = Math.tan(fov * radians / 2)
  const dx = Math.cos(az), dz = Math.sin(az)
  const near = Math.cos(tilt), vertical = Math.sin(tilt)
  let required = 0
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (HALF_LENGTH + .14) - (centre?.x ?? 0), z = sz * (HALF_WIDTH + .14) - (centre?.z ?? 0)
    const along = x * dx + z * dz
    const span = Math.abs(x * dz - z * dx) / (aspect * .966)
    const margin = along > 0 ? 1 + 2 * (y - bottom) : 1 - 2 * (y + top)
    const high = Math.abs(along) * vertical / Math.max(.22, margin)
    required = Math.max(required, along * near + Math.max(span, high) / tan)
  }
  return required
}

// Place the four outer rail corners inside the title composition. Framing
// in projected coordinates keeps the nearest pocket clear of the menu even
// when the window changes from a phone in portrait to an ultrawide monitor.
function openingFrame(w: number, h: number, tall: boolean) {
  const aspect = w / h, square = clamp((1.56 - aspect) / .64, 0, 1)
  const px = tall ? -3.75 : -3.57, pz = tall ? .97 : 1.58 - .46 * square
  const rise = tall ? 1.6 : 1.39 + .43 * square
  const az = Math.atan2(pz, px), flat = Math.hypot(px, pz)
  const length = Math.hypot(flat, rise), tilt = Math.atan2(rise, flat)
  const dx = px / flat, dz = pz / flat
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (HALF_LENGTH + .14), z = sz * (HALF_WIDTH + .14)
    const along = dx * x + dz * z
    const depth = length - along * flat / length
    const u = (x * dz - z * dx) / depth, v = rise * along / (length * depth)
    left = Math.min(left, u)
    right = Math.max(right, u)
    top = Math.min(top, v)
    bottom = Math.max(bottom, v)
  }
  const l = tall ? .023 : clamp(.06 + (h < 510 ? 129 : 156) / w, .204, .326)
  const r = tall ? .977 : .966
  const scale = Math.min(aspect * (r - l) / (right - left), (tall ? .433 : .658) / (bottom - top))
  const x = (1 - l - r) / 2 + (left + right) / 2 * scale / aspect
  const y = .5 - (tall ? .89 : .969) + bottom * scale
  const fov = 2 * Math.atan(.5 / scale) / radians
  return { az, tilt, length, fov, x, y }
}

// Work in target-relative polar coordinates. A change of ends travels round
// the white instead of crossing straight through the table or flipping at zenith.
export function cameraRig(camera: THREE.PerspectiveCamera) {
  const focus = new THREE.Vector3(), goal = new THREE.Vector3()
  let yaw = 0, pitch = 0, distance = 0, ox = 0, oy = 0, previous = 0
  const up = new THREE.Vector3(0, 1, 0)
  let lookYaw = 0, lookPitch = 0, lastLift = 0
  let last = '', width = 0, height = 0
  let bearing: number | undefined
  let transition: {
    start: number, duration: number, yaw: number, pitch: number, span: number,
    focus: THREE.Vector3, ox: number, oy: number, fov: number,
    finalYaw: number, walk: boolean, approach: boolean
  } | undefined
  return (pose: Pose, w: number, h: number, now: number) => {
    const { zoom, mode } = pose
    const { cue, direction: d } = pose.station ?? pose
    const aspect = w / h, tall = aspect < .92
    let az = Math.atan2(-d.z, -d.x), tilt = pose.tilt
    let length: number, fov: number, x = 0, y = 0
    if (mode === 'home') {
      goal.set(0, .04, 0)
      const frame = openingFrame(w, h, tall)
      az = frame.az
      tilt = frame.tilt
      length = frame.length
      fov = frame.fov
      x = frame.x
      y = frame.y
    } else if (pose.editing) {
      az = (tall ? Math.PI : Math.PI / 2) + pose.azimuth
      tilt = clamp((tall ? 1.06 : .86) + (pose.tilt - .47) * 1.25, .41, 1.16)
      const top = clamp((h <= 515 ? 52 : 70) / h, .055, .17)
      const bottom = clamp((w < 720 ? 145 : 89) / h, .07, .34)
      y = (bottom - top) / 2 + .045
      fov = tall ? 43 : 39
      length = fit(az, tilt, aspect, fov, top, bottom, y) / zoom
      goal.set(0, R, 0)
    } else if (mode === 'cue') {
      // On a wide display reserve room for both the departure and the
      // near end of the cue. A portrait player still needs the larger ball.
      const wide = THREE.MathUtils.smoothstep(aspect, .92, 1.4)
      const wideReach = .387, reach = mix(.412, wideReach, wide)
      // Lift the head on an arc about the white from the very first
      // wheel tick. Neither a close ball nor a high bridge can zoom the
      // lens, push the white down the screen or alter the shot line.
      const anchor = pose.anchor ?? cue
      az += (pose.peek ?? 0) + (pose.station ? pose.azimuth : 0)
      goal.set(anchor.x, R, anchor.z)
      tilt += .092
      length = reach / (zoom * Math.cos(normalPitch + .092))
      const lens = 2 * Math.atan(halfFov(50.6) * wideReach / reach) / radians
      fov = Math.max(lens, 42 + 26 * (1.05 - aspect))
      const portrait = (1 - wide) * THREE.MathUtils.smoothstep(h, 335, 600)
      y = mix(-.076 - .07 * portrait, -.01, clamp((zoom - 1) / 1.8, 0, 1))
    } else if (tall && !pose.crouchInspect) {
      // In portrait a waist-high shot from behind the baulk cushion
      // compresses the bed into a strip. Give the fingers a larger target.
      az += pose.azimuth
      tilt = clamp(.93 + (pose.tilt - .47), .6, 1.12)
      fov = 53
      // Leave the score and replay controls above both far pockets, and
      // reserve the foot of the table for touch controls or a referee call.
      const top = clamp(108 / h, .108, .23)
      const bottom = clamp(154 / h, .17, .3)
      y = (bottom - top) / 2 + .052
      goal.set(0, R, 0)
      length = fit(az, tilt, aspect, fov, top, bottom, y, goal) / zoom
      const bias = clamp(zoom - 1, 0, .82)
      goal.set(cue.x * bias, R, cue.z * bias)
    } else if (!pose.crouchInspect) {
      az += pose.azimuth
      goal.set(0, R, 0)
      fov = Math.max(50.6, 2 * Math.atan(.75 / aspect) / radians)
      const eye = standingEye(az, pose.tilt, zoom)
      tilt = eye.pitch
      length = eye.distance
      y = -.011
    } else {
      // X is a deliberate, cloth-level check of the full line. Back up
      // only in this special view to let the player see both cushions.
      az += pose.azimuth
      const anchor = pose.anchor ?? cue
      goal.set(anchor.x, R, anchor.z)
      fov = tall ? 68 : 44
      const cos = Math.cos(az), sin = Math.sin(az)
      const end = 4.61, side = 3.66
      const limit = Math.min((end - Math.sign(cos) * goal.x) / Math.abs(cos),
        (side - Math.sign(sin) * goal.z) / Math.abs(sin))
      const halfWidth = Math.tan(fov * radians / 2) * aspect * .96
      let depth = 0, required = 0
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const dx = sx * (HALF_LENGTH + .134) - goal.x, dz = sz * (HALF_WIDTH + .134) - goal.z
        const across = Math.abs(dz * cos - dx * sin)
        const near = dx * cos + dz * sin
        depth = Math.max(depth, near + Math.max(tall ? .94 : 1.08, across / halfWidth))
        required = Math.max(required, across / (limit - near))
      }
      if (depth > limit) {
        depth = limit
        fov = Math.max(fov, 2 * Math.atan(required / (.96 * aspect)) / radians)
      }
      tilt = Math.atan2(.105 - R, depth)
      length = Math.hypot(depth, .105 - R) / zoom
    }
    const stance = mode + (pose.editing ? '-edit' : pose.crouchInspect ? '-inspect' : '')
    const resized = width !== w || height !== h
    // Save the player's requested bearing independently of the easing eye.
    const body = !pose.editing && (mode === 'table' || mode === 'cue') ? az : undefined
    const step = pose.turn && body !== undefined && bearing !== undefined ? wrap(body - bearing) : 0
    bearing = body
    // A new turn or a retry can put the white at the other end of the
    // table. An exponential correction spends a quarter of that journey
    // on its first frame. Ease both ends of this automatic walk instead.
    const deltaYaw = wrap(az - yaw)
    const travel = Math.abs(deltaYaw) + .7 * goal.distanceTo(focus)
    const walk = last === 'table' && last === stance && !transition && !previous &&
      !pose.turn && !pose.azimuth && travel > .32
    if (resized) transition = undefined
    else if (last !== stance || walk) {
      const approach = mode === 'cue' || last === 'cue'
      const duration = walk ? Math.min(760, 180 + 174 * travel) :
        approach ? pose.stanceDuration ?? (mode === 'cue' ? lowerMs : standMs) : 375
      transition = { start: walk ? now : now - (pose.stanceMs ?? 0),
        finalYaw: yaw + deltaYaw, walk, approach, duration: Math.max(1, duration),
        yaw, pitch, span: distance * halfFov(camera.fov), focus: focus.clone(), ox, oy, fov: camera.fov }
    }
    width = w
    height = h
    last = stance
    let moving = false
    if (transition) {
      const from = transition
      const t = clamp((now - from.start) / from.duration, 0, 1)
      const k = smooth(t)
      // Unwrap the destination against the previous destination. Reaching
      // the opposite end while holding A/D must not switch arc mid-walk.
      from.finalYaw += wrap(az - from.finalYaw)
      // Apply a player's step to both ends, including on the first frame
      // after W/S. Only the change of stance should ease in and out.
      from.yaw += step
      yaw = mix(from.yaw, from.finalYaw, k)
      pitch = mix(from.pitch, tilt, k)
      camera.fov = mix(from.fov, fov, k)
      const target = length * halfFov(fov)
      const span = from.span * (target / from.span) ** k
      distance = span / halfFov(camera.fov)
      // Move onto the line early, then bend down. A linear blend in world
      // space magnifies lateral displacement as the white grows. Correct
      // for perspective in both directions, including interrupted moves.
      const focusK = !from.approach ? k : mode === 'cue' ?
        1 - (1 - k) * span / from.span : k * span / target
      focus.lerpVectors(from.focus, goal, clamp(focusK, 0, 1))
      ox = mix(from.ox, x, k)
      oy = mix(from.oy, y, k)
      if (from.walk && !tall) {
        const eye = standingEye(yaw, pose.tilt, zoom)
        pitch = eye.pitch
        distance = eye.distance
      }
      if (t < 1) moving = true
      else transition = undefined
    } else {
      // Small changes track the player immediately. Ease only large moves
      // such as a new target on the other side of the cue ball.
      const error = Math.abs(deltaYaw) + Math.abs(tilt - pitch) + Math.abs(length - distance) / length +
        goal.distanceTo(focus) + Math.abs(camera.fov - fov) / 45 + Math.abs(x - ox) + Math.abs(y - oy)
      // Key travel already includes acceleration and braking. At low
      // frame rates a single step may span several degrees. Easing it
      // again would separate the cue from the centre of the screen.
      const lifting = mode === 'cue' && (pose.lift ?? 0) !== lastLift
      moving = !resized && !pose.turn && !lifting && error > (previous ? .0002 : .022)
      const dt = previous ? clamp(now - previous, 0, 80) : 16
      const k = moving ? 1 - Math.exp(-dt / (mode === 'cue' ? 24 : 57)) : 1
      focus.lerp(goal, k)
      // Assign the angle itself at rest. Repeatedly adding a wrapped 2π
      // residue otherwise toggles the last bit of the projection matrix.
      yaw = k === 1 ? az : yaw + deltaYaw * k
      pitch += (tilt - pitch) * k
      distance += (length - distance) * k
      ox += (x - ox) * k
      oy += (y - oy) * k
      camera.fov += (fov - camera.fov) * k
    }
    // Turn the head at a fixed eye position. Looking around must not
    // orbit the white, change the line of the shaft or alter a replay.
    const dy = (pose.lookYaw ?? 0) - lookYaw, dp = (pose.lookPitch ?? 0) - lookPitch
    // A one- or two-pixel mouse nudge from rest can land in a single
    // frame. Keep smoothing a larger drag until its residual is subpixel.
    const tracking = !resized && Math.abs(dy) + Math.abs(dp) > (previous ? .00012 : .0025)
    const dt = previous ? clamp(now - previous, 0, 100) : 16
    const response = tracking ? 1 - Math.exp(-dt / 46) : 1
    lookYaw += dy * response
    lookPitch += dp * response
    moving ||= tracking
    lastLift = pose.lift ?? 0
    previous = moving ? now : 0
    const depth = Math.cos(pitch) * distance
    camera.position.set(focus.x + Math.cos(yaw) * depth, focus.y + distance * Math.sin(pitch),
      focus.z + Math.sin(yaw) * depth)
    camera.lookAt(focus)
    if (lookYaw) camera.rotateOnWorldAxis(up, lookYaw)
    // Looking down while already raised must not rotate through vertical.
    const nod = Math.max(lookPitch, pitch - 1.16)
    if (nod) camera.rotateX(nod)
    camera.near = clamp(camera.position.y * .075, .012, .8)
    camera.setViewOffset(w, h, ox * w, oy * h, w, h)
    if (camera.position.y < diffuserY) camera.layers.enable(1)
    else camera.layers.disable(1)
    camera.updateMatrixWorld()
    return moving
  }
}
