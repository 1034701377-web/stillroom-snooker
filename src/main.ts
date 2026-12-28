import { getPlayer } from './agent/index.ts'
import { recordShot } from './ai/profile.ts'
import type { Difficulty, TurnDecision } from './ai/types.ts'
import { Foley } from './audio/foley.ts'
import { clamp, cueLift, firstAim, heading, towards } from './game/aim.ts'
import type { Frame, Response } from './game/frame.ts'
import { applyClockTimeout, clockStatus, finishFrame, newMatch, validBestOf, type MatchFormat } from './game/match.ts'
import { cancelTurn, opponent, prepare, resetOpponent, think } from './game/player.ts'
import { arrange, freeResult, layout, type Layout } from './game/practice.ts'
import type { Stroke } from './game/replay.ts'
import { HALF_LENGTH, HALF_WIDTH } from './game/table.ts'
import type { Point, Shot } from './game/types.ts'
import { AIM_INTERVAL_MS } from './net/protocol.ts'
import { RoomClient, type RoomEvent } from './net/room.ts'
import { initialDirection, simulate } from './physics/index.ts'
import { Director, openTable } from './render/director.ts'
import { pick, type CameraMode } from './render/view.ts'
import { canPlaceCue, concede, inspect, newFrame, nominate, placeCue, respond, settle, targets, validateShot } from './rules/index.ts'
import { gestures, grabCue, spinPad } from './ui/gestures.ts'
import { decisionCard, labels } from './ui/hud.ts'
import { board, breakAward, button, dialog, editor, icon, levels, toggle,
  type Mode, type Driver, type Preferences, type Sheet } from './ui/markup.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const control = (key: string) => document.querySelector<HTMLButtonElement>(`button[data-do="${key}"]`)!
const sheetEl = el<HTMLDialogElement>('sheet')
const power = el<HTMLInputElement>('power'), lift = el<HTMLInputElement>('lift')
const foley = new Foley()
const room = new RoomClient(online)
const prefKey = 'stillroom.options.v1'
const prefs: Preferences = { audio: true, guides: true, record: true, dots: false, clock: 0, bestOf: 1, difficulty: 'matched' }
try {
  const saved = JSON.parse(localStorage.getItem(prefKey) || '{}')
  for (const key of ['audio', 'guides', 'record', 'dots'] as const) {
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
let placementStart: Frame | null = null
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
let aim: Shot = initialAim()
let manualLift = 0
let startTime = 0
let suspendedAt = 0
let last: Stroke | null = null
let lastLift = 0
let jump: Stroke | null = null
let editing = false
let previousStance: CameraMode = 'table'
let placing = false
let selection: number | null = null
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
function retryEnabled() { return practice() || !!match.format.duo?.seats[0].allowRetry }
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
  if (mode === 'single') return ['You', getPlayer() ? (driver === 'demo' ? 'Simulated LLM' : 'LLM') : levels[prefs.difficulty] + ' AI']
  if (mode === 'online') return room.seat === 0 ? ['You', 'Guest'] : ['Host', 'You']
  return match.format.duo?.seats.map(seat => seat.name) ?? ['Player 1', 'Player 2']
}
function initialAim(): Shot {
  const opening = !frame.last && mode !== 'free'
  const on = mode === 'free' ? frame.balls : targets(frame)
  return { direction: firstAim(frame.balls, on, opening), power: opening ? .48 : .35, side: 0, vertical: 0, elevation: .035 }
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
function releaseControls() {
  releasePointers()
  activeGesture = null
  pulling = null
  placementStart = null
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
  for (const id of ['turn', 'foul', 'readout', 'reticle']) el(id).hidden = true
  notify('')
  el('announcement').hidden = true
  el('spin-panel').hidden = true
  selection = null
  releaseControls()
  appeal = editing = placing = false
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
    frame = { ...frame, balls: layout('line-up'), inHand: false }
    editing = true
  }
  el('stage').dataset.page = 'game'
  el('home').hidden = true
  el('game').hidden = false
  director.camera('table', true)
  enterTurn()
}
function icons() {
  const sound = control('audio')
  sound.innerHTML = icon(prefs.audio ? 'audio' : 'muted')
  sound.setAttribute('aria-label', prefs.audio ? 'Mute sound' : 'Enable sound')
  const full = control('fullscreen')
  full.hidden = !document.fullscreenEnabled
  full.innerHTML = icon(document.fullscreenElement ? 'exit' : 'fullscreen')
  full.setAttribute('aria-label', document.fullscreenElement ? 'Exit full screen' : 'Full screen')
  el('record').setAttribute('aria-pressed', String(prefs.record))
  el('record').querySelector('span')!.textContent = prefs.record ? 'On' : 'Off'
  director.cueDots = prefs.dots
  el('game').dataset.stance = director.mode
  el('stances').hidden = !director.view.threeD || editing || director.moving
  for (const b of el('stances').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.do === director.mode))
  const hints = director.cueView
    ? ['S Stand', 'Space Shot', 'Alt+Drag Spin', 'C Clear spin', 'Wheel Power', 'Alt+Wheel Elevation']
    : ['W Aim', 'A/D Turn', 'Drag Look', 'T Top view', 'R Reset']
  if (practice() && last && !director.cueView) hints[hints.length - 1] = 'R Retry'
  replaceHtml(el('shortcuts'), hints.map(h => h.replace(/^(\S+)/, '<kbd>$1</kbd>')).map(h => '<span>' + h + '</span>').join(''))
  el('shortcuts').hidden = !director.view.threeD || editing || director.moving || !mine()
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
  const pullback = pulling ? .044 + .245 * aim.power : .016 + .018 * aim.power
  const preview = mode === 'online' && room.peerOnline && !mine() ? remoteAim : null
  el('game').toggleAttribute('data-preview', !!preview)
  director.show(frame.balls, preview ?? aim, pullback, ready || !!preview, ready && prefs.guides,
    ready && placing, editing ? selection : frame.freeBallNominee, placementStart?.balls[0])
  if (mode === 'online' && ready && !frame.actions.length) {
    clearTimeout(previewTimer)
    if (!room.sendAim(aim)) previewTimer = window.setTimeout(() => {
      if (mode === 'online' && mayShoot()) room.sendAim(aim)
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
      text = decisionCard(frame, inspect(frame, initialDirection(aim)), appeal && !manualReview(), offerConcede, nominating)
    }
  }
  const desk = el('desk')
  replaceHtml(desk, text)
  desk.hidden = !text
}

function aimUI() {
  updatePosition()
  power.value = String(Math.round(aim.power * 1000) / 10)
  el('strength').textContent = power.value + '%'
  lift.value = String(Math.round(manualLift * 180 / Math.PI))
  for (const item of document.querySelectorAll<HTMLElement>('#tip span, #cue-dot i, #reticle i')) {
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
  el('table-tools').hidden = moving || editing
  el('placement').hidden = !can || !placing
  el('chat').hidden = mode !== 'single' || !getPlayer()
  control('chat').setAttribute('aria-expanded', String(!el('conversation').hidden))
  control('retry').hidden = !retryEnabled()
  control('retry').disabled = !last
  control('edit').hidden = mode !== 'free'
  el('skip').hidden = !moving
  el('editor').hidden = !editing
  if (editing) {
    el('editor').innerHTML = editor(frame.balls, selection)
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

function enterTurn(resetAim = true) {
  releaseControls()
  cancelTurn()
  stopClock()
  shotMs = 0
  placing = frame.inHand && !director.cueView && mine() && !frame.actions.length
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
  if (frame.last && frame.last.score < 0 && (frame.actions.length || frame.last.reasons.includes('Shot clock expired'))) {
    flash('foul', frame.last.reasons.join(' · ').replace('No contact', 'Missed ball on'), 3100)
  } else if (!editing && mode !== 'free' && mine() && !frame.actions.length) {
    const turn = mode === 'single' || mode === 'online' ? 'Your turn' : players()[frame.player]
    const target = labels(frame, inspect(frame, initialDirection(aim)), false).target
    if (frame.misses >= 2) flash('turn', 'Final warning · Next miss loses frame', 3500)
    else if (!placing) flash('turn', turn + ' · On ' + target, 1900)
  }
  runOpponent()
}

function runOpponent() {
  if (!aiSeat() || director.moving || modal || frame.winner !== null || jump || appeal || manualReview()) return
  think(frame, prefs.difficulty, prefs.record, perform, () => show('ai-error'))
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
  for (const id of ['foul', 'turn', 'readout', 'reticle', 'more']) el(id).hidden = true
  director.start(stroke, finish, drawn)
  refresh()
}

function strike(selected?: Shot, drawn = false) {
  if (!selected && !mayShoot()) return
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
  const after = mode === 'free' ? { ...before, balls: freeResult(sim) } : settle(before, shot, sim, elapsed)
  const stroke = { before, shot, sim, after, elapsed }
  if (mode === 'online' && !room.startShot(before, shot, after)) {
    refresh()
    return notify('Waiting for the other player')
  }
  beforeMatch = match
  beforeFrameMs = frameMs
  lastLift = manualLift
  last = stroke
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
  if (frame.last && frame.last.score < 0 && mode !== 'free') {
    appeal = mode === 'single' && before.player === 0 && !!frame.actions.length
    if (!frame.actions.length) notify('Foul · ' + -frame.last.score)
  }
  enterTurn()
}

function decideJump(foul: boolean) {
  if (!jump) return
  const { before, shot, sim, elapsed } = jump
  sim.jumpFoul = foul
  jump.after = settle(before, shot, sim, elapsed)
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
  jump = null
  el('announcement').hidden = true
  notify('')
  enterTurn(false)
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
  stopClock()
  el('announcement').hidden = el('rule-banner').hidden = el('more').hidden = true
  el('turn').hidden = el('foul').hidden = el('reticle').hidden = el('readout').hidden = true
  if (!modal) {
    if (pulling) aim.power = pulling.power
    releaseControls()
    suspendedAt = performance.now()
    if (mode !== 'online') director.pause(true)
    cancelTurn()
  }
  modal = page
  sheetEl.innerHTML = dialog(page, {
    mode, frame, match, players: players(), prefs, verdict, threeD: director.view.threeD,
    canReplay: !!last && !director.moving && mode !== 'online',
    canRetry: retryEnabled() && !!last && !editing && !director.moving,
    driver,
    canConcede: !director.moving && mine() && inspect(frame).canConcede
  })
  if (!sheetEl.open) sheetEl.showModal()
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
  if (!mode || !director.view.threeD) return
  if (director.mode !== 'top') previousStance = director.mode
  director.camera(next ?? (director.mode === 'table' ? 'cue' : director.mode === 'cue' ? 'top' : 'table'), true)
  if (director.cueView) {
    placing = false
    el('placement').hidden = true
  }
  icons()
  updatePosition()
}
function setSpin(x: number, y: number) {
  const len = Math.max(1, Math.hypot(x, y))
  aim = { ...aim, side: x / len, vertical: y / len }
  flash('reticle', '')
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
  const d = aim.direction
  adjust(heading(Math.atan2(d.z, d.x) + delta))
}
function updatePower(percent: number) {
  aim = { ...aim, power: clamp(Math.round(percent * 10), 10, 1000) / 1000 }
  aimUI()
  flash('readout', 'Power · ' + power.value + '%')
}

function chooseBall(n: number) {
  const candidates = frame.balls.filter(b => b.n === n)
  const ball = candidates.find(b => !b.active) ?? candidates[0]
  selection = ball.i
  refresh()
}
function positionBall(i: number, p: Point | null, warn: boolean) {
  const balls = arrange(frame.balls, i, p)
  if (balls !== frame.balls) {
    last = null
    frame = { ...frame, balls }
    selection = p ? i : null
    updatePosition()
  } else if (warn) notify('Choose a clear spot')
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
  if (id.startsWith('ball-')) return chooseBall(Number(id.slice(5)))
  if (id.startsWith('layout-')) {
    dismiss()
    frame = { ...frame, balls: layout(id.slice(7) as Layout) }
    selection = null
    last = null
    aim = initialAim()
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
      menu.innerHTML = toggle('record', 'Record shots', prefs.record) + button('opponent', 'Opponent / LLM') +
        (mode === 'free' ? '' : button('concede', 'Concede frame')) +
        toggle('dots', 'Cue ball dots', prefs.dots) + toggle('guides', 'Aiming guide', prefs.guides) +
        button('controls', 'Controls') + button('settings', 'Settings')
      if (mode !== 'free') control('concede').disabled = !mine() || !inspect(frame).canConcede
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
    case 'audio': case 'guides': case 'record': case 'dots':
      prefs[id] = !prefs[id]
      savePreferences()
      foley.setEnabled(prefs.audio)
      if (id === 'audio' && prefs.audio) foley.unlock()
      if (modal === 'settings') show('settings')
      if (!el('more').hidden) el('more').querySelector(`[data-do="${id}"] .value`)!.textContent = prefs[id] ? 'On' : 'Off'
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
      editing = true
      selection = null
      el('spin-panel').hidden = true
      camera('top')
      refresh()
      return
    case 'remove':
      if (selection !== null && selection > 0) positionBall(selection, null, false)
      refresh()
      return
    case 'done':
      editing = false
      selection = null
      camera('table')
      enterTurn()
      return
  }
}

function keyboard(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || modal || !mode) return
  const key = e.key.toLowerCase()
  if (e.target === el('words')) {
    if (key === 'escape') action('chat')
    return
  }
  if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return
  if (e.target instanceof HTMLInputElement && key.startsWith('arrow')) return
  if (e.repeat && !key.startsWith('arrow') && key !== 'a' && key !== 'd') return
  switch (key) {
    case 'escape':
      if (!el('more').hidden) action('more')
      else if (placing && !el('placement').hidden) {
        if (placementStart) frame = placementStart
        releaseControls()
        placing = false
        refresh()
      }
      else if (!el('spin-panel').hidden) action('spin')
      else if (editing) action('done')
      else show('menu')
      break
    case 'v': camera(); break
    case 't': camera(director.mode === 'top' ? previousStance : 'top'); break
    case 'c': if (mayShoot()) setSpin(0, 0); break
    case 'w': camera('cue'); break
    case 'x':
      if (director.view.threeD && director.cueView) director.crouch()
      break
    case 's': camera('table'); break
    case 'a': case 'd': turn((key === 'a' ? -1 : 1) * (e.shiftKey ? .0001 : director.cueView ? .0014 : .018)); break
    case 'p':
      if (frame.inHand && mayShoot()) {
        placing = true
        camera('top')
        refresh()
      }
      break
    case 'g': action('guides'); break
    case 'm': action('audio'); break
    case 'r':
      if (last && !editing && (practice() || (e.shiftKey && retryEnabled()))) retry()
      else camera('table')
      break
    case 'delete': case 'backspace':
      if (editing) action('remove')
      else if (key === 'backspace') retry()
      break
    case ' ':
      if (director.moving) director.skip()
      else strike()
      break
    case 'enter': strike(); break
    case 'arrowup': case 'arrowdown': case 'arrowleft': case 'arrowright': {
      if (!mayShoot()) return
      const sign = (key === 'arrowup' || key === 'arrowright') ? 1 : -1
      const horizontal = key === 'arrowleft' || key === 'arrowright'
      if (document.activeElement === el('tip')) {
        setSpin(aim.side + (horizontal ? sign * .04 : 0), aim.vertical + (horizontal ? 0 : sign * .04))
      } else if (horizontal) turn(sign * (e.shiftKey ? .0001 : director.cueView ? .00055 : .018))
      else updatePower(aim.power * 100 + sign * (e.shiftKey ? .1 : .5))
      break
    }
    default: return
  }
  e.preventDefault()
}

function bind(canvas: HTMLCanvasElement) {
  const view = director.view
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-icon]')) b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon!))
  const unlock = () => {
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
    begin(x, y, coarse) {
      activeGesture = null
      if (!mode || modal) return 'none'
      el('spin-panel').hidden = true
      if (director.moving || jump) return 'orbit'
      const b = pick(view, frame.balls, x, y, coarse ? 11 : 4)
      if (editing) {
        activeGesture = b?.i ?? selection
        if (b) {
          selection = b.i
          refresh()
        }
        return 'edit'
      }
      if (!mayShoot()) return 'orbit'
      const spot = view.point(x, y, 0)
      if (frame.inHand && !director.cueView && (b?.i === 0 || (spot && canPlaceCue(frame, spot)))) {
        placementStart = frame
        return 'place'
      }
      if (!coarse && view.threeD && director.mode === 'table') return 'orbit'
      if (!b && view.threeD) {
        pulling = grabCue(view, frame.balls[0], aim, x, y, coarse)
        if (pulling) return 'pull'
      }
      const cloth = view.point(x, y, 0)
      if (!director.cueView && (!cloth || Math.abs(cloth.x) > HALF_LENGTH || Math.abs(cloth.z) > HALF_WIDTH)) return 'orbit'
      return director.cueView || director.mode === 'table' ? 'fine' : 'aim'
    },
    point(kind, x, y, tap, coarse) {
      if (kind === 'pull' && pulling && mayShoot()) {
        const distance = (x - pulling.x) * pulling.ux + (y - pulling.y) * pulling.uy
        pulling.distance = distance
        updatePower(distance / pulling.travel * 100)
        return
      }
      const p = view.point(x, y, kind === 'place' ? 0 : undefined)
      if (director.moving || modal || !p) return
      if (kind === 'edit' && editing) {
        if (activeGesture === null) {
          if (tap) notify('Select a ball, then tap the cloth')
          return
        }
        const hit = pick(view, frame.balls, x, y, coarse ? 11 : 4)
        if (!tap || hit?.i !== activeGesture) positionBall(activeGesture, p, tap)
        if (tap || !hit) refresh()
      } else if (kind === 'place' && mayShoot()) {
        const next = placeCue(frame, p)
        if (next === frame && tap) notify('Choose a clear spot inside the D')
        frame = next
        aimUI()
      } else if ((kind === 'aim' || kind === 'fine') && mayShoot()) {
        const white = frame.balls[0]
        const b = tap ? pick(view, frame.balls, x, y, coarse ? 7 : .6) : null
        if (Math.hypot(p.x - white.x, p.z - white.z) > .018) adjust(towards(white, b && b.i ? b : p))
      }
    },
    placed(cancel) {
      if (!placementStart) return
      if (cancel) frame = placementStart
      if (frame !== placementStart) placing = false
      placementStart = null
      refresh()
    },
    wheel(e) {
      if (!mode || modal || !e.deltaY) return
      el('turn').hidden = true
      const step = -Math.sign(e.deltaY)
      if (mayShoot() && e.altKey) {
        manualLift = clamp(aim.elevation + step * Math.PI / 180, 0, Math.PI / 4)
        aimUI()
        flash('readout', 'Elevation · ' + el('lift-value').textContent)
      } else if (mayShoot() && (director.cueView || !view.threeD)) {
        updatePower(aim.power * 100 + step * (e.shiftKey ? .5 : 2))
      } else director.magnify(Math.exp(step * .1))
    },
    spin(dx, dy) {
      if (mayShoot() && (dx || dy)) setSpin(aim.side + dx / 120, aim.vertical - dy / 120)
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
  director = new Director(view, foley)
  foley.setEnabled(prefs.audio)
  bind(canvas)
  home()
  room.joinFromURL()
  el('loading').hidden = true
  canvas.addEventListener('webglcontextrestored', () => director.invalidate())
}

boot().catch(error => {
  console.error(error)
  el('loading').innerHTML = '<div>Table unavailable</div><button class="primary">Reload</button>'
  el('loading').querySelector('button')!.onclick = () => location.reload()
})
