import { executeCandidate } from '../ai/profile.ts'
import type { Candidate, TurnDecision, TurnRequest } from '../ai/types.ts'
import type { Frame, Response } from '../game/frame.ts'
import type { Point } from '../game/types.ts'
import { COLOURS, remainingPoints } from '../rules/index.ts'

const colours = ['Cue', 'Red', 'Yellow', 'Green', 'Brown', 'Blue', 'Pink', 'Black']
// POCKETS order, viewed from the D towards Black.
const pockets = ['Green corner', 'Green-side middle', 'Black-end green-side corner',
  'Yellow corner', 'Yellow-side middle', 'Black-end yellow-side corner']

function plainText(value: unknown, limit: number) {
  if (typeof value !== 'string') return
  const line = value.slice(0, limit * 2).replace(/[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ').trim()
  const text = Array.from(line).slice(0, limit).join('').trim()
  if (text && !/[<>]/.test(text)) return text
}

function position({ x, z }: Point) {
  return { x: +x.toFixed(3), z: +z.toFixed(3) }
}

/** Only detached public information crosses the driver boundary. */
function describeTurn(turnId: string, frame: Frame, routes: Candidate[], human?: string) {
  const name = (i: number) => frame.balls[i].n === 1 ? `Red ${i}` : colours[frame.balls[i].n]
  const { last } = frame
  const on = frame.ballOn === COLOURS ? frame.nominatedColour : Math.log2(frame.ballOn)
  return {
    turnId, player: frame.player, scores: [...frame.scores], breakPoints: frame.breakPoints,
    remaining: remainingPoints(frame), inHand: frame.inHand,
    ballOn: on === null ? 'Any colour' : colours[on],
    freeBall: frame.freeBall && !frame.freeBallDeclined,
    balls: frame.balls.filter(b => b.active).map(b => ({ name: name(b.i), ...position(b) })),
    last: last && { actor: last.actor, score: last.score, reasons: [...last.reasons], miss: last.miss },
    lastHumanText: plainText(human, 280),
    choices: [...frame.actions],
    candidates: routes.map(({ target, kind, pocket, shot, placement, freeBall, predicted: p }, i) => ({
      id: i + 1, kind, target: name(target), pocket: pocket === null ? null : pockets[pocket],
      power: +shot.power.toFixed(2), placement: placement && position(placement),
      freeBall: freeBall === undefined ? undefined : name(freeBall),
      predicted: {
        score: p.score, foul: !!p.foulCode, firstHits: p.firstHits.map(name), potted: p.potted.map(name),
        cue: p.cue && position(p.cue), nextTarget: p.nextTarget === null ? null : name(p.nextTarget),
        hidden: p.hidden
      }
    }))
  }
}

export type PlayerTurn = ReturnType<typeof describeTurn>
export type PlayerReply = { turnId: string; speech?: string } &
  ({ candidate: number; choice?: never } | { choice: Response; candidate?: never })
export type PlayerDriver = (turn: PlayerTurn, signal: AbortSignal) => PlayerReply | Promise<PlayerReply>

let player: PlayerDriver | undefined
let registration = new AbortController()
export function registerPlayer(driver?: PlayerDriver) {
  if (driver !== undefined && typeof driver !== 'function') throw new TypeError('Expected a player function')
  if (player === driver) return
  const old = registration
  registration = new AbortController()
  player = driver
  old.abort()
}
export const getPlayer = () => player

interface PlayerOptions {
  lastHumanText?: string
  timeoutMs?: number
  /** Use the worker's request to apply the same delivery uncertainty to another route. */
  request?: TurnRequest
}
interface PlayerResult {
  decision: TurnDecision
  source: 'agent' | 'local'
  speech?: string
}

/** Abort the signal whenever the app replaces its frame. Null means discard this turn entirely. */
export async function chooseWithAgent(frame: Frame, decision: TurnDecision, driver: PlayerDriver,
  signal: AbortSignal, options: PlayerOptions = {}): Promise<PlayerResult | null> {
  if (signal.aborted || frame.winner !== null || !frame.ballOn) return null
  const local: PlayerResult = { decision, source: 'local' }
  const routes = frame.actions.length ? [] : decision.shortlist
  if (!frame.actions.length && !routes.length) return local

  const turnId = crypto.getRandomValues(new Uint32Array(2)).join('-')
  const snapshot = JSON.stringify(frame)
  const turn = describeTurn(turnId, frame, routes, options.lastHumanText)
  const registered = driver === player ? registration.signal : undefined
  const stop = new AbortController()
  const abort = () => stop.abort()
  const timer = setTimeout(abort, options.timeoutMs ?? 15000)
  signal.addEventListener('abort', abort, { once: true })
  registered?.addEventListener('abort', abort, { once: true })
  const cancelled = new Promise<null>(resolve => {
    stop.signal.addEventListener('abort', () => resolve(null), { once: true })
  })
  let reply: PlayerReply | null
  try {
    reply = await Promise.race([cancelled, driver(turn, stop.signal)])
  } catch {
    reply = null
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    registered?.removeEventListener('abort', abort)
  }
  if (signal.aborted || JSON.stringify(frame) !== snapshot) return null
  if (!reply || reply.turnId !== turnId || stop.signal.aborted) return local
  const speech = plainText(reply.speech, 120)
  const { trials, elapsedMs } = decision
  if (reply.choice !== undefined) {
    if (reply.candidate !== undefined || !frame.actions.includes(reply.choice)) return local
    return { source: 'agent', speech,
      decision: { choice: reply.choice, kind: 'decision', shortlist: [], trials, elapsedMs } }
  }
  if (!Number.isInteger(reply.candidate)) return local
  const route = routes[reply.candidate - 1]
  if (!route) return local
  const { placement, nomination, freeBall, kind } = route
  const shot = options.request ? executeCandidate(options.request, route) : route.shot
  return { source: 'agent', speech,
    decision: { placement, nomination, freeBall, kind, shot, shortlist: routes, trials, elapsedMs } }
}
