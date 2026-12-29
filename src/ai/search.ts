// Adapted from PCOL Snooker Enhancements tactical-policy, candidate-search
// and continuation-planner. Search and actual play use one simulator/referee.
import { cueLift } from '../game/aim.ts'
import type { Frame } from '../game/frame.ts'
import { HALF_LENGTH } from '../game/table.ts'
import type { Point, Simulation } from '../game/types.ts'
import { simulate, type CueContact } from '../physics/index.ts'
import { handSpots, snooker } from '../rules/geometry.ts'
import { COLOURS, inspect, RED, remainingPoints, respond, settle, targets } from '../rules/index.ts'
import { clamp, diameter, distance, lanes, layout, railGap, rotate, worth } from './geometry.ts'
import { deliver, executeCandidate, execution, newProfile } from './profile.ts'
import type { Execution } from './profile.ts'
import { FOUL } from '../rules/stroke.ts'
import { approach } from './escapes.ts'
import { returnPace } from './safety.ts'
import { attack, diverse, escapePlans, placements, prepare, seeds, withSide } from './seeds.ts'
import type { Candidate, Plan, TurnDecision, TurnRequest } from './types.ts'

function choice(frame: Frame): TurnDecision['choice'] {
  const actions = frame.actions
  if (actions.includes('award-free')) {
    // Recheck both extremes of every ball on. A single clear placement
    // anywhere in the D defeats the claim, including around its perimeter.
    const spots = frame.inHand ? handSpots(frame.balls, 24) : [frame.balls[0]]
    let blocked = false
    for (const p of spots) {
      if (!snooker(frame.balls, frame.ballOn, p).snookered) return 'no-free'
      blocked = true
    }
    return blocked ? 'award-free' : 'no-free'
  }
  if (actions.includes('take')) {
    const start = respond(frame, 'take'), on = targets(start)
    return placements(start, on).some(p => (lanes(start, p!, on)[0]?.quality ?? 0) > .4) ? 'take' : 'pass'
  }
  if (actions.includes('play-on')) {
    const current = respond(frame, 'play-on')
    const chance = layout(current)
    if (current.freeBall || current.inHand || chance.quality >= .28) return 'play-on'
    if (actions.includes('replace')) {
      const original = respond(frame, 'replace')
      const replay = layout(original)
      if (original.misses >= 2 || replay.hidden || replay.quality + .06 < chance.quality) return 'replace'
    }
    return chance.hidden || chance.quality < .08 ? 'play-again' : 'play-on'
  }
  const state = inspect(frame)
  if (state.canConcede && !frame.freeBall) {
    const excess = frame.scores[1 - frame.player] - frame.scores[frame.player] - state.remaining
    if (excess >= 13 || (excess > 7 && state.remaining <= 13)) return 'concede'
  }
}

interface Attempt {
  plan: Plan
  loss: number
  line: ReturnType<typeof approach>
}

function escapeCorrections(misses: Attempt[], scale: number) {
  const result: Plan[] = []
  for (const { plan, line } of misses.sort((a, b) => a.loss - b.loss)) {
    const angle = line.correction
    if (line.travelled < .085 || !angle || Math.abs(angle) > .18) continue
    const direction = rotate(plan.shot.direction, angle * scale)
    if (result.some(p => distance(p.shot.direction, direction) < .0004 &&
      Math.abs(p.shot.power - plan.shot.power) < .005)) continue
    result.push({ ...plan, kind: 'escape', pocket: null, shot: { ...plan.shot, direction } })
    if (result.length === 4) break
  }
  return result
}

interface Trial {
  line?: Attempt['line']
  candidate: Candidate
  start: Frame
  after: Frame
  next: ReturnType<typeof layout>
  samples: number[]
  scored: number
}

function evaluate(frame: Frame, plan: Plan, after: Frame, sim: Simulation, skill: Execution) {
  const score = after.last!.score
  const next = layout(after, score > 0 ? skill.angle : skill.opponentAngle)
  const cue = after.balls[0]
  const predicted: Candidate['predicted'] = {
    score, foulCode: after.last!.foulCode, firstHits: sim.firstHits, potted: sim.potted,
    cue: sim.balls[0].active ? { x: cue.x, z: cue.z } : null,
    nextTarget: next.best?.target.i ?? null, hidden: next.hidden
  }
  function utility() {
    if (after.winner !== null) return after.winner === frame.player ? 22 : -22
    if (score < 0) return score - 6 - Number(after.inHand) - Number(after.freeBall)
    const actor = frame.player
    const margin = after.scores[actor] - after.scores[1 - actor]
    const remaining = remainingPoints(after)
    const trailing = -margin > remaining
    const potential = next.best ? (2.8 + worth(after, next.best.target)) * next.quality + .9 * next.alternative : 0
    const rail = clamp(1 - railGap(cue) / .18)
    if (score > 0) {
      const position = potential - .75 * rail - (next.hidden ? 2.6 : 0)
      const opened = plan.kind === 'develop' && next.quality > .18 &&
        sim.events.some(e => e.kind === 'ball' && e.j !== undefined &&
          frame.balls[e.i].n === 1 && frame.balls[e.j].n === 1)
      const development = opened ? .9 : 0
      const clinch = margin > remaining ? 1.25 : 0
      return (score + .75 + position + development) * (trailing ? .45 : 1) + clinch
    }
    const baulk = .5 - cue.x / (2 * HALF_LENGTH)
    const nearest = Math.min(...targets(after).map(t => distance(t, cue)))
    const hidden = next.hidden ? (trailing ? 7 : 1.75) : 0
    // A long leave has to protect the white from EVERY red, including a
    // loose one in baulk. An easy pot for the opponent erases the bonus.
    const reds = after.ballOn === RED
    const separation = clamp((nearest - .53) / 1.52)
    const deep = clamp((baulk - .48) / .39)
    const safe = clamp(1 - 3.5 * next.quality - 1.6 * next.alternative)
    const covered = reds && safe && !!snooker(after.balls, RED).snookered
    // A short leave among reds can look deceptively good to a direct-pot
    // search. Without a colour for cover, combinations and containing
    // replies are available even when there is no clear pocket line.
    const close = covered || next.hidden ? 0 : clamp((.82 - nearest) / .7)
    // A genuine snooker is valuable even when no direct pot was available
    // anyway: the opponent must first find a legal route to a red.
    const contain = reds
      ? .31 * rail + .42 * separation + .11 * baulk + safe * (1.16 * deep * separation + (covered ? 1 : 0)) - .68 * close
      : .6 * rail + .55 * clamp(nearest / 2) + .25 * baulk
    const opening = plan.kind === 'break' ? 4 * (baulk - .6) : 0
    const leak = potential * (margin > 0 ? 1.2 : 1)
    return hidden + contain + opening - leak - .45
  }
  const value = utility()
  return { predicted, next, value }
}

function aggregate(trial: Trial, risk: number) {
  const values = trial.samples
  const mean = values.reduce((a, b) => a + b) / values.length
  trial.candidate.value = mean - risk * (mean - Math.min(...values))
  // Break close calls between long escapes in favour of fuller contact.
  // Do not change the player's delivery error or retry a missed stroke.
  if (trial.line && trial.line.rails >= 2 && trial.candidate.kind === 'escape') {
    const { travelled, correction } = trial.line
    const edge = clamp(Math.abs(correction) * travelled / diameter)
    trial.candidate.value -= .2 * edge * edge
  }
  trial.candidate.trials = values.length
}

/** One bounded search, intended to run in the dedicated module worker. */
export function chooseTurn(request: TurnRequest): TurnDecision {
  const begin = performance.now()
  const elapsed = () => performance.now() - begin
  const { frame } = request
  if (frame.winner !== null || !frame.ballOn) throw new Error('Frame complete')
  const action = choice(frame)
  if (action) return { choice: action, kind: 'decision', shortlist: [], trials: 0, elapsedMs: elapsed() }
  const maxTrials = Math.max(1, Math.floor(request.maxTrials ?? 96))
  const budget = request.budgetMs ?? 900
  const skill = execution(request.profile ?? newProfile(), request.difficulty)
  const lead = frame.scores[frame.player] - frame.scores[1 - frame.player]
  const risk = frame.misses >= 2 ? .35 : .08 + .13 * clamp(lead / Math.max(1, remainingPoints(frame)))
  let count = 0
  function room(fraction = 1, runs = 1) {
    if (!count) return true
    if (count + runs > Math.ceil(maxTrials * fraction)) return false
    const used = elapsed()
    return used + (used / count) * runs < budget * fraction
  }
  const plans = seeds(frame, skill.angle)
  const trials: Trial[] = [], misses: Attempt[] = []
  const probeAt = Math.min(10, Math.max(1, Math.ceil(maxTrials * .25)))
  const stages = new Map([[5, 1], [13, .68], [22, 1.24], [36, .95], [51, .5], [67, 1.5]])
  let legal = false, swept = plans.some(p => p.kind === 'escape')
  function probe(plan: Plan) {
    const start = prepare(frame, plan)
    plan.shot.elevation = cueLift(start.balls, plan.shot)
    const contacts: CueContact[] | undefined = !legal || plan.kind === 'escape' ? [] : undefined
    const sim = simulate(start.balls, plan.shot, { record: false, contacts })
    const after = settle(start, plan.shot, sim)
    count++
    const result = evaluate(frame, plan, after, sim, skill)
    const { predicted, next } = result
    let value = result.value
    if (!predicted.foulCode) legal = true
    const line = contacts && approach(start.balls[0], start.balls[plan.target], contacts, sim.balls[0])
    if (!legal && line) {
      // Keep misses outside of the legal shortlist. If every route fails,
      // favour the closest honest attempt before the first obstruction.
      const unsafe = FOUL.CUE_POTTED | FOUL.OFF_TABLE | FOUL.JUMP | FOUL.PUSH | FOUL.DOUBLE_HIT
      const loss = line.gap + .04 * Math.abs(predicted.score) + (predicted.foulCode & unsafe ? 1 : 0)
      misses.push({ plan, line, loss })
      value -= 5 * loss
    }
    const trial = { line, candidate: { ...plan, predicted, value, trials: 1 }, start, after, next,
      samples: [value], scored: Number(predicted.score > 0) }
    trials.push(trial)
    return { trial, line, sim }
  }

  let positionPairs = 0, paceTrials = 0
  const returnLines = new Map<Point, Candidate>()
  const escapes: Omit<Attempt, 'loss'>[] = []
  for (const [index, plan] of plans.entries()) {
    if (!room(legal ? .53 : .87)) break
    const { trial, line, sim } = probe(plan)
    const { start, after, candidate: { predicted } } = trial
    if (!legal) {
      if (!swept && (count >= probeAt || index + 1 === plans.length) && room(.87)) {
        plans.splice(index + 1, 0, ...escapePlans(frame))
        swept = true
      }
      if (swept && stages.has(count)) {
        plans.splice(index + 1, 0, ...escapeCorrections(misses, stages.get(count)!))
      }
    } else if (plan.kind === 'escape' && !predicted.foulCode && line && line.rails) {
      escapes.push({ plan, line })
    }
    if (paceTrials < 2) {
      const pace = returnPace(returnLines, trial.candidate)
      if (pace) { plans.splice(index + 1, 0, pace); paceTrials++ }
    }
    // Spend at most six trials on running/check side, only for routes
    // where a successful pot actually takes the white to a cushion.
    if (positionPairs < 3 && plan.pocket !== null && !plan.shot.side && predicted.score > 0 && after.winner === null &&
        sim.events.some(e => e.i === 0 && e.kind === 'cushion')) {
      const travel = distance(start.balls[0], start.balls[plan.target]) - 2 * start.balls[0].r
      plans.splice(index + 1, 0, withSide(plan, .38, travel), withSide(plan, -.38, travel))
      positionPairs++
    }
  }
  if (!trials.length) throw new Error('No ball on')

  // A grazing three-rail hit can vanish under very small speed errors.
  // First centre the thinnest hits. Change the speed and the point
  // where sliding gives way to roll, then correct each measured path.
  if (escapes.length && escapes.length < 5 && room(.64)) {
    const routes = escapes.sort((a, b) => Math.abs(b.line.correction) - Math.abs(a.line.correction))
    for (const [top, change] of [[0, 0], [.24, .07], [.24, .035], [0, .035], [-.18, -.035], [.46, -.07], [0, -.035]]) {
      for (const {plan, line} of routes) {
        if (!room(.64)) break
        const shot = { ...plan.shot, vertical: top, power: clamp(plan.shot.power + change, .06, .91) }
        const observed = change ? probe({ ...plan, shot }).line : line
        if (!observed || !room(.64)) break
        const angle = observed.correction
        if (Math.abs(angle) > .1 || Math.abs(angle) < .00035) continue
        probe({ ...plan, shot: { ...shot, direction: rotate(shot.direction, angle) } })
      }
    }
  }

  // Compare independent routes before re-testing small variations. Keep a
  // defensive alternative even if all the top nominal results were pots.
  const order = (a: Trial, b: Trial) => b.candidate.value - a.candidate.value
  const ranked = trials.filter(t => !legal || !t.candidate.predicted.foulCode).sort(order)
  const lanes = diverse(ranked, t => [t.candidate.target, t.candidate.pocket, t.candidate.kind].join('/'))
  // Preserve a robust option for each cushion count. Judging on the
  // leave alone can discard the only reliable route before testing it.
  const centred = new Map<number, Trial>()
  for (const trial of ranked) {
    const line = trial.line
    if (!line?.rails || trial.candidate.kind !== 'escape') continue
    const current = centred.get(line.rails)
    if (!current || Math.abs(line.correction) < Math.abs(current.line!.correction)) centred.set(line.rails, trial)
  }
  const safety = ranked.filter(t => t.candidate.pocket === null && !t.candidate.predicted.score)
  const defences = safety.slice(0, 1)
  if (returnLines.size) {
    // Include a second path home. A nominal snooker or a fluked red is
    // unlikely to survive every aim and pace sample on a long safety.
    const first = defences[0]?.candidate
    const second = safety.find(({ candidate: c }) => c.kind === 'safety' && (c.predicted.cue?.x ?? 0) < -.7 &&
      (c.target !== first?.target || distance(c.shot.direction, first.shot.direction) > .001))
    if (second) defences.push(second)
    // A white under a colour can have a very narrow pace window. Preserve
    // a deep return as well, so that it faces the same delivery errors.
    const deep = safety.find(t => !defences.includes(t) && t.candidate.kind === 'safety' &&
      (t.candidate.predicted.cue?.x ?? 0) < -.9 * HALF_LENGTH)
    if (deep) defences.push(deep)
  }
  const pool = [...new Set([...ranked.slice(0, 2), ...centred.values(), ...defences, ...lanes])].slice(0, 6)
  // Each new sample has its opposite. A partial round cannot promote a
  // candidate on a single fortunate error, or displace a tested route solely
  // because a slower device did not have time to sample the remaining lanes.
  const verified = (t: Trial) => Number(t.samples.length > 1)
  const compare = (a: Trial, b: Trial) => verified(b) - verified(a) || order(a, b)
  for (let pair = 0; legal && pair < 5; pair++) {
    pool.sort(compare)
    // Save the closing trials for the next ball after a deliberate pot.
    // On an uncertain red, spend them instead on the two best defences.
    const defence = pair >= 3
    if (defence && (!returnLines.size || pool[0].candidate.kind !== 'safety')) break
    const finalists = defence ? pool.slice(0, 2) : pool
    for (const trial of finalists) {
      if (!room(escapes.length || defence ? 1 : .9, 2)) break
      for (let i = 0; i < 2; i++) {
        const shot = deliver(frame, trial.candidate, skill, Math.random, 2 * pair + i)
        const sim = simulate(trial.start.balls, shot, { record: false })
        const after = settle(trial.start, shot, sim)
        count++
        trial.samples.push(evaluate(frame, trial.candidate, after, sim, skill).value)
        trial.scored += Number(after.last!.score > 0)
      }
      aggregate(trial, risk)
    }
  }

  // Validate the next colour or red against a real follow-up, including
  // respots, before rewarding a promising continuation.
  pool.sort(compare)
  for (const trial of pool) {
    const { candidate, next, after } = trial
    if (!room() || !next.best || candidate.predicted.score <= 0 || candidate.pocket === null || after.actions.length) continue
    const nomination = after.ballOn === COLOURS ? next.best.target.i : undefined
    const follow = attack({ ...next.best, nomination })
    const before = prepare(after, follow)
    follow.shot.elevation = cueLift(before.balls, follow.shot)
    const sim = simulate(before.balls, follow.shot, { record: false })
    const result = settle(before, follow.shot, sim)
    const confidence = trial.scored / trial.samples.length
    candidate.value += confidence * (result.last!.score > 0 ? .65 : -1.2 * next.quality)
    candidate.trials++
    count++
  }
  const shortlist = pool.sort(compare).map(t => t.candidate)
  const best = shortlist[0], shot = executeCandidate(request, best)
  return {
    shot, kind: best.kind, placement: best.placement, nomination: best.nomination,
    freeBall: best.freeBall, shortlist, trials: count, elapsedMs: elapsed()
  }
}
