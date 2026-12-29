import type { Frame, Response, Statistics } from '../src/game/frame.ts'
import { RADIUS } from '../src/game/table.ts'
import { canPlaceCue, nominate, validateShot } from '../src/rules/index.ts'
import { TOKEN, type Action, type Aim } from '../src/net/protocol.ts'

const responses: Response[] = [
  'play-on', 'play-again', 'replace', 'call-miss', 'no-miss', 'award-free', 'no-free', 'take', 'pass'
]
const statistics: (keyof Statistics)[] = [
  'shots', 'seconds', 'pots', 'attempts', 'longPots', 'longAttempts', 'highBreak', 'fifties', 'centuries', 'foulPoints'
]
const count = (x: number) => Number.isSafeInteger(x) && x >= 0
const bounded = (x: number, limit: number) => Number.isFinite(x) && Math.abs(x) <= limit
const label = (s: string) => typeof s === 'string' && s.length <= 256 && !/[<>\u0000-\u001f]/.test(s)

export function token(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value)
}

/** Validate untrusted JSON before it can reach either the renderer or the physics engine. */
export function validFrame(f: Frame, nested = false): boolean {
  return !!f && (f.player === 0 || f.player === 1) && Number.isSafeInteger(f.seed)
    && Array.isArray(f.balls) && f.balls.length === 22 && f.balls.every((b, i) =>
      b && b.i === i && b.n === (i > 15 ? i - 14 : i ? 1 : 0)
      && (b.qx === undefined && b.qy === undefined && b.qz === undefined && b.qw === undefined ||
        [b.qx, b.qy, b.qz, b.qw].every(Number.isFinite) &&
        Math.abs(Math.hypot(b.qx!, b.qy!, b.qz!, b.qw!) - 1) < .0001)
      && b.r === RADIUS && typeof b.active === 'boolean'
      && bounded(b.x, 10) && bounded(b.z, 10) && bounded(b.y, 10))
    && Array.isArray(f.scores) && f.scores.length === 2 && f.scores.every(count)
    && Array.isArray(f.stats) && f.stats.length === 2
    && f.stats.every(s => s && statistics.every(k => bounded(s[k], 1e9) && s[k] >= 0))
    && count(f.ballOn) && f.ballOn <= 255 && count(f.breakPoints) && count(f.misses)
    && [f.inHand, f.freeBall, f.freeBallDeclined, f.respottedBlack].every(v => typeof v === 'boolean')
    && (f.freeBallNominee === null || (count(f.freeBallNominee) && f.freeBallNominee < 22))
    && (f.nominatedColour === null || (count(f.nominatedColour) && f.nominatedColour >= 2 && f.nominatedColour <= 7))
    && (f.winner === null || f.winner === 0 || f.winner === 1)
    && (f.endReason === null || label(f.endReason))
    && (f.last === null || (!!f.last && (f.last.actor === 0 || f.last.actor === 1)
      && Number.isInteger(f.last.score) && count(f.last.foulCode)
      && Array.isArray(f.last.reasons) && f.last.reasons.length <= 32 && f.last.reasons.every(label)
      && typeof f.last.miss === 'boolean' && typeof f.last.fullBall === 'boolean'
      && (f.last.pendingMiss === undefined || ['full', 'thin', 'review'].includes(f.last.pendingMiss))))
    && Array.isArray(f.actions) && f.actions.length <= responses.length && f.actions.every(a => responses.includes(a))
    && (f.previous === undefined || (!nested && validFrame(f.previous, true)))
}

export function validAim(a: Aim, current?: Frame): boolean {
  if (current && (current.winner !== null || !current.ballOn || current.actions.length)) return false
  const { direction: d, power, side, vertical, elevation, stance, cuePosition, cueOrigin, nomination } = a
  if (stance !== undefined && stance !== 'table' && stance !== 'cue' && stance !== 'placing') return false
  if (stance === 'placing' && !cuePosition) return false
  if (cueOrigin !== undefined && stance !== 'placing') return false
  for (const p of [cuePosition, cueOrigin]) {
    if (p !== undefined && (!current || !p || !Number.isFinite(p.x) || !Number.isFinite(p.z) || !canPlaceCue(current, p))) return false
  }
  // The rules return the original frame for a rejected choice, including an inapplicable clear.
  if (nomination !== undefined && (!current || (nomination !== null && !count(nomination))
    || nominate(current, nomination) === current)) return false
  return count(a.seq) && !!d && bounded(d.x, 10) && bounded(d.z, 10) && Math.hypot(d.x, d.z) > 1e-9
    && bounded(power, 1) && power >= 0 && bounded(side, 1) && bounded(vertical, 1)
    && bounded(elevation, Math.PI / 2) && elevation >= 0 && elevation < Math.PI / 2
}

/** Friends score their own shots. The room controls seats, ordering and the starting position. */
export function validAction(current: Frame, action: Action): boolean {
  if (!token(action.id) || !count(action.seq) || !validFrame(action.frame) || action.frame.seed !== current.seed) return false
  if (action.type === 'settle') return current.actions.length > 0 || action.frame.winner !== null
  if (action.type !== 'shot' || current.actions.length || !validFrame(action.result)
    || action.result.seed !== current.seed || !action.shot?.direction) return false
  const { direction, power, side, vertical, elevation } = action.shot
  if (![direction.x, direction.z, power, side, vertical, elevation].every(Number.isFinite)
    || validateShot(action.frame, action.shot)) return false
  const before = action.frame
  return before.player === current.player && before.winner === null && before.ballOn === current.ballOn
    && before.inHand === current.inHand && before.freeBall === current.freeBall
    && before.scores.every((n, i) => n === current.scores[i])
    && before.balls.every((b, i) => {
      if (i === 0 && current.inHand) return true
      const old = current.balls[i]
      return old.active === b.active && old.x === b.x && old.y === b.y && old.z === b.z
    })
}
