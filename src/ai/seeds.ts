// Stillroom adaptation of PCOL Snooker Enhancements turn-options,
// search-geometry and development-search. All speeds use this engine's units.
import type { Frame } from '../game/frame.ts'
import { BAULK, POCKETS } from '../game/table.ts'
import type { Ball, Point, Shot } from '../game/types.ts'
import { ballTransfer, cueSpeed, initialDirection, powerForSpeed, rollingDistance, SIDE_SPIN_GAIN, SLIDE_DECEL, speedForDistance, VERTICAL_SPIN_GAIN } from '../physics/index.ts'
import { canPlaceCue, COLOURS, inspect, nominate, placeCue, RED } from '../rules/index.ts'
import { banks, doubles } from './cushions.ts'
import { baulkOptions } from './safety.ts'
import { escapeLines } from './escapes.ts'
import { bankFan } from './rebounds.ts'
import { handSpots } from '../rules/geometry.ts'
import { clamp, cross, diameter, distance, dot, lanes, offset, options, pocketLine,
  rotate, thinLine, unit, worth } from './geometry.ts'
import type { Lane } from './geometry.ts'
import type { Plan, Setup } from './types.ts'

function stroke(direction: Point, power: number, vertical = 0): Shot {
  return { direction, power: clamp(power, .06, .91), elevation: .035, side: 0, vertical }
}

/** Correct squirt first. On a direct pot, also estimate the lateral
 * displacement accumulated as the tilted spin axis brings the ball to roll. */
export function withSide(plan: Plan, side: number, travel = 0): Plan {
  const v = cueSpeed(plan.shot.power, plan.shot.vertical, plan.shot.side)
  const shot = { ...plan.shot, side, power: powerForSpeed(v, plan.shot.vertical, side) }
  const tangent = initialDirection(shot)
  const squirt = Math.atan2(cross(tangent, shot.direction), dot(tangent, shot.direction))
  let curve = 0
  if (travel > 0 && shot.vertical * VERTICAL_SPIN_GAIN < 1) {
    const top = VERTICAL_SPIN_GAIN * shot.vertical
    const lateral = SIDE_SPIN_GAIN * side * Math.sin(shot.elevation) + top * Math.sin(squirt)
    const rollSpeed = v * (2.5 + top) / 3.5
    const slide = Math.min(travel, (v * v - rollSpeed ** 2) / (2 * SLIDE_DECEL))
    const endSpeed = Math.sqrt(v * v - 2 * SLIDE_DECEL * slide)
    // Lateral speed grows linearly during the slide, then stays at a
    // fixed fraction of the forward speed for the remaining roll.
    const drift = lateral * (v - endSpeed) / ((1 - top) * (v + endSpeed))
    curve = (slide * drift + (travel - slide) * lateral / (2.5 + top)) / travel
  }
  shot.direction = rotate(shot.direction, squirt - curve)
  return { ...plan, shot }
}

/** Invert sliding and then rolling distance for the desired arrival speed.
 * Initial slip depends on effective spin transfer. A cloth impulse
 * changes slip 3.5 times as quickly as it changes translational velocity. */
function initialSpeed(length: number, arrival = 0, vertical = 0) {
  const ratio = 1 - (1 - VERTICAL_SPIN_GAIN * vertical) / 3.5
  const slideOnly = Math.sqrt(arrival ** 2 + 2 * SLIDE_DECEL * length)
  if (ratio * slideOnly <= arrival) return slideOnly
  const distance = length + rollingDistance(arrival)
  const slip = (1 - ratio ** 2) / (2 * SLIDE_DECEL)
  let low = arrival / ratio, high = Math.min(slideOnly, speedForDistance(distance) / ratio)
  for (let i = 0; i < 12; i++) {
    const v = .5 * (low + high)
    if (slip * v ** 2 + rollingDistance(ratio * v) < distance) low = v
    else high = v
  }
  return .5 * (low + high)
}
const travelPower = (length: number) => powerForSpeed(initialSpeed(length))

export function prepare(frame: Frame, setup: Setup): Frame {
  let start = setup.placement ? placeCue(frame, setup.placement) : frame
  if (start.freeBall) start = nominate(start, setup.freeBall ?? null)
  if (setup.nomination !== undefined) start = nominate(start, setup.nomination)
  return start
}

function setupFor(frame: Frame, target: Ball, placement?: Point): Setup {
  const setup: Setup = {}
  if (placement) setup.placement = placement
  if (frame.freeBall && !(frame.ballOn & (1 << target.n))) setup.freeBall = target.i
  if (frame.ballOn === COLOURS) setup.nomination = target.i
  return setup
}

function opening(frame: Frame, reds: Ball[]): Plan[] {
  const shots: Plan[] = []
  const sides = [1, -1].map(sign => ({
    sign, placement: { x: BAULK - .052, z: sign * .178 },
    target: reds.reduce((a, b) => sign * b.z > sign * a.z ? b : a)
  }))
  for (const power of [.54, .51, .57, .48, .61]) {
    for (const thin of [.86, .78, .92]) {
      for (const { sign, placement, target } of sides) {
        if (!canPlaceCue(frame, placement)) continue
        const direction = thinLine(frame.balls, placement, target, thin * sign)
        if (direction) shots.push({ placement, kind: 'break', target: target.i, pocket: null,
          shot: stroke(direction, power, .16) })
      }
    }
  }
  for (const plan of shots.slice(0, 4)) {
    shots.push(withSide(plan, .36), withSide(plan, -.36))
  }
  return shots
}

export function placements(frame: Frame, on: Ball[]): (Point | undefined)[] {
  if (!frame.inHand) return [undefined]
  const positions: Point[] = []
  function add(p: Point) {
    if (canPlaceCue(frame, p) && !positions.some(q => distance(q, p) < .015)) positions.push(p)
  }
  const cue = frame.balls[0]
  add({ x: cue.x, z: cue.z })
  for (const sign of [1, -1]) {
    for (const [back, side] of [[.052, .178], [.004, .235], [.19, .18], [.255, .05], [.07, .05], [.2, 0]]) {
      add({ x: BAULK - back, z: sign * side })
    }
  }
  // Find the intersection of a straight potting line with a chord of the D.
  for (const target of on) {
    for (let p = 0; p < POCKETS.length; p++) {
      const { normal } = pocketLine(target, p)
      if (Math.abs(normal.x) < .001) continue
      for (const back of [.015, .145]) {
        const t = (BAULK - back - target.x) / normal.x
        if (t < -diameter) add(offset(target, normal, t))
      }
    }
  }
  if (!positions.length) for (const p of handSpots(frame.balls, 20)) {
    add(p)
    if (positions.length === 6) break
  }
  return positions
}

type Route = Lane & Setup

export function attack(route: Route, extra = .5, vertical = 0): Plan {
  const { target, pocket, cut, cueLength, direction, length, kind } = route
  const delivery = initialSpeed(length + extra)
  const impact = delivery / (ballTransfer(delivery) * cut)
  const power = powerForSpeed(initialSpeed(cueLength, impact, vertical), vertical)
  const { placement, freeBall, nomination } = route
  return { placement, freeBall, nomination, target: target.i, pocket, kind, shot: stroke(direction, power, vertical) }
}

function development(frame: Frame, routes: Route[]) {
  const reds = frame.balls.filter(b => b.active && b.n === 1)
  const clustered = reds.filter(b => reds.some(a => a !== b && distance(a, b) < .075))
  const result: Plan[] = []
  for (const route of routes.slice(0, 5)) {
    if (!clustered.length || route.kind !== 'attack') continue
    for (const follow of [.35, 0, -.42]) {
      const tangent = offset(route.direction, route.normal, follow * .5 - route.cut)
      const line = unit({ x: 0, z: 0 }, tangent)
      if (!clustered.some(b => {
        if (b === route.target) return false
        const v = offset(b, route.contact, -1), t = dot(v, line)
        return t > diameter && t < 1.6 && Math.abs(cross(line, v)) < .075
      })) continue
      const plan = attack(route, 1.4, follow)
      plan.shot.power = clamp(plan.shot.power + .065, .39, .69)
      result.push({ ...plan, kind: 'develop' })
    }
  }
  return result
}

function safeties(frame: Frame, on: Ball[], placement?: Point) {
  const cue = placement ?? frame.balls[0], plans: Plan[] = []
  const sorted = [...on].sort((a, b) => distance(cue, a) - distance(cue, b))
  if (!frame.inHand) {
    const touching = inspect(frame).touching
    const touchingOn = on.find(t => touching.includes(t.i))
    if (touchingOn) {
      const away = unit(touchingOn, cue)
      for (const angle of [0, -.5, .5, -1.16, 1.16]) {
        const direction = rotate(away, angle)
        if (touching.some(i => dot(direction, unit(cue, frame.balls[i])) > -.01)) continue
        plans.push({ ...setupFor(frame, touchingOn), kind: 'safety', target: touchingOn.i,
          pocket: null, shot: stroke(direction, travelPower(1.1)) })
      }
    }
  }
  for (const thin of [0, -.81, .81, -.48, .48, -.93, .93, -.989, .989]) {
    for (const target of sorted) {
      const length = distance(cue, target)
      if (length <= diameter + .00001) continue
      const direction = thinLine(frame.balls, cue, target, thin)
      if (!direction) continue
      const extra = thin === 0 ? .62 : Math.abs(thin) > .9 ? 2.6 : 1.65
      plans.push({ ...setupFor(frame, target, placement), target: target.i, kind: 'safety',
        pocket: null, shot: stroke(direction, travelPower(length + extra)) })
    }
  }
  return plans
}

export function escapePlans(frame: Frame, on = options(frame), placement = placements(frame, on)[0]) {
  const cue = placement ?? frame.balls[0], plans: Plan[] = []
  const sweep = (firm: boolean) => escapeLines(frame.balls, cue, on, firm, 14).map((line): Plan => {
    const { angle, target, effort } = line
    const shot = stroke({ x: Math.cos(angle), z: Math.sin(angle) },
      travelPower(Math.min(19, effort + .75)) + (firm ? .115 : 0))
    return { ...setupFor(frame, target, placement), target: target.i, kind: 'escape', pocket: null, shot }
  })
  const projected = bankFan(frame.balls, cue, on).map(({ shot, target }): Plan => ({
    ...setupFor(frame, target, placement), target: target.i, kind: 'escape', pocket: null, shot
  }))
  const regular = sweep(false), firm = sweep(true)
  const mirrored: Plan[][] = []
  for (const depth of [1, 2, 3]) {
    const routes = banks(frame.balls, cue, on, depth).slice(0, depth === 1 ? 10 : 6)
    const paths = routes.map(({ target, direction, length }): Plan => ({
      ...setupFor(frame, target, placement), target: target.i, kind: 'escape',
      pocket: null, shot: stroke(direction, travelPower(length + .92))
    }))
    const variants: Plan[] = []
    // Long escapes need enough residual side to survive the first rail.
    const side = depth === 1 ? .32 : .52
    for (const plan of paths.slice(0, 2)) variants.push(withSide(plan, side), withSide(plan, -side))
    mirrored.push([...paths.slice(0, 2), ...variants, ...paths.slice(2)])
  }
  // Do not let the first cushion or the first speed consume the budget.
  const routes = [projected, regular, mirrored[0], firm, mirrored[1], mirrored[2]]
  for (let i = 0; i < Math.max(...routes.map(r => r.length)); i++) {
    for (const group of routes) if (group[i]) plans.push(group[i])
  }
  for (const deviation of [.016, -.016, .032, -.032]) {
    for (const plan of plans.slice(0, 6)) {
      plans.push({ ...plan, shot: { ...plan.shot, direction: rotate(plan.shot.direction, deviation) } })
    }
  }
  if (!plans.length) {
    // Even an entirely surrounded player has to play a stroke. Try to leave
    // via gaps tangential to the blockers before conceding a penalty.
    const target = on[0]
    for (let i = 0; i < 32; i++) {
      plans.push({ ...setupFor(frame, target, placement), target: target.i, kind: 'escape', pocket: null,
        shot: stroke(rotate(unit(cue, target), Math.PI * i / 16), .42) })
    }
  }
  return plans
}

/** Preserve independent targets before trying many variants of the same lane. */
export function diverse<T>(plans: T[], key: (item: T) => string | number) {
  const buckets = new Map<string | number, T[]>()
  for (const p of plans) {
    const k = key(p)
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k)!.push(p)
  }
  const result: T[] = []
  for (let i = 0; result.length < plans.length; i++) {
    for (const group of buckets.values()) if (i < group.length) result.push(group[i])
  }
  return result
}

export function seeds(frame: Frame, angle: number) {
  const on = options(frame)
  if (!on.length) return []
  if (frame.inHand && !frame.last && frame.ballOn === RED && on.length === 15) {
    const initial = opening(frame, on)
    if (initial.length) return initial
  }
  const positions = placements(frame, on), routes: Route[] = [], safety: Plan[] = []
  for (const placement of positions) {
    const cue = placement ?? frame.balls[0]
    const direct = lanes(frame, cue, on, true, angle)
    for (const line of direct) routes.push({ ...line, ...setupFor(frame, line.target, placement) })
    const controls = safeties(frame, on, placement)
    safety.push(...(placement ? controls.slice(0, 6) : controls))
  }
  if (!safety.length && !routes.length) return escapePlans(frame, on, positions[0])
  const rank = (r: Route) => r.quality * (2 + worth(frame, r.target))
  routes.sort((a, b) => rank(b) - rank(a))
  if ((routes[0]?.quality ?? 0) < .22) {
    const placement = positions[0]
    for (const line of doubles(frame.balls, placement ?? frame.balls[0], on).slice(0, 3)) {
      routes.push({ ...line, ...setupFor(frame, line.target, placement) })
    }
  }
  const attacks = diverse(routes, r => r.target.i).slice(0, 9)
  const controls = diverse(safety, p => p.target).slice(0, 18)
  const develops = development(frame, attacks)
  const result: Plan[] = []
  let i = 0
  for (const [extra, vertical] of [[.5, 0], [.23, .24], [1.05, -.34], [1.8, .13], [.85, .48]]) {
    for (let j = 0; j < attacks.length; j++) {
      result.push(attack(attacks[j], extra, vertical))
      if (j % 2 === 0 && i < controls.length) result.push(controls[i++])
    }
    if (develops.length) result.push(develops.shift()!)
  }
  // A firmer cut can use the cushion to widen or check the position line.
  for (const route of attacks.filter(r => r.cut < .97).slice(0, 2)) {
    const plan = attack(route, 1.4, .12)
    result.push(withSide(plan, .42, route.cueLength), withSide(plan, -.42, route.cueLength))
  }
  result.push(...controls.slice(i))
  for (const p of controls) {
    result.push({ ...p, shot: stroke(p.shot.direction, p.shot.power + .075, .25) })
  }
  // Keep the strongest direct pot first on short budgets. Interleave
  // long safeties with attacks rather than postponing them until the end.
  const returns = baulkOptions(frame, on, attacks)
  const first = (attacks[0]?.quality ?? 0) > .28 ? 10 : 2
  for (let j = 0; j < returns.length; j += 4) {
    result.splice(first + j * 2, 0, ...returns.slice(j, j + 4))
  }
  // A centre line can run straight into the edge of a snooker. Keep a real
  // cushion route available when all visible direct contacts are very thin.
  if (safety.length < 4 && !routes.length) result.push(...escapePlans(frame, on, positions[0]))
  return result
}
