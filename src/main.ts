import { getPlayer } from './agent/index.ts'
import { recordShot } from './ai/profile.ts'
import type { Difficulty, TurnDecision } from './ai/types.ts'
import { Foley } from './audio/foley.ts'
import { clamp, cueLift, firstAim, heading, towards } from './game/aim.ts'
import type { Frame, Response } from './game/frame.ts'
import { applyClockTimeout, clockStatus, finishFrame, newMatch, validBestOf, type MatchFormat } from './game/match.ts'
import { cancelTurn, opponent, prepare, resetOpponent, think } from './game/player.ts'
import { freeResult, LayoutEditor, legalPoint, type Layout, type PracticeSetup } from './game/practice.ts'
import type { Stroke } from './game/replay.ts'
import { BAULK, D_RADIUS, HALF_LENGTH, HALF_WIDTH, RADIUS } from './game/table.ts'
import type { Point, Shot } from './game/types.ts'
import { AIM_INTERVAL_MS } from './net/protocol.ts'
import { RoomClient, type RoomEvent } from './net/room.ts'
import { initialDirection, simulate } from './physics/index.ts'
import { Director, openTable } from './render/director.ts'
import { drawGap, readyGap } from './render/stroke.ts'
import { pick, tableStep, type CameraMode } from './render/view.ts'
import { canPlaceCue, concede, inspect, newFrame, nominate, placeCue, respond, settle, targets, validateShot } from './rules/index.ts'
import { AimKeys, controlKey, turnSide } from './ui/aimKeys.ts'
import { gestures, grabCue, spinPad, tipTravel, wheelPixels } from './ui/gestures.ts'
import { decisionCard, failureReason, labels } from './ui/hud.ts'
import { basicControls, board, breakAward, button, dialog, editor, icon, levels, shortcuts, toggle,
  type Mode, type Driver, type Preferences, type Sheet } from './ui/markup.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const control = (key: string) => document.querySelector<HTMLButtonElement>(`button[data-do="${key}"]`)!
const sheetEl = el<HTMLDialogElement>('sheet')
const power = el<HTMLInputElement>('power'), lift = el<HTMLInputElement>('lift')
const foley = new Foley()
const room = new RoomClient(online)
const prefKey = 'stillroom.options.v1'
let showHelp = true
const prefs: Preferences = {
  audio: true, guides: true, record: true, dots: false, hints: true, adaptive: true,
  clock: 0, bestOf: 1, difficulty: 'matched'
}
try {
  showHelp = !localStorage.getItem('stillroom.controls.v1')
  const saved = JSON.parse(localStorage.getItem(prefKey) || '{}')
  for (const key of ['audio', 'guides', 'record', 'dots', 'hints', 'adaptive'] as const) {
    if (typeof saved[key] === 'boolean') prefs[key] = saved[key]
  }
  if ([0, 15, 30, 60, 600].includes(saved.clock)) prefs.clock = saved.clock
  if (validBestOf(saved.bestOf)) prefs.bestOf = saved.bestOf
  if (typeof saved.difficulty === 'string' && Object.prototype.hasOwnProperty.call(levels, saved.difficulty)) prefs.difficulty = saved.difficulty
} catch { /* Play with defaults when browser storage is disabled. */ }
function savePreferences() {
  try { localStorage.setItem(prefKey, JSON.stringify(prefs)) } catch { /* This tab retains the choices. */ }
}

let modal: Sheet | null = null
let driver: Driver = 'local'
let nominating = false
let rackOpen = true
let remoteAim: Shot | null = null
let previewTimer = 0
let clockTimer = 0
let clockStart = 0
let frameMs = 0
let shotMs = 0
let beforeMatch = newMatch()
let beforeFrameMs = 0
let director: Director
let mode: Mode | null = null
let frame = newFrame()
let match = newMatch()
let last: Stroke | null = null
let aim: Shot = initialAim()
let manualLift = 0
let startTime = 0
let suspendedAt = 0
let lastLift = 0
let jump: Stroke | null = null
let editing: LayoutEditor | null = null
let customRack: PracticeSetup | undefined
let previousStance: CameraMode = 'table'
let placing: Frame | null = null
let appeal = false
let offerConcede = true
let noticeTimer = 0
let celebrationTimer = 0
let roomState = ''
let review: Worker | null = null
let activeGesture: number | null = null
let pulling: ReturnType<typeof grabCue> = null
let releasePointers: () => void

Object.assign(window, { Stillroom: Object.freeze({
  ...opponent,
  registerPlayer(agent: Parameters<typeof opponent.registerPlayer>[0]) {
    opponent.registerPlayer(agent)
    driver = agent ? 'endpoint' : 'local'
    el('messages').replaceChildren()
    if (mode === 'single') {
      refresh()
      runOpponent()
    }
  }
}) })
opponent.onChatMessage(({ role, text }) => {
  const message = document.createElement('p')
  const name = document.createElement('b')
  name.textContent = role === 'user' ? 'You' : 'Opponent'
  message.append(name, text)
  const log = el('messages')
  log.append(message)
  if (log.childElementCount > 12) log.firstElementChild!.remove()
  log.scrollTop = log.scrollHeight
})
room.onAim = shot => {
  remoteAim = shot
  if (mode === 'online' && !mine() && !director.moving) updatePosition()
}

function practice() { return mode === 'free' || mode === 'practice' }
function retryEnabled() {
  return practice() || (mode === 'duo' && !!match.format.duo?.seats[last?.before.player ?? frame.player].allowRetry)
}
function aiSeat() { return mode === 'single' && frame.player === 1 }
function manualReview() { return frame.actions.includes('award-free') }
function mine() {
  return mode === 'online' ? room.peerOnline && room.seat === frame.player : !aiSeat()
}
function interactive() {
  return !!mode && !modal && !jump && !editing && !director.moving && mine() && frame.winner === null
}
function mayShoot() {
  return interactive() && (!frame.actions.length || frame.actions.includes('play-on'))
}

function players() {
  if (practice()) return ['Practice']
  if (mode === 'single') return ['You', getPlayer() ? (driver === 'demo' ? 'Simulated LLM' : 'LLM') : levels[prefs.difficulty] + ' AI']
  if (mode === 'online') return room.seat === 0 ? ['You', 'Guest'] : ['Host', 'You']
  return match.format.duo?.seats.map(seat => seat.name) ?? ['Player 1', 'Player 2']
}
function initialAim(): Shot {
  if (mode === 'free' && frame.balls === customRack?.balls && customRack.opening) {
    return { ...customRack.opening }
  }
  const opening = !frame.last && mode !== 'free'
  const on = mode === 'free' ? frame.balls : targets(frame)
  // Keep watching the pocket after the final ball of a drill. There
  // is no next target to justify a walk back around the table.
  const direction = mode === 'free' && last?.after === frame && !on.some(b => b.i && b.active)
    ? last.shot.direction : firstAim(frame.balls, on, opening)
  return { direction, power: .5, side: 0, vertical: 0, elevation: .035 }
}
function notify(text: string, duration = 2100) {
  const notice = el('notice')
  notice.textContent = text
  notice.hidden = !text
  clearTimeout(noticeTimer)
  if (text) noticeTimer = window.setTimeout(() => { notice.hidden = true }, duration)
}

function flash(id: string, text: string, ms = 1250) {
  const node = el(id)
  if (text) node.textContent = text
  node.classList.remove('leaving')
  node.hidden = false
  for (const animation of node.getAnimations()) animation.currentTime = 0
  clearTimeout(Number(node.dataset.timer))
  node.dataset.timer = String(window.setTimeout(() => { node.hidden = true }, ms))
}
function announce(text: string) {
  if (modal) return
  const banner = el('announcement')
  clearTimeout(celebrationTimer)
  banner.textContent = text
  banner.hidden = false
  celebrationTimer = window.setTimeout(() => { banner.hidden = true }, 2500)
}
function releaseControls(keepTurn = false) {
  if (!keepTurn) stopTurning()
  director.crouch(false)
  releasePointers()
  activeGesture = null
  pulling = null
}
function clearDesk() {
  stopClock()
  clearTimeout(previewTimer)
  remoteAim = null
  frameMs = shotMs = 0
  rackOpen = true
  el('messages').replaceChildren()
  el('conversation').hidden = true
  el<HTMLInputElement>('words').value = ''
  el('more').hidden = true
  for (const id of ['turn', 'foul', 'readout']) el(id).hidden = true
  notify('')
  el('announcement').hidden = true
  el('spin-panel').hidden = true
  releaseControls()
  appeal = false
  editing = null
  placing = null
  previousStance = 'table'
  jump = last = null
  review?.terminate()
  review = null
  resetOpponent()
  director.stop()
  dismiss()
}

function home() {
  mode = null
  clearDesk()
  room.leave()
  frame = newFrame()
  director.camera('home', true)
  director.show(frame.balls, initialAim(), 0, false, false)
  el('stage').dataset.page = 'home'
  el('home').hidden = false
  el('game').hidden = true
  icons()
}

function start(kind: Mode, nextFrame = false, received?: Frame) {
  if (kind === 'online') match = room.match!
  else if (!nextFrame) {
    const format: MatchFormat = { bestOf: 1 }
    if (kind === 'duo' || kind === 'single') {
      format.bestOf = prefs.bestOf
      if (prefs.clock === 600) format.frameClockSeconds = prefs.clock
      else if (prefs.clock) format.shotClockSeconds = prefs.clock
    }
    if (kind === 'duo') {
      if (modal === 'duo') {
        const allowRetry = el<HTMLInputElement>('allow-retry').checked
        const seat = (id: string, n: number) => ({ name: el<HTMLInputElement>(id).value.trim() || 'Player ' + n, allowRetry })
        format.duo = { seats: [seat('first', 1), seat('second', 2)] }
      } else format.duo = match.format.duo
    }
    match = newMatch(format)
  }
  clearDesk()
  mode = kind
  frame = received ?? newFrame(match.breaker)
  if (kind === 'free') {
    if (!nextFrame || !customRack) customRack = LayoutEditor.preset('line-up')
    frame = { ...frame, balls: customRack.balls, inHand: false }
    if (!nextFrame) editing = new LayoutEditor(frame.balls)
  }
  el('stage').dataset.page = 'game'
  el('game').toggleAttribute('data-solo', practice())
  el('home').hidden = true
  el('game').hidden = false
  director.camera('table', true)
  enterTurn()
  if (showHelp && prefs.hints && !editing && kind !== 'online' && director.view.threeD &&
      matchMedia('(pointer: fine) and (min-width: 950px) and (min-height: 580px)').matches) {
    el('first-help').innerHTML = basicControls()
    el('first-help').hidden = false
    rememberHelp()
  }
}
function rememberHelp() {
  showHelp = false
  try { localStorage.setItem('stillroom.controls.v1', 'seen') } catch { /* Once per tab. */ }
}
function icons() {
  const sound = control('audio')
  sound.innerHTML = icon(prefs.audio ? 'audio' : 'muted')
  sound.setAttribute('aria-label', prefs.audio ? 'Mute sound' : 'Enable sound')
  const full = control('fullscreen')
  full.hidden = !document.fullscreenEnabled
  full.innerHTML = icon(document.fullscreenElement ? 'exit' : 'fullscreen')
  full.setAttribute('aria-label', document.fullscreenElement ? 'Exit full screen' : 'Full screen')
  for (const tool of document.querySelectorAll<HTMLButtonElement>('.home-tools button')) tool.title = tool.ariaLabel ?? ''
  el('record').setAttribute('aria-pressed', String(prefs.record))
  el('record').querySelector('span')!.textContent = prefs.record ? 'On' : 'Off'
  director.cueDots = prefs.dots
  director.view.adaptive = prefs.adaptive
  el('game').dataset.stance = director.mode
  el('instant-replay').hidden = !last || director.moving || !!modal || !!editing
  el('skip').hidden = !director.canSkip || !!modal
  el('stances').hidden = !director.view.threeD || !!editing || director.moving
  for (const b of el('stances').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.do === director.mode))
  replaceHtml(el('shortcuts'), shortcuts(director.mode, !!placing))
  el('shortcuts').hidden = !prefs.hints || !director.view.threeD || !!editing || director.moving || !mine()
}

function stopClock() {
  window.clearTimeout(clockTimer)
  if (!clockStart) return
  const elapsed = performance.now() - clockStart
  frameMs += elapsed
  shotMs += elapsed
  clockStart = 0
}

// Count active decision time independently of render frames. Wake only on a
// displayed second boundary, and recheck the deadline synchronously at strike.
function tickClock(): boolean {
  stopClock()
  const timer = document.getElementById('timer')
  if (!mode || !timer || frame.winner !== null) return false
  const status = clockStatus(match.format, frameMs, shotMs)
  const remaining = status.shot ?? status.frame!
  const seconds = Math.ceil(remaining / 1000)
  timer.textContent = status.shot === null
    ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : seconds + 's'
  timer.classList.toggle('urgent', seconds <= 5)
  if (modal || director.moving || editing || jump || appeal || (status.shot !== null && frame.actions.length)) return false
  if (status.expired) {
    frame = applyClockTimeout(frame, match.format, frameMs, shotMs)
    enterTurn()
    return true
  }
  clockStart = performance.now()
  clockTimer = window.setTimeout(tickClock, remaining % 1000 || 1000)
  return false
}

function updatePosition() {
  if (director.moving || !mode) return
  aim.elevation = Math.max(manualLift, cueLift(frame.balls, aim))
  const degrees = Math.round(aim.elevation * 180 / Math.PI) + '°'
  if (el('lift-value').textContent !== degrees) el('lift-value').textContent = degrees
  const ready = mine() && frame.winner === null && !jump && !editing &&
    (!frame.actions.length || frame.actions.includes('play-on'))
  const pullback = pulling ? drawGap(aim.power) : readyGap(aim.power)
  const preview = mode === 'online' && room.peerOnline && !mine() ? remoteAim : null
  el('game').toggleAttribute('data-preview', !!preview)
  const showCue = (director.cueView || !director.view.threeD) && !placing && (ready || !!preview)
  director.show(editing?.balls ?? placing?.balls ?? frame.balls, preview ?? aim, pullback, showCue, showCue && ready && prefs.guides, {
    editing: !!editing,
    anchor: ready && placing ? frame.balls[0] : undefined,
    selected: editing ? editing.selected : frame.freeBallNominee,
    showPower3D: director.cueView && mayShoot() && !placing
  })
  if (mode === 'online' && ready && !placing && !frame.actions.length) {
    clearTimeout(previewTimer)
    if (!room.sendAim(aim)) previewTimer = window.setTimeout(() => {
      if (mode === 'online' && mayShoot() && !placing) room.sendAim(aim)
    }, AIM_INTERVAL_MS + 1)
  }
}

function liveLabels() {
  if (mode === 'free' || frame.winner !== null) {
    el('rule-banner').hidden = true
    return
  }
  const info = inspect(frame, initialDirection(aim))
  const { ball, flags } = labels(frame, info, director.moving)
  replaceHtml(el('ball-on'), ball)
  const banner = el('rule-banner')
  replaceHtml(banner, flags)
  banner.hidden = !flags || !!modal
}

function replaceHtml(node: HTMLElement, html: string) {
  if (node.innerHTML !== html) node.innerHTML = html
}
function updateDesk() {
  let text = ''
  control('nominate').hidden = !mayShoot() || mode === 'free' || frame.actions.length > 0 || !(frame.freeBall || frame.ballOn === 252)
  if (!director.moving && frame.winner === null && mode !== 'free') {
    if (jump) {
      text = `<div class="cap">Jump ball review</div><p>Did the white pass over the object ball illegally?</p>
        <div class="acts">${button('jump-clean', 'Legal')}${button('jump-foul', 'Foul')}${button('jump-replay', 'Replay')}</div>`
    } else if (mine() || appeal || (manualReview() && mode === 'single')) {
      text = decisionCard(frame, inspect(frame, initialDirection(aim)), appeal && !manualReview(), !practice() && offerConcede, nominating)
    }
  }
  const desk = el('desk')
  replaceHtml(desk, text)
  desk.hidden = !text
  el('game').toggleAttribute('data-decision', !!text && (!!frame.actions.length || !!jump))
}

function aimUI() {
  updatePosition()
  power.value = String(Math.round(aim.power * 1000) / 10)
  el('strength').textContent = power.value + '%'
  if (mode === 'free') el('drill-power').textContent = power.value + '%'
  lift.value = String(Math.round(manualLift * 180 / Math.PI))
  for (const item of document.querySelectorAll<HTMLElement>('#tip span, #cue-dot i')) {
    item.style.left = 50 + aim.side * 43 + '%'
    item.style.top = 50 - aim.vertical * 43 + '%'
  }
  liveLabels()
  updateDesk()
}
function refresh() {
  if (!mode) return
  const moving = director.moving
  const open = frame.winner === null
  const can = open && !editing && !jump && !moving && mine() && (!frame.actions.length || frame.actions.includes('play-on'))
  el('scores').innerHTML = board(frame, match, players(), mode)
  el('dock').hidden = !can
  el('game').toggleAttribute('data-waiting', !can)
  if (!can) el('spin-panel').hidden = true
  el('table-tools').hidden = moving || !!editing
  el('placement').hidden = !can || !placing
  el('chat').hidden = mode !== 'single' || !getPlayer()
  control('chat').setAttribute('aria-expanded', String(!el('conversation').hidden))
  control('retry').hidden = !retryEnabled()
  control('retry').disabled = !last
  control('edit').hidden = mode !== 'free'
  el('editor').hidden = !editing || moving
  if (editing && !moving) {
    replaceHtml(el('editor'), editor(editing.balls, editing.selected))
    el('rack').hidden = !rackOpen
    control('rack').setAttribute('aria-expanded', String(rackOpen))
  }
  const bar = el('spectator')
  let text = ''
  if (open && !moving && !jump && !appeal) {
    if (mode === 'online' && !room.peerOnline) text = roomState === 'reconnecting' ? 'Reconnecting…' : 'Waiting for opponent…'
    else if (!mine() && !manualReview()) text = players()[frame.player] + (aiSeat() ? ' · Thinking…' : ' at the table')
  }
  bar.textContent = text
  bar.hidden = !text
  icons()
  aimUI()
  tickClock()
}

function enterTurn(resetAim = true, restored = false) {
  releaseControls()
  cancelTurn()
  stopClock()
  shotMs = 0
  placing = frame.inHand && mine() && !frame.actions.length && frame.winner === null ? frame : null
  if (placing) director.camera('table', true)
  nominating = frame.freeBall && !frame.freeBallDeclined
  el('more').hidden = true
  el('turn').hidden = el('foul').hidden = true
  if (resetAim) {
    aim = initialAim()
    manualLift = 0
  }
  startTime = performance.now()
  offerConcede = true
  el('spin-panel').hidden = true
  if (frame.winner !== null) {
    match = mode === 'online' ? room.match! : finishFrame(match, frame.winner, frame.stats)
    refresh()
    return show('result')
  }
  refresh()
  if (frame.misses >= 2 && mine() && !frame.actions.length) {
    notify('')
    flash('turn', 'Final warning · Next miss loses frame', 3500)
  } else if (restored) {
    el('turn').hidden = true
  } else if (practice() && frame.last && frame.last.score < 0) {
    flash('foul', `Foul · ${-frame.last.score} · ${frame.last.reasons.join(' · ')}`, 2400)
  } else if (frame.last && frame.last.score < 0 && (frame.actions.length || frame.last.reasons.includes('Shot clock expired'))) {
    if (!el('desk').querySelector('.cause')) flash('foul', failureReason(frame), 3100)
  } else if (!editing && !practice() && mine() && !frame.actions.length) {
    const turn = mode === 'single' || mode === 'online' ? 'Your turn' : players()[frame.player]
    const target = labels(frame, inspect(frame, initialDirection(aim)), false).target
    if (!placing && el('notice').hidden) flash('turn', turn + ' · On ' + target, 1900)
  }
  runOpponent()
}

function runOpponent() {
  if (!aiSeat() || director.moving || modal || frame.winner !== null || jump || appeal || manualReview()) return
  think(frame, prefs.difficulty, perform, () => show('ai-error'))
}

function perform(decision: TurnDecision, speech?: string) {
  if (!aiSeat() || frame.winner !== null || modal) return
  if (speech && el('conversation').hidden) notify(speech, 3800)
  const { choice, shot } = decision
  if (choice) {
    const after = choice === 'concede' ? concede(frame) : respond(frame, choice)
    if (after === frame) return show('ai-error')
    if (!speech && choice !== 'concede') {
      const explanation: Partial<Record<Response, string>> = {
        'replace': 'Opponent requests a replacement', 'play-again': 'Opponent asks you to play again',
        'pass': 'Opponent passes the shot'
      }
      if (explanation[choice]) notify(explanation[choice]!)
    }
    frame = after
    enterTurn()
    return
  }
  const placed = prepare(frame, decision)
  if (!shot || validateShot(placed, shot)) return show('ai-error')
  frame = placed
  strike(shot)
}

function play(stroke: Stroke, finish: () => void, drawn = false) {
  releaseControls()
  el('spin-panel').hidden = true
  stopClock()
  for (const id of ['foul', 'turn', 'readout', 'more']) el(id).hidden = true
  director.start(stroke, () => {
    // A held spectator key or captured pointer must not steer the next shot,
    // even when returning from a replay without going through enterTurn.
    releaseControls()
    finish()
  }, drawn)
  refresh()
}

function strike(selected?: Shot, drawn = false) {
  if (!selected && !mayShoot()) return
  if (!selected && placing) return notify(director.view.threeD ? 'Place the white or press W to aim' : 'Place the white first')
  if (tickClock()) return
  const shot: Shot = { ...(selected || aim) }
  const takeover = !selected && frame.actions.includes('play-on')
  const before = takeover ? respond(frame, 'play-on') : frame
  if (takeover && before.winner !== null) {
    if (commit(before)) enterTurn()
    return
  }
  const issue = mode === 'free' ? null : validateShot(before, shot)
  if (issue) return notify(takeover && before.freeBall ? 'Select Play On to choose a free ball' : issue)
  if (takeover && !commit(before)) return
  const elapsed = Math.max(0, performance.now() - startTime) / 1000
  const sim = simulate(before.balls, shot)
  const after = mode === 'free' ? { ...before, balls: freeResult(sim) }
    : settle(before, shot, sim, elapsed, mode === 'practice' ? 'practice' : 'match')
  const stroke = { before, shot, sim, after, elapsed }
  if (mode === 'online' && !room.startShot(before, shot, after)) {
    refresh()
    return notify('Waiting for the other player')
  }
  beforeMatch = match
  beforeFrameMs = frameMs
  lastLift = manualLift
  last = stroke
  placing = null
  play(stroke, () => {
    if (sim.jumpReview && mode !== 'free' && mode !== 'online') {
      frame = { ...before, balls: sim.balls }
      jump = stroke
      refresh()
    } else complete(stroke)
  }, drawn)
}

function complete(stroke: Stroke) {
  const { before, after, shot, sim } = stroke
  frame = after
  if (mode === 'single' && before.player === 0 && prefs.record) recordShot(before, shot, sim, after)
  const points = frame.breakPoints
  if (frame.winner === null && (points === 147 || points === 155 || (points >= 100 && before.breakPoints < 100))) {
    announce(breakAward(points))
  }
  if (frame.last && frame.last.score < 0 && !practice()) {
    appeal = mode === 'single' && before.player === 0 && !!frame.actions.length
    if (!frame.actions.length) notify('Foul · ' + -frame.last.score)
  }
  enterTurn()
}

function decideJump(foul: boolean) {
  if (!jump) return
  const { before, shot, sim, elapsed } = jump
  sim.jumpFoul = foul
  jump.after = settle(before, shot, sim, elapsed, mode === 'practice' ? 'practice' : 'match')
  const stroke = jump
  jump = null
  complete(stroke)
}

function replay(stroke: Stroke) {
  if (director.moving) return
  const prior = frame
  frame = stroke.before
  cancelTurn()
  const priorAimTime = performance.now() - startTime
  play(stroke, () => {
    // A pause inside the replay has already been excluded with the replay.
    startTime = performance.now() - priorAimTime
    frame = prior
    refresh()
    runOpponent()
  })
}
function retry() {
  if (!retryEnabled() || !last || editing || director.moving) return
  if (modal) dismiss()
  stopClock()
  frameMs = beforeFrameMs
  match = beforeMatch
  frame = last.before
  aim = { ...last.shot }
  manualLift = lastLift
  jump = last = null
  director.camera('table', true)
  el('announcement').hidden = true
  notify('')
  enterTurn(false, true)
}

function commit(next: Frame) {
  if (next === frame) return false
  if (mode === 'online' && !room.settle(next)) {
    notify('Waiting for the other player')
    return false
  }
  frame = next
  return true
}
function follow(action: Response) {
  if ((!mine() && !(aiSeat() && manualReview())) || !frame.actions.includes(action)) return
  if (commit(respond(frame, action))) {
    if (action === 'replace' || action === 'call-miss') notify('Balls replaced')
    if (action === 'play-again') notify('Play again')
    if (action === 'play-on') appeal = false
    enterTurn(action !== 'play-on')
  }
}

function reviewFoul() {
  if (!last || !appeal || review) return
  const { before, shot, elapsed, after, sim } = last
  show('reviewing')
  const worker = review = new Worker(new URL('./game/review.ts', import.meta.url), { type: 'module' })
  function stop() {
    worker.terminate()
    review = null
  }
  worker.onerror = () => {
    stop()
    dismiss()
    notify('Review unavailable. The original call stands.')
  }
  worker.onmessage = ({ data }: MessageEvent<Frame>) => {
    stop()
    const agreed = data.last?.foulCode === after.last?.foulCode && data.last?.score === after.last?.score
    if (!agreed) {
      frame = data
      last!.after = data
      appeal = false
    }
    show('verdict', agreed ? 'Foul confirmed' : 'Ruling revised')
    refresh()
  }
  worker.postMessage({ before, shot, elapsed, refereeJump: sim.jumpReview ? sim.jumpFoul : undefined })
}

function show(page: Sheet, verdict?: string) {
  if (page === 'controls') rememberHelp()
  el('first-help').hidden = true
  stopClock()
  el('announcement').hidden = el('rule-banner').hidden = el('more').hidden = true
  el('turn').hidden = el('foul').hidden = el('instant-replay').hidden = el('skip').hidden = el('readout').hidden = true
  if (!modal) {
    if (pulling) aim.power = pulling.power
    releaseControls()
    suspendedAt = performance.now()
    if (mode !== 'online') director.pause(true)
    cancelTurn()
  }
  modal = page
  sheetEl.dataset.panel = page
  sheetEl.innerHTML = dialog(page, {
    mode, frame, match, players: players(), prefs, verdict, threeD: director.view.threeD,
    canReplay: !!last && !director.moving && !editing,
    canRetry: retryEnabled() && !!last && !editing && !director.moving,
    driver,
    canConcede: !practice() && !director.moving && mine() && inspect(frame).canConcede
  })
  if (!sheetEl.open) sheetEl.showModal()
  else sheetEl.querySelector<HTMLElement>('button, select, input')?.focus({ preventScroll: true })
  sheetEl.scrollTop = 0
}
function dismiss() {
  if (!modal) return
  modal = null
  sheetEl.close()
  sheetEl.replaceChildren()
  if (mode !== 'online') director.pause(false)
  startTime += performance.now() - Math.max(startTime, suspendedAt)
}
function closeModal() {
  if (modal === 'result' || modal === 'reviewing') return
  if (modal === 'private') room.leave()
  dismiss()
  refresh()
  runOpponent()
}

function online(event: RoomEvent) {
  if (event.type === 'status') {
    roomState = event.state
    if (event.state === 'closed') {
      if (event.reason) {
        home()
        notify(event.reason, 5000)
      }
      return
    }
    if (mode === 'online') {
      refresh()
      return
    }
    if (event.state === 'ready' || (event.state === 'waiting' && !room.inviteURL)) {
      start('online', false, frame)
      return
    }
    if (modal !== 'private') show('private')
    control('create').hidden = true
    el<HTMLSelectElement>('format').disabled = true
    const invite = room.inviteURL
    el('room-info').textContent = event.state === 'reconnecting' ? 'Reconnecting…'
      : invite ? 'Send this link to one friend. Your match will start when they join.' : 'Opening the table…'
    const box = el<HTMLInputElement>('invitation')
    box.value = invite ?? ''
    box.hidden = control('copy').hidden = !invite
    if (invite && event.state === 'waiting') copyInvite()
    return
  }
  if (mode === 'online' && modal && (event.type === 'sync' || modal === 'concede')) dismiss()
  director.stop()
  if (event.type === 'sync') {
    last = null
    frame = event.frame
    if (mode === 'online') {
      match = room.match!
      if (!frame.last) director.camera('table', true)
      enterTurn()
    }
  } else if (event.type === 'shot') {
    frame = event.frame
    const stroke: Stroke = { before: frame, shot: event.shot, sim: simulate(frame.balls, event.shot), after: event.result, elapsed: 0 }
    last = stroke
    placing = null
    play(stroke, () => complete(stroke))
  } else {
    frame = event.frame
    enterTurn()
  }
}

function copyInvite() {
  const link = room.inviteURL
  if (!link) return
  const field = el<HTMLInputElement>('invitation')
  field.select()
  function copied() {
    if (modal === 'private') control('copy').textContent = 'Link copied'
  }
  function manual() {
    if (modal !== 'private') return
    if (document.execCommand('copy')) copied()
    else el('room-info').textContent = 'Select and copy the invitation link. Waiting for a friend…'
  }
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(() => {
    if (modal === 'private' && room.inviteURL === link) copied()
  }, manual)
  else manual()
}

function camera(next?: CameraMode) {
  if (!mode || next === 'home') return
  if (director.moving) {
    if (!director.canWatch) return
    if (next === 'cue') return director.watch('low')
    if (next === 'table') return director.watch('table')
    return director.watch(next ?? (director.mode === 'top' ? 'table' : 'top'))
  }
  if (editing && next === 'cue') return finishEditing(true, 'cue')
  if (placing && next === 'cue') return finishPlacement(true, 'cue')
  if (!director.view.threeD) return
  if (pulling) aim.power = pulling.power
  if (director.mode !== 'top') previousStance = director.mode
  const stance = next ?? (director.mode === 'table' ? (editing || placing ? 'top' : 'cue') : director.mode === 'cue' ? 'top' : 'table')
  const keepTurn = mayShoot() && !placing && stance !== 'top' && director.mode !== 'top' && stance !== director.mode
  if (keepTurn) {
    const delta = aimingKeys.stance(stance === 'cue', performance.now())
    if (delta) turn(delta)
  }
  releaseControls(keepTurn)
  if (director.mode === 'table' && stance === 'cue' && mayShoot()) turn(0)
  director.camera(stance, true)
  icons()
  updatePosition()
}
function setSpin(x: number, y: number) {
  const len = Math.max(1, Math.hypot(x, y))
  aim = { ...aim, side: x / len, vertical: y / len }
  aimUI()
}
function adjust(direction: Point) {
  if (!mayShoot()) return
  aim = { ...aim, direction }
  updatePosition()
  if (mode !== 'free' && (frame.ballOn === 252 || frame.freeBall)) {
    liveLabels()
    updateDesk()
  }
}
function turn(delta: number) {
  if (director.moving) return director.walk(delta)
  if (editing) return director.orbit(-delta / .006, 0)
  if (director.mode === 'table' && mayShoot()) delta = director.align(delta)
  const d = aim.direction
  adjust(heading(Math.atan2(d.z, d.x) + delta))
}
function updatePower(percent: number) {
  // Quantize only below the precision of a trackpad's subpixel delta.
  aim = { ...aim, power: clamp(Math.round(percent * 1e7), 0, 1e9) / 1e9 }
  aimUI()
  if (!director.view.threeD) flash('readout', 'Power · ' + power.value + '%')
}

function finishEditing(commit: boolean, stance: CameraMode = 'table') {
  if (!editing) return
  releaseControls()
  const changed = commit && editing.balls !== frame.balls
  if (changed) {
    customRack = { balls: editing.balls, opening: editing.opening }
    frame = { ...newFrame(), inHand: false, balls: customRack.balls }
    last = null
    manualLift = 0
    aim = initialAim()
  }
  editing = null
  el('readout').hidden = true
  notify('')
  director.camera(stance, true)
  refresh()
}

function action(id: string) {
  if (id.startsWith('level-')) {
    prefs.difficulty = id.slice(6) as Difficulty
    savePreferences()
    return start('single')
  }
  if (id.startsWith('respond-')) return follow(id.slice(8) as Response)
  if (id.startsWith('nominate-')) {
    frame = nominate(frame, id === 'nominate-clear' ? null : Number(id.slice(9)))
    if (frame.freeBallNominee !== null || frame.nominatedColour !== null) {
      const on = targets(frame)[0]
      if (on) aim = { ...aim, direction: towards(frame.balls[0], on) }
    }
    nominating = false
    refresh()
    return
  }
  if (id.startsWith('ball-') && editing) {
    editing.choose(Number(id.slice(5)))
    return refresh()
  }
  if (id.startsWith('layout-') && editing) {
    dismiss()
    editing = LayoutEditor.preset(id.slice(7) as Layout)
    refresh()
    return
  }
  switch (id) {
    case 'single': case 'duo': case 'practice': case 'private': case 'opponent': return show(id)
    case 'create': return room.create(newFrame(), prefs.bestOf)
    case 'connect': case 'disconnect': {
      const next = id === 'disconnect' ? 'local' : el<HTMLSelectElement>('driver').value as Driver
      if (next === 'endpoint') {
        const value = (key: string) => el<HTMLInputElement>(key).value.trim()
        try {
          opponent.registerPlayer(opponent.createOpenAICompatibleAgent({
            baseUrl: value('base'), apiKey: value('secret'), model: value('model'), systemPrompt: value('prompt')
          }))
        } catch {
          el('connection').textContent = 'Check the base URL and model.'
          return
        }
      } else opponent.registerPlayer(next === 'demo' ? opponent.createScriptedAgent() : undefined)
      driver = next
      el('messages').replaceChildren()
      el('conversation').hidden = true
      return closeModal()
    }
    case 'chat':
      el('conversation').hidden = !el('conversation').hidden
      control('chat').setAttribute('aria-expanded', String(!el('conversation').hidden))
      if (!el('conversation').hidden) el('words').focus()
      return
    case 'more': {
      const menu = el('more')
      menu.hidden = !menu.hidden
      control('more').setAttribute('aria-expanded', String(!menu.hidden))
      menu.innerHTML = (mode === 'single' ? toggle('record', 'Record shots', prefs.record) + button('opponent', 'Opponent / LLM') : '') +
        (practice() ? '' : button('concede', 'Concede frame')) +
        toggle('dots', 'Cue ball dots', prefs.dots) + toggle('guides', 'Aiming guide', prefs.guides) +
        button('controls', 'Controls') + button('settings', 'Settings')
      if (!practice()) control('concede').disabled = !mine() || !inspect(frame).canConcede
      return
    }
    case 'nominate':
      el('more').hidden = true
      nominating = !nominating
      return updateDesk()
    case 'rack':
      rackOpen = !rackOpen
      return refresh()
    case 'copy': return copyInvite()
    case 'start-duo': return start('duo')
    case 'start-practice': return start('practice')
    case 'start-free': return start('free')
    case 'settings': case 'controls': case 'about': case 'menu': case 'layouts':
    case 'leave': case 'restart': case 'concede': return show(id)
    case 'home': return home()
    case 'dismiss-help': el('first-help').hidden = true; return
    case 'close': return closeModal()
    case 'next':
      if (mode === 'online') {
        if (room.nextFrame()) control('next').disabled = true
        else el('sheet-title').textContent = 'Waiting for opponent…'
        return
      }
      return start(mode!, match.winner === null)
    case 'restart-now': return start(mode!, true)
    case 'concede-now':
      dismiss()
      if (commit(concede(frame))) enterTurn()
      return
    case 'audio': case 'guides': case 'record': case 'dots': case 'hints': case 'adaptive':
      prefs[id] = !prefs[id]
      savePreferences()
      foley.setEnabled(prefs.audio)
      if (id === 'audio' && prefs.audio) foley.unlock()
      // Preserve keyboard focus and scroll position while toggling options.
      for (const value of document.querySelectorAll(`[data-do="${id}"] .value`)) {
        value.textContent = prefs[id] ? 'On' : 'Off'
        value.parentElement!.setAttribute('aria-pressed', String(prefs[id]))
      }
      icons()
      if (mode) updatePosition()
      return
    case 'fullscreen':
      if (document.fullscreenElement) void document.exitFullscreen()
      else if (document.fullscreenEnabled) void document.documentElement.requestFullscreen().catch(() => notify('Full screen unavailable'))
      return
    case 'cue': case 'table': case 'top': return camera(id)
    case 'spin':
      el('spin-panel').hidden = !el('spin-panel').hidden
      return
    case 'reset-spin':
      manualLift = 0
      return setSpin(0, 0)
    case 'strike': return strike()
    case 'skip': return director.skip()
    case 'retry': return retry()
    case 'replay':
      dismiss()
      if (last) replay(last)
      return
    case 'appeal': return reviewFoul()
    case 'accept':
      dismiss()
      appeal = false
      refresh()
      runOpponent()
      return
    case 'stay':
      offerConcede = false
      return updateDesk()
    case 'jump-clean': return decideJump(false)
    case 'jump-foul': return decideJump(true)
    case 'jump-replay':
      if (jump) replay(jump)
      return
    case 'edit':
      if (mode !== 'free' || director.moving) return
      editing = new LayoutEditor(frame.balls)
      rackOpen = true
      el('spin-panel').hidden = true
      if (director.cueView) camera('table')
      refresh()
      return
    case 'remove':
      if (editing?.selected) editing.position(editing.selected, null)
      refresh()
      return
    case 'cancel-edit': return finishEditing(false)
    case 'done': return finishEditing(true)
  }
}

const aimingKeys = new AimKeys()

function stopTurning() {
  aimingKeys.cancel()
}

function animateTurning(now: number) {
  if (!aimingKeys.active) return
  if (modal || (!mayShoot() && !editing && !director.canWatch)) stopTurning()
  const delta = aimingKeys.advance(now)
  if (delta) turn(delta)
  return aimingKeys.motion
}

function changeTurning(e: KeyboardEvent) {
  const key = controlKey(e)
  if (e.repeat || (!turnSide(key) && key !== 'shift')) return
  const now = performance.now()
  const at = e.timeStamp > 0 && e.timeStamp <= now ? e.timeStamp : now
  const delta = aimingKeys.change(key, e.type === 'keydown', e.shiftKey, director.cueView && !director.moving, at)
  if (delta) turn(delta)
  if (aimingKeys.active) director.invalidate()
}

function keyboard(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || modal) return
  const key = controlKey(e)
  if (!mode) {
    if (!el('home').hidden && (key === 'arrowdown' || key === 'arrowup')) {
      e.preventDefault()
      const choices = Array.from(el('menu').querySelectorAll('button'))
      const i = choices.findIndex(b => b === document.activeElement)
      const next = key === 'arrowdown' ? i + 1 : i < 0 ? choices.length - 1 : i - 1
      choices[(next + choices.length) % choices.length].focus()
    }
    return
  }
  if (e.target === el('words')) {
    if (key === 'escape') action('chat')
    return
  }
  if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return
  if (e.target instanceof HTMLInputElement && key.startsWith('arrow')) return
  if (key === 'shift') return changeTurning(e)
  if (editing && key.startsWith('arrow')) {
    e.preventDefault()
    const i = editing.selected
    if (i === null || !editing.balls[i].active) return
    const step = e.shiftKey ? .25 : 1
    const dx = Number(key === 'arrowright') - Number(key === 'arrowleft')
    const dy = Number(key === 'arrowdown') - Number(key === 'arrowup')
    const next = tableStep(director.view, editing.balls[i], dx, dy, step / 1000)
    if (!next || !editing.position(i, next)) return flash('readout', 'Blocked', 750)
    director.hover(null)
    updatePosition()
    flash('readout', step + ' mm', 750)
    return
  }
  if (e.repeat && !(key.startsWith('arrow') && document.activeElement === el('tip'))) return
  switch (key) {
    case 'escape':
      if (!el('more').hidden) action('more')
      else if (placing && !el('placement').hidden) finishPlacement(false)
      else if (!el('spin-panel').hidden) action('spin')
      else if (editing) action('cancel-edit')
      else show('menu')
      break
    case 'v': camera(); break
    case 't': camera(director.mode === 'top' ? (director.moving ? 'table' : previousStance) : 'top'); break
    case 'c': if (mayShoot()) setSpin(0, 0); break
    case 'w': camera('cue'); break
    case 'x':
      if (!placing && !editing) director.crouch(true)
      break
    case 's': camera('table'); break
    case 'a': case 'd':
      if (mayShoot() || editing || director.canWatch) changeTurning(e)
      break
    case 'p':
      if (frame.inHand && mayShoot()) {
        placing ??= frame
        if (director.mode !== 'top') camera('table')
        refresh()
      }
      break
    case 'g': action('guides'); break
    case 'm': action('audio'); break
    case 'r':
      if (e.shiftKey && retryEnabled()) retry()
      else if (director.canWatch) { stopTurning(); director.watch('reset') }
      else camera(director.cueView ? 'cue' : 'table')
      break
    case 'delete': case 'backspace':
      if (editing) action('remove')
      else if (key === 'backspace') retry()
      break
    case ' ':
      if (director.canSkip) director.skip()
      else if (director.cueView || !director.view.threeD || placing) strike()
      else if (mayShoot()) notify('Press W to aim', 900)
      break
    case 'enter':
      if (editing) finishEditing(true)
      else if (placing) finishPlacement(true)
      else if (director.cueView || !director.view.threeD) strike()
      break
    case 'arrowup': case 'arrowdown': case 'arrowleft': case 'arrowright': {
      if (!mayShoot() && !director.canWatch) return
      const sign = (key === 'arrowup' || key === 'arrowright') ? 1 : -1
      const horizontal = key === 'arrowleft' || key === 'arrowright'
      if (!director.moving && document.activeElement === el('tip')) {
        setSpin(aim.side + (horizontal ? sign * .04 : 0), aim.vertical + (horizontal ? 0 : sign * .04))
      } else if (horizontal) changeTurning(e)
      else if (director.view.threeD) camera(sign > 0 ? 'cue' : 'table')
      else updatePower(aim.power * 100 + sign * (e.shiftKey ? .1 : .5))
      break
    }
    default: return
  }
  e.preventDefault()
}

function finishPlacement(commit: boolean, stance: CameraMode = 'table') {
  if (placing && commit) frame = placing
  placing = null
  releaseControls()
  director.camera(stance, true)
  notify('')
  refresh()
}

function placeAt({ x, y }: { x: number, y: number }, confirm: boolean) {
  if (!placing || !mayShoot()) return
  const view = director.view
  // Track the centre of the white, with a cloth hit as a second choice
  // near the painted boundary. Keep the camera anchored to the starting spot.
  const white = placing.balls[0]
  const centre = view.point(x, y)
  const cloth = view.point(x, y, 0)
  let target = centre && canPlaceCue(frame, centre) ? centre : cloth && canPlaceCue(frame, cloth) ? cloth : null
  if (confirm && pick(view, placing.balls, x, y, 0)?.i === 0 && !target) target = white
  if (confirm && !target) return notify('Choose a clear spot inside the D')
  if (!target && centre) {
    const dx = Math.min(0, centre.x - BAULK)
    const radius = Math.hypot(dx, centre.z)
    if (centre.x > BAULK + RADIUS || radius > D_RADIUS + RADIUS) return
    const scale = D_RADIUS / Math.max(D_RADIUS, radius)
    target = { x: BAULK + dx * scale, z: centre.z * scale }
    // Slide up to an obstruction, always keeping the preview legal.
    if (!canPlaceCue(frame, target)) {
      let low = 0, high = 1
      for (let i = 0; i < 10; i++) {
        const k = (low + high) / 2
        if (canPlaceCue(frame, { x: white.x + (target.x - white.x) * k, z: white.z + (target.z - white.z) * k })) low = k
        else high = k
      }
      target = { x: white.x + (target.x - white.x) * low, z: white.z + (target.z - white.z) * low }
    }
  }
  if (!target) return
  placing = placeCue(frame, target)
  if (confirm) finishPlacement(true)
  else {
    updatePosition()
    director.hover(target)
  }
}

function bind(canvas: HTMLCanvasElement) {
  const view = director.view
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-icon]')) b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon!))
  const unlock = (event: Event) => {
    if (!(event.target instanceof Element && event.target.closest('#first-help'))) el('first-help').hidden = true
    if (!el('turn').hidden) el('turn').classList.add('leaving')
    if (mode || modal === 'private') foley.unlock()
  }
  canvas.addEventListener('pointerdown', () => {
    if (!el('more').hidden) action('more')
  })
  el('send').addEventListener('submit', e => {
    e.preventDefault()
    const field = el<HTMLInputElement>('words')
    if (opponent.sendPlayerMessage(field.value)) field.value = ''
    else field.setCustomValidity('Enter a plain text message without angle brackets.')
    field.reportValidity()
  })
  el('words').addEventListener('input', () => el<HTMLInputElement>('words').setCustomValidity(''))
  document.addEventListener('pointerdown', unlock, true)
  document.addEventListener('keydown', unlock, true)
  document.addEventListener('keydown', keyboard)
  document.addEventListener('keyup', e => {
    if (controlKey(e) === 'x') director.crouch(false)
    else changeTurning(e)
  })
  window.addEventListener('blur', () => {
    const original = pulling?.power
    releaseControls()
    director.releasePeek()
    if (original !== undefined && mayShoot()) updatePower(original * 100)
  })
  document.addEventListener('fullscreenchange', () => {
    icons()
    if (modal === 'menu') show('menu')
  })
  document.addEventListener('click', event => {
    const b = (event.target as Element).closest<HTMLButtonElement>('button[data-do]')
    if (!b || b.disabled || b.closest('[hidden]')) return
    if ((event as MouseEvent).detail) b.blur()
    action(b.dataset.do!)
  })
  document.addEventListener('change', event => {
    const item = event.target
    if (!(item instanceof HTMLSelectElement)) return
    if (item.id === 'driver') {
      el('endpoint').hidden = item.value !== 'endpoint'
      control('connect').textContent = item.value === 'local' ? 'Use local AI' : 'Connect'
    }
    if (item.id === 'format' || item.id === 'clock') {
      if (item.id === 'clock') prefs.clock = Number(item.value)
      else prefs.bestOf = Number(item.value)
      savePreferences()
    }
  })
  sheetEl.addEventListener('cancel', event => {
    event.preventDefault()
    closeModal()
  })
  sheetEl.addEventListener('click', event => {
    const box = sheetEl.getBoundingClientRect()
    if (event.target === sheetEl && (event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom)) closeModal()
  })
  power.addEventListener('input', () => updatePower(Number(power.value)))
  lift.addEventListener('input', () => {
    manualLift = Number(lift.value) * Math.PI / 180
    aimUI()
  })
  for (const slider of [power, lift]) slider.addEventListener('pointerup', () => slider.blur())
  spinPad(el('tip'), setSpin)
  releasePointers = gestures(canvas, {
    place: placeAt,
    hover(cursor) {
      if (editing && cursor && !modal) {
        const i = editing.next
        const p = view.point(cursor.x, cursor.y)
        return director.hover(p && i !== null ? p : null, !!p && i !== null && legalPoint(editing.balls, i, p))
      }
      if (!cursor || !mayShoot()) return director.hover(null)
      if (placing) return placeAt(cursor, false)
      director.hover(null)
    },
    canLook: button => !!mode && !modal && view.threeD && (director.mode === 'table' || director.cueView) &&
      (director.moving ? button === 0 : !editing && !placing && !jump),
    look(dx, dy) { director.look(dx, dy) },
    releasePeek: () => director.releasePeek(),
    begin(x, y, coarse) {
      activeGesture = null
      if (!mode || modal) return 'none'
      el('spin-panel').hidden = true
      if (director.moving || jump) return 'orbit'
      const b = pick(view, editing?.balls ?? frame.balls, x, y, coarse ? 11 : 4)
      if (editing) {
        activeGesture = b?.i ?? editing.next
        if (b) {
          editing.select(b.i)
          refresh()
        }
        return activeGesture === null ? 'orbit' : 'edit'
      }
      if (!mayShoot()) return 'orbit'
      if (placing) return 'place'
      if (director.mode === 'table') return 'look'
      if (!b && director.cueView) {
        pulling = grabCue(view, frame.balls[0], aim, x, y, coarse)
        if (pulling) return 'pull'
      }
      const cloth = view.point(x, y, 0)
      if (!director.cueView && (!cloth || Math.abs(cloth.x) > HALF_LENGTH || Math.abs(cloth.z) > HALF_WIDTH)) return 'orbit'
      return director.cueView ? 'fine' : 'aim'
    },
    point(kind, x, y, tap, coarse) {
      if (kind === 'pull' && pulling && mayShoot()) {
        const distance = (x - pulling.x) * pulling.ux + (y - pulling.y) * pulling.uy
        pulling.distance = distance
        updatePower(distance / pulling.travel * 100)
        return
      }
      const p = view.point(x, y, kind === 'look' ? 0 : undefined)
      if (director.moving || modal || !p) return
      if (kind === 'edit' && editing) {
        if (activeGesture === null) {
          if (tap) notify('Select a ball, then tap the cloth')
          return
        }
        const hit = pick(view, editing.balls, x, y, coarse ? 11 : 4)
        if (tap && hit?.i === activeGesture) return
        const changed = editing.position(activeGesture, p)
        if (!changed && tap) notify('Choose a clear spot')
        if (changed) refresh()
      } else if ((kind === 'look' || kind === 'aim' || kind === 'fine') && mayShoot()) {
        const white = frame.balls[0]
        const b = tap ? pick(view, frame.balls, x, y, coarse ? 7 : .6) : null
        if (b?.i === 0 || (!b && (Math.abs(p.x) > HALF_LENGTH || Math.abs(p.z) > HALF_WIDTH))) return
        if (kind === 'look') director.align()
        if (Math.hypot(p.x - white.x, p.z - white.z) > .018) adjust(towards(white, b ?? p))
      }
    },
    wheel(e) {
      const delta = e.deltaY
      if (!mode || modal || !delta) return
      el('turn').hidden = true
      const pixels = wheelPixels(delta, e.deltaMode)
      if (mayShoot() && e.altKey && (director.cueView || !view.threeD)) {
        // The requested angle can reach zero. The shaft still clears the rail
        // and any intervening balls, as on the touch elevation slider.
        manualLift = clamp((pixels < 0 ? aim.elevation : manualLift) - pixels * (e.shiftKey ? .00002 : .0002), 0, Math.PI / 4)
        aimUI()
        flash('readout', el('lift-value').textContent!, 850)
      } else if (mayShoot() && (director.cueView || !view.threeD)) {
        updatePower(aim.power * 100 + pixels * .05)
        if (e.shiftKey && view.threeD && mode !== 'free') flash('readout', power.value + '%', 850)
      } else if (editing || director.mode === 'top' || director.moving) {
        director.magnify(Math.exp(-pixels * (e.shiftKey ? .0001 : .001)))
      }
    },
    spin(dx, dy) {
      if (mayShoot() && !placing && (director.cueView || !view.threeD) && (dx || dy)) setSpin(aim.side + dx * tipTravel, aim.vertical - dy * tipTravel)
    },
    releaseCue(cancel) {
      if (!pulling) return
      const { distance, power } = pulling
      pulling = null
      if (cancel || distance < 7 || !mayShoot()) updatePower(power * 100)
      else {
        updatePosition()
        strike(undefined, true)
      }
    },
    turn,
    orbit(dx, dy) {
      if (!mode || modal || !view.threeD) return
      const old = director.mode
      director.orbit(dx, dy)
      if (old !== director.mode) icons()
    },
    zoom(factor) {
      if (mode && !modal) director.magnify(factor)
    }
  })
}
async function boot() {
  const canvas = el<HTMLCanvasElement>('table')
  const view = await openTable(canvas)
  director = new Director(view, foley, icons, animateTurning)
  foley.setEnabled(prefs.audio)
  bind(canvas)
  home()
  if (location.protocol !== 'file:') room.joinFromURL()
  el('loading').hidden = true
  canvas.addEventListener('webglcontextrestored', () => director.invalidate())
}

boot().catch(error => {
  console.error(error)
  el('loading').innerHTML = '<div>Table unavailable</div><button class="primary">Reload</button>'
  el('loading').querySelector('button')!.onclick = () => location.reload()
})
