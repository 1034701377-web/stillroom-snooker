// Port of PCOL Snooker Enhancements opponent-model and shot-skill.
// The five angular hypotheses are a local difficulty model, not a player rating.
import { cueLift } from '../game/aim.ts'
import type { Frame } from '../game/frame.ts'
import { POCKETS } from '../game/table.ts'
import type { Shot, Simulation } from '../game/types.ts'
import { directAttack, placeCue } from '../rules/index.ts'
import { clamp, diameter, distance, dot, layout, pocketLine, railGap, rotate, tolerance, visible, options } from './geometry.ts'
import type { Difficulty, Plan, TurnRequest } from './types.ts'

const key = 'stillroom.ai.v1'
const hypotheses = [.0004, .0008, .0016, .0032, .0064]
const prior = [.10, .35, .35, .15, .05]
const baseAngle = .0010098

function cell() {
  return { slow: hypotheses.map(() => 0), recent: hypotheses.map(() => 0), attempts: 0, pots: 0, weight: 0 }
}
function dimension() {
  return { sum: 0, weight: 0 }
}
export function newProfile() {
  return {
    version: 1, seen: 0,
    global: cell(), standard: cell(), long: cell(),
    position: dimension(), escape: dimension(), safety: dimension()
  }
}
export type PlayerProfile = ReturnType<typeof newProfile>

export function loadProfile(): PlayerProfile {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null') as PlayerProfile | null
    if (data?.version === 1 && Number.isFinite(data.seen) &&
        [data.global, data.standard, data.long].every(c =>
          [c.slow, c.recent].every(a => a.length === hypotheses.length && a.every(Number.isFinite)) &&
          Number.isFinite(c.weight)) &&
        [data.position, data.escape, data.safety].every(d => Number.isFinite(d.sum) && Number.isFinite(d.weight))) {
      return data
    }
  } catch {
    // Browser storage may be blocked, or its contents may have been edited.
  }
  return newProfile()
}

function residual(d: ReturnType<typeof dimension>, value: number) {
  d.sum = d.sum * .97 + value
  d.weight = d.weight * .97 + 1
}
const adjustment = (d: ReturnType<typeof dimension>) => clamp(d.sum / (10 + d.weight), -.25, .25)

function factor(length: number, cut: number, rail: number) {
  return 1 + .5 * length + 2 * (1 - clamp(cut)) + rail
}

/** Pure update. The intended pot is inferred solely from the pre-stroke table. */
export function observeShot(profile: PlayerProfile, before: Frame, shot: Shot, simulation: Simulation, after: Frame) {
  const intent = directAttack(before, shot)
  const updated = structuredClone(profile)
  updated.seen++
  const cue = before.balls[0]
  const legal = after.last?.foulCode === 0
  if (!visible(before.balls, cue, options(before))) {
    residual(updated.escape, Number(legal) - .5)
  } else if (legal && after.winner === null) {
    if ((after.last?.score ?? 0) > 0) residual(updated.position, layout(after).quality - .4)
    else if (!intent) residual(updated.safety, .25 - layout(after).quality)
  }
  if (!intent) return updated
  const { targetIndex, pocketIndex, cut } = intent
  const target = before.balls[targetIndex]
  const { width, aim } = pocketLine(target, pocketIndex)
  const cueLength = Math.max(.005, distance(cue, target) - diameter * cut)
  const allowance = tolerance(cueLength, distance(target, aim), cut, width)
  const difficulty = factor(cueLength, cut, clamp(1 - railGap(cue) / .08))
  const success = simulation.potted.includes(targetIndex)
  const weight = .65
  for (const c of [updated.global, intent.long ? updated.long : updated.standard]) {
    for (let i = 0; i < hypotheses.length; i++) {
      const p = clamp(allowance / (Math.sqrt(3) * hypotheses[i] * difficulty), .03, .97)
      const logLikelihood = weight * Math.log(success ? p : 1 - p)
      c.slow[i] = .98 * c.slow[i] + logLikelihood
      c.recent[i] = .80 * c.recent[i] + logLikelihood
    }
    c.weight = .98 * c.weight + weight
    c.attempts++
    c.pots += Number(success)
  }
  return updated
}

/** Called only for human strokes in solo play when Record Shots is enabled. */
export function recordShot(before: Frame, shot: Shot, simulation: Simulation, after: Frame) {
  const profile = observeShot(loadProfile(), before, shot, simulation, after)
  try {
    localStorage.setItem(key, JSON.stringify(profile))
  } catch {
    // A storage quota must not interrupt the frame.
  }
  return profile
}

function estimate(c: ReturnType<typeof cell>) {
  const logs = hypotheses.map((_, i) => Math.log(prior[i]) + .7 * c.slow[i] + .3 * c.recent[i])
  const peak = Math.max(...logs)
  const weights = logs.map(x => Math.exp(x - peak))
  const sum = weights.reduce((a, b) => a + b)
  const mean = weights.reduce((s, w, i) => s + w * Math.log(hypotheses[i]), 0) / sum
  const variance = weights.reduce((s, w, i) => s + w * (Math.log(hypotheses[i]) - mean) ** 2, 0) / sum
  return mean - .5 * Math.sqrt(variance)
}

export function execution(profile: PlayerProfile, difficulty: Difficulty) {
  const confidence = profile.global.weight / (profile.global.weight + 12)
  const scale = { easy: 1.5, matched: 1, challenge: 2 / 3 }[difficulty]
  const global = estimate(profile.global)
  function angleFor(c: ReturnType<typeof cell>) {
    const trust = c.weight / (c.weight + 8)
    const expected = (1 - trust) * global + trust * estimate(c)
    const blended = Math.exp((1 - confidence) * Math.log(baseAngle) + confidence * expected)
    return clamp(blended * scale, .0002, .0128)
  }
  return {
    angle: angleFor(profile.standard), longAngle: angleFor(profile.long),
    power: .00972 * (1 - adjustment(profile.position)), vertical: .0216,
    escape: 1 - adjustment(profile.escape), safety: 1 - adjustment(profile.safety),
    opponentAngle: clamp(Math.exp(global), .0004, .0064), confidence
  }
}
export type Execution = ReturnType<typeof execution>

// Nominal variants are compared on the same paired execution errors. Actual
// delivery uses independent draws, even when every trial of a pot succeeded.
const pairs = [[.25, .25, .75], [1 / 12, 7 / 12, 5 / 12], [5 / 12, 1 / 12, 1 / 12]]
export function deliver(frame: Frame, plan: Plan, skill: Execution, random: () => number, sample?: number): Shot {
  const { shot, pocket } = plan, target = frame.balls[plan.target]
  const balls = plan.placement ? placeCue(frame, plan.placement).balls : frame.balls
  const cue = balls[0]
  const length = distance(cue, target)
  const rail = clamp(1 - railGap(cue) / .08)
  const cut = pocket === null || plan.kind === 'double' || plan.kind === 'plant'
    ? 1 : dot(shot.direction, pocketLine(target, pocket).normal)
  const travel = length + (pocket === null ? 0 : distance(target, POCKETS[pocket]))
  const sigma = travel > 2 ? skill.longAngle : skill.angle
  const control = plan.kind === 'escape' ? skill.escape : plan.kind === 'safety' ? skill.safety : 1
  function error(axis: number) {
    if (sample === undefined) return (random() * 2 - 1) * Math.sqrt(3)
    const x = pairs[Math.floor(sample / 2) % pairs.length][axis]
    return (sample % 2 ? 1 - 2 * x : 2 * x - 1) * Math.sqrt(3)
  }
  const stroke = {
    ...shot,
    direction: rotate(shot.direction, error(0) * sigma * factor(length, cut, rail) * control),
    power: clamp(shot.power + error(1) * skill.power * (1 + .25 * length + shot.power + rail * .5), .045, 1),
    vertical: clamp(shot.vertical + error(2) * skill.vertical * (1 + shot.power + rail), -.9, .9)
  }
  // Both aim and tip height change the shaft's clearance behind the white.
  stroke.elevation = cueLift(balls, stroke)
  return stroke
}

export function executeCandidate(request: TurnRequest, plan: Plan) {
  const skill = execution(request.profile ?? newProfile(), request.difficulty)
  let state = request.seed ?? 0
  const random = request.seed === undefined ? Math.random : () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
  return deliver(request.frame, plan, skill, random)
}
