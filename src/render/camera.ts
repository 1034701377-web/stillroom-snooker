import * as THREE from 'three'
import { clamp } from '../game/aim.ts'
import { HALF_LENGTH, HALF_WIDTH, RADIUS as R } from '../game/table.ts'
import type { Pose } from './view.ts'
import { glassHeight } from './room/paint.ts'
import { lowerMs, standMs } from './stroke.ts'

const radians = Math.PI / 180
const halfFov = (fov: number) => Math.tan(fov * radians * .5)
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const mix = THREE.MathUtils.lerp
const diagonal = 2 * Math.hypot(HALF_LENGTH, HALF_WIDTH)

// Angle from the white's centre to the crown of a ball a full diagonal
// away. This bound stays still when the player feathers past a pocket.
function farBallAngle(pitch: number, length: number) {
  return pitch - Math.atan2(length * Math.sin(pitch) - R, diagonal + length * Math.cos(pitch))
}

// Round the onset of a head movement over two degrees either side of
// the framing limit. This eases a sweep without adding input latency.
function excessAngle(angle: number) {
  const band = 2 * radians
  if (angle <= -band) return 0
  if (angle >= band) return angle
  return (angle + band) ** 2 / (4 * band)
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
  let lookYaw = 0, lookPitch = 0, framePitch = 0
  let last = '', width = 0, height = 0
  let bearing: number | undefined
  let transition: {
    start: number, duration: number, yaw: number, pitch: number, span: number,
    focus: THREE.Vector3, ox: number, oy: number, fov: number, framePitch: number,
    finalYaw: number, walk: boolean
  } | undefined
  return (pose: Pose, w: number, h: number, now: number) => {
    const { zoom, mode, follow } = pose
    const { cue, direction: d } = pose.station ?? pose
    const aspect = w / h, tall = aspect < .92
    let az = Math.atan2(-d.z, -d.x), tilt = pose.tilt
    let length: number, fov: number, x = 0, y = 0, aimUp = 0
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
      const flat = mode === 'top'
      az = (tall ? Math.PI : Math.PI / 2) + (flat ? 0 : pose.azimuth)
      tilt = flat ? Math.PI / 2 - .0001 : clamp((tall ? 1.22 : .98) + (pose.tilt - .47) * 1.55, .41, 1.52)
      const top = clamp((h <= 515 ? 52 : 70) / h, .055, .17)
      const bottom = clamp((w < 720 ? 145 : 89) / h, .07, .34)
      y = (bottom - top) / 2 + (flat ? 0 : .045)
      fov = flat ? 15 : tall ? 43 : 39
      length = fit(az, tilt, aspect, fov, top, bottom, y) / zoom
      goal.set(0, R, 0)
    } else if (mode === 'top') {
      az = tall ? Math.PI : Math.PI / 2
      tilt = Math.PI / 2 - .0001
      const margin = h <= 540 ? 64 : tall ? 128 : 82
      const usable = Math.max(.52, 1 - 2 * margin / h)
      const a = HALF_LENGTH + .14, b = HALF_WIDTH + .14
      fov = 15
      length = Math.max((tall ? a : b) / usable, (tall ? b : a) / (aspect - 20 / h)) /
        (Math.tan(fov * radians / 2) * zoom)
      const bias = clamp((zoom - 1) * .8, 0, .85)
      goal.set(cue.x * bias, R, cue.z * bias)
      y = tall ? .031 : 0
    } else if (follow) {
      az += pose.azimuth
      tilt = clamp(pose.tilt + .14, .35, 1.4)
      length = 3.75 / zoom
      goal.set(follow.x * .32, R, follow.z * .32)
      fov = tall ? 73 : 51
    } else if (mode === 'cue') {
      // On a wide display reserve room for both the departure and the
      // near end of the cue. A portrait player still needs the larger ball.
      const wide = THREE.MathUtils.smoothstep(aspect, .92, 1.4)
      const wideReach = .387, reach = mix(.412, wideReach, wide)
      const eye = reach / zoom
      const anchor = pose.anchor ?? cue
      const rise = Math.max(.082, eye * Math.tan(tilt + .092))
      // Keep the ball below centre as the player zooms. Orbit the eye around
      // the white during a peek, leaving the actual shot axis unchanged.
      az += (pose.peek ?? 0) + (pose.station ? pose.azimuth : 0)
      goal.set(anchor.x, R, anchor.z)
      tilt = Math.atan2(rise, eye)
      length = Math.hypot(eye, rise)
      // Keep reach × tan(fov / 2) constant as the eye moves forward.
      // A square window then has the same ball scale as a wide one.
      // Only a narrow portrait needs extra field to either side.
      const lens = 2 * Math.atan(halfFov(50.6) * wideReach / reach) / radians
      fov = Math.max(lens, 42 + 26 * (1.05 - aspect))
      // On a wide screen the centre ray passes just over the white.
      // Reserve more of the picture for the shot on a tall screen.
      const slope = Math.min(tilt, (pose.elevation ?? 0) + .177)
      const compact = 1 - THREE.MathUtils.smoothstep(h, 335, 600)
      const recenter = Math.max(compact, THREE.MathUtils.smoothstep(slope, .36, .77))
      y = mix(-.076 - .07 * (1 - wide) * (1 - recenter), -.01, clamp((zoom - 1) / 1.8, 0, 1))
      const white = .5 - y, margin = 2 * (white - .08)
      // When bridging over a ball, a fixed field of view can show the
      // shaft but lose the entire far half of the table. Share the extra
      // angle between looking up and widening the lens.
      if (slope > .37) {
        length = Math.min(length, .506 / zoom)
        const far = farBallAngle(slope, length)
        const extra = Math.max(0, far - Math.atan(margin * halfFov(fov)))
        aimUp = extra * (.30 + .18 * extra)
        fov = Math.max(fov, 2 * Math.atan(Math.tan(far - aimUp) / margin) / radians)
      }
      // A nearby red can raise the eye even when the shaft is level and
      // the long pot is clear. Look up just enough to keep that line in
      // view, without varying the lens as we turn. Leave room for the
      // ferrule and let an intentional close-up take over.
      if (tilt > slope && zoom < 1.5) {
        const top = Math.atan(margin * halfFov(fov))
        const limit = Math.atan(2 * (.75 - .02 * compact - white) * halfFov(fov))
        const required = farBallAngle(tilt, length) - top
        const lift = excessAngle(required - aimUp) - excessAngle(required - limit)
        aimUp += Math.min(lift, tilt - slope) * (1 - THREE.MathUtils.smoothstep(zoom, 1, 1.5))
      }
    } else if (tall && !pose.crouchInspect) {
      // In portrait a waist-high shot from behind the baulk cushion
      // compresses the bed into a strip. Give the fingers a larger target.
      az += pose.azimuth
      tilt = clamp(1.09 + (pose.tilt - .47) * 1.7, .6, 1.52)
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
    } else {
      az += pose.azimuth
      const anchor = pose.anchor ?? cue
      const orbit = clamp(Math.abs(wrap(pose.azimuth)) / 1.45, 0, 1)
      const bias = pose.crouchInspect ? 1 :
        (1 - orbit) * ((pose.anchor ? 0 : .55) + .35 * clamp(zoom - 1, 0, 1))
      goal.set(anchor.x * bias, R, anchor.z * bias)
      // At normal magnification the player stands on the centre line of
      // the table. A white near either long cushion must not crop a pocket.
      // At cloth level sight directly along the proposed shot. A player
      // looking across the spots should see whether the white clears a ball.
      const lateral = pose.crouchInspect ? 0 : (goal.z * d.x - goal.x * d.z) * clamp(2 - zoom, 0, 1)
      goal.x += lateral * d.z
      goal.z -= lateral * d.x
      fov = tall ? 68 : 44
      // Fit all four outside corners, including the near rail. The default
      // eye is below the suspended light. Vertical orbit can rise overhead.
      const cos = Math.cos(az), sin = Math.sin(az)
      // A portrait screen can run out of room behind the player. Widen
      // the lens only as much as needed to stay inside the near wall.
      const end = pose.crouchInspect ? 4.61 : 5.04
      const side = pose.crouchInspect ? 3.66 : 4.08
      const limit = Math.min((end - Math.sign(cos) * goal.x) / Math.abs(cos),
        (side - Math.sign(sin) * goal.z) / Math.abs(sin))
      const halfWidth = Math.tan(fov * radians / 2) * aspect * .96
      // At eye level the full horizontal span is projected. From a
      // standing position the downward tilt shortens the near edge.
      const shortening = pose.crouchInspect ? 0 : tall ? .16 : .246
      let depth = 0, required = 0
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const dx = sx * (HALF_LENGTH + .134) - goal.x, dz = sz * (HALF_WIDTH + .134) - goal.z
        const across = Math.abs(dz * cos - dx * sin)
        const near = dx * cos + dz * sin
        depth = Math.max(depth, near + Math.max(tall ? .94 : 1.08, across / halfWidth - shortening))
        required = Math.max(required, across / (limit - near))
      }
      if (depth > limit) {
        depth = limit
        fov = Math.max(fov, 2 * Math.atan(required / (.96 * aspect)) / radians)
      }
      const base = Math.atan2((pose.crouchInspect ? .105 : .778 + .185 * sin * sin) - R, depth)
      tilt = pose.crouchInspect ? base : clamp(base + (tilt - .47) * 1.19, .061, 1.43)
      const high = clamp((tilt - base) / .44, 0, 1)
      const compact = clamp((660 - h) / 220, 0, 1)
      y = pose.crouchInspect ? 0 : THREE.MathUtils.lerp(-.104 + .09 * compact, .105, high)
      const framed = fit(az, tilt, aspect, fov, .09, .103 + .111 * compact, y, goal)
      length = Math.max(depth / Math.cos(base), framed) / zoom
    }
    const stance = mode + (pose.editing ? '-edit' : pose.crouchInspect ? '-inspect' : '')
    const resized = width !== w || height !== h
    // The overhead camera and the editor have their own reference axes.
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
      !pose.turn && !pose.azimuth && !pose.follow && travel > .32
    if (resized) transition = undefined
    else if (last !== stance || walk) {
      // Capture the interpolated eye, even when W / S reverses a move.
      // At a fixed apparent size, the overhead camera is many metres
      // farther away. Interpolate the frustum span to avoid a dolly zoom.
      transition = { start: walk ? now : now - (pose.stanceMs ?? 0),
        finalYaw: yaw + deltaYaw, walk,
        duration: walk ? Math.min(760, 180 + 174 * travel) : mode === 'cue' ? lowerMs : last === 'cue' ? standMs :
          mode === 'top' || last.startsWith('top') ? 540 : 375,
        yaw, pitch, span: distance * halfFov(camera.fov), focus: focus.clone(), ox, oy, fov: camera.fov, framePitch }
    }
    width = w
    height = h
    last = stance
    let moving = false
    if (transition) {
      const from = transition
      const t = clamp((now - from.start) / from.duration, 0, 1)
      const k = t * t * (3 - 2 * t)
      focus.lerpVectors(from.focus, goal, k)
      // Unwrap the destination against the previous destination. Reaching
      // the opposite end while holding A/D must not switch arc mid-walk.
      from.finalYaw += wrap(az - from.finalYaw)
      // Apply a player's step to both ends, including on the first frame
      // after W/S. Only the change of stance should ease in and out.
      from.yaw += step
      yaw = mix(from.yaw, from.finalYaw, k)
      pitch = mix(from.pitch, tilt, k)
      framePitch = mix(from.framePitch, aimUp, k)
      camera.fov = mix(from.fov, fov, k)
      distance = from.span * (length * halfFov(fov) / from.span) ** k / halfFov(camera.fov)
      ox = mix(from.ox, x, k)
      oy = mix(from.oy, y, k)
      if (from.walk && zoom === 1) {
        const compact = clamp((660 - h) / 220, 0, 1)
        const top = tall ? clamp(108 / h, .108, .23) : .09
        const bottom = tall ? clamp(154 / h, .17, .3) : .103 + .111 * compact
        distance = Math.max(distance, fit(yaw, pitch, aspect, camera.fov, top, bottom, oy, focus))
      }
      if (t < 1) moving = true
      else transition = undefined
    } else {
      // Small changes track the player immediately. Ease only large moves
      // such as a new target on the other side of the cue ball.
      const error = Math.abs(deltaYaw) + Math.abs(tilt - pitch) + Math.abs(aimUp - framePitch) + Math.abs(length - distance) / length +
        goal.distanceTo(focus) + Math.abs(camera.fov - fov) / 45 + Math.abs(x - ox) + Math.abs(y - oy)
      // Key travel already includes acceleration and braking. At low
      // frame rates a single step may span several degrees. Easing it
      // again would separate the cue from the centre of the screen.
      moving = !resized && !pose.turn && error > (previous ? .0002 : .022)
      const dt = previous ? clamp(now - previous, 0, 80) : 16
      const k = moving ? 1 - Math.exp(-dt / (mode === 'cue' ? 24 : 57)) : 1
      focus.lerp(goal, k)
      // Assign the angle itself at rest. Repeatedly adding a wrapped 2π
      // residue otherwise toggles the last bit of the projection matrix.
      yaw = k === 1 ? az : yaw + deltaYaw * k
      pitch += (tilt - pitch) * k
      framePitch += (aimUp - framePitch) * k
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
    previous = moving ? now : 0
    const depth = Math.cos(pitch) * distance
    camera.position.set(focus.x + Math.cos(yaw) * depth, focus.y + distance * Math.sin(pitch),
      focus.z + Math.sin(yaw) * depth)
    camera.lookAt(focus)
    if (lookYaw) camera.rotateOnWorldAxis(up, lookYaw)
    if (lookPitch || framePitch) camera.rotateX(lookPitch + framePitch)
    camera.near = clamp(camera.position.y * .075, .012, .8)
    camera.setViewOffset(w, h, ox * w, oy * h, w, h)
    if (camera.position.y < glassHeight - .03) camera.layers.enable(1)
    else camera.layers.disable(1)
    camera.updateMatrixWorld()
    return moving
  }
}
