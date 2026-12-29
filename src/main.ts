import { getPlayer } from './agent/index.ts'
import { recordShot } from './ai/profile.ts'
import type { Difficulty, TurnDecision } from './ai/types.ts'
import { Foley } from './audio/foley.ts'
import { addressShot } from './game/bridge.ts'
import type { Frame, Response } from './game/frame.ts'
import { DecisionClock } from './game/clock.ts'
import { finishFrame, newMatch } from './game/match.ts'
import { opponentPanel } from './app/opponentPanel.ts'
import { reviewStroke } from './app/reviewer.ts'
import { bindTableInput } from './app/tableInput.ts'
import { spectatorFrame, tablePreview } from './app/tablePreview.ts'
import { cancelTurn, prepare, resetOpponent, think } from './app/player.ts'
import { practiceLink } from './app/practiceLink.ts'
import { LayoutEditor, layouts, type PracticeSetup } from './game/practice.ts'
import type { Stroke } from './game/replay.ts'
import { isPractice, localFormat, openingShot, playShot, receiveShot, retryAllowed, ruleOnJump,
  type Mode, type PlayedStroke } from './game/session.ts'
import type { Point, Shot } from './game/types.ts'
import { AIM_INTERVAL_MS, type AimPreview } from './net/protocol.ts'
import { RoomClient, type RoomEvent } from './net/room.ts'
import { initialDirection } from './physics/index.ts'
import { Director, openTable } from './render/director.ts'
import { drawGap, readyGap } from './render/stroke.ts'
import type { CameraMode } from './render/view.ts'
import { COLOURS, concede, inspect, newFrame, nominate, placeCue, respond, validateShot } from './rules/index.ts'
import { announce, control, el, flash, focusTable, notify, replaceHtml } from './ui/dom.ts'
import { copyRoomLink } from './ui/invitation.ts'
import { PlacementCursor, placementTarget } from './ui/placement.ts'
import { preferences } from './ui/preferences.ts'
import { decisionCard, failureReason, labels } from './ui/hud.ts'
import { basicControls, board, breakAward, button, dialog, editor, icon, levels, shortcuts, toggle,
  type Sheet } from './ui/markup.ts'

const sheetEl = el<HTMLDialogElement>('sheet')
const power = el<HTMLInputElement>('power'), lift = el<HTMLInputElement>('lift')
const tipDots = document.querySelectorAll<HTMLElement>('#tip span, #cue-dot i')
const requestedTip = el('requested-tip')
const foley = new Foley()
const room = new RoomClient(online)
const settings = preferences()
const { prefs } = settings

let modal: Sheet | null = null
let nominating = false
let rackOpen = true
let remoteAim: AimPreview | null = null
let previewTimer = 0
let clockTimer = 0
const clock = new DecisionClock()
let director: Director
let mode: Mode | null = null
let frame = newFrame()
let match = newMatch()
let last: PlayedStroke | null = null
let aim: Shot = openingShot(null, frame, null)
let manualLift = 0
let jump: PlayedStroke | null = null
let editing: LayoutEditor | null = null
let customRack: PracticeSetup | undefined
let placing: PlacementCursor | null = null
let appeal = false
let offerConcede = true
let roomState = ''
let cancelReview: (() => void) | null = null
let input: ReturnType<typeof bindTableInput>

const chat = opponentPanel(() => {
  if (mode === 'single') {
    refresh()
    runOpponent()
  }
})
room.onAim = shot => {
  remoteAim = shot
  if (mode === 'online' && !mine() && !director.moving) {
    updatePosition()
    if (frame.ballOn === COLOURS || frame.freeBall) liveLabels()
  }
}

function practice() { return isPractice(mode) }
function retryEnabled() { return retryAllowed(mode, match, last?.before ?? frame) }
function aiSeat() { return mode === 'single' && frame.player === 1 }
function manualReview() { return frame.actions.includes('award-free') }
function mine() {
  return mode === 'online' ? room.peerOnline && room.seat === frame.player : !aiSeat()
}
function readyToPlay() {
  return !!mode && !jump && !editing && !director.moving && mine() && frame.winner === null &&
    (!frame.actions.length || frame.actions.includes('play-on'))
}
function mayShoot() { return !modal && readyToPlay() }

function players() {
  if (practice()) return ['Practice']
  if (mode === 'single') return ['You', getPlayer() ? (chat.driver === 'demo' ? 'Simulated LLM' : 'LLM') : levels[prefs.difficulty] + ' AI']
  if (mode === 'online') return room.seat === 0 ? ['You', 'Guest'] : ['Host', 'You']
  return match.format.duo?.seats.map(seat => seat.name) ?? ['Player 1', 'Player 2']
}
function initialAim() { return openingShot(mode, frame, last, customRack) }
function resetAim() {
  aim = initialAim()
  manualLift = mode === 'free' && frame.balls === customRack?.balls ? customRack.lift ?? 0 : 0
}

function clearDesk() {
  stopClock()
  clearTimeout(previewTimer)
  remoteAim = null
  clock.reset()
  rackOpen = true
  chat.clear()
  el('more').hidden = true
  for (const id of ['turn', 'foul', 'readout']) el(id).hidden = true
  notify('')
  el('announcement').hidden = true
  el('spin-panel').hidden = true
  input.reset()
  appeal = false
  editing = null
  placing = null
  jump = last = null
  cancelReview?.()
  cancelReview = null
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

interface StartOptions { nextFrame?: boolean, received?: Frame, drill?: PracticeSetup }
function start(kind: Mode, { nextFrame, received, drill }: StartOptions = {}) {
  if (kind === 'online') match = room.match!
  else if (!nextFrame) {
    let duo = match.format.duo
    if (kind === 'duo' && modal === 'duo') {
      const allowRetry = el<HTMLInputElement>('allow-retry').checked
      const seat = (id: string, n: number) => ({ name: el<HTMLInputElement>(id).value.trim() || 'Player ' + n, allowRetry })
      duo = { seats: [seat('first', 1), seat('second', 2)] }
    }
    match = newMatch(localFormat(kind, prefs, duo))
  }
  clearDesk()
  mode = kind
  frame = received ?? newFrame(match.breaker)
  if (kind === 'free') {
    if (!nextFrame || !customRack) customRack = drill ?? LayoutEditor.preset('line-up')
    frame = { ...frame, balls: customRack.balls, inHand: false }
    if (!nextFrame && !drill) editing = new LayoutEditor(frame.balls)
  }
  el('stage').dataset.page = 'game'
  el('game').toggleAttribute('data-solo', practice())
  el('home').hidden = true
  el('game').hidden = false
  focusTable()
  director.camera(drill ? 'cue' : 'table', true)
  enterTurn()
  if (settings.showHelp && prefs.hints && !editing && kind !== 'online' && director.view.threeD &&
      matchMedia('(pointer: fine) and (min-width: 950px) and (min-height: 580px)').matches) {
    el('first-help').innerHTML = basicControls()
    el('first-help').hidden = false
    settings.rememberHelp()
  }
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
  clock.pause(performance.now())
}

function tickClock() {
  window.clearTimeout(clockTimer)
  if (!mode) return false
  const paused = !!(modal || director.moving || editing || jump || appeal)
  const { remaining, frameClock, expired, wakeAfter } = clock.read(performance.now(), frame, match.format, paused)
  const timer = document.getElementById('timer')
  if (timer && remaining !== null) {
    const seconds = Math.ceil(remaining / 1000)
    timer.textContent = frameClock
      ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : seconds + 's'
    timer.classList.toggle('urgent', seconds <= 5)
  }
  if (expired) {
    frame = expired
    enterTurn()
    return true
  }
  if (wakeAfter !== undefined) clockTimer = window.setTimeout(tickClock, wakeAfter)
  return false
}

function watching() {
  return mode === 'online' && room.peerOnline && !mine() && !director.moving ? remoteAim : null
}

function address() {
  return addressShot(frame.balls, aim, manualLift)
}

function sendPreview(cue?: Shot) {
  if (mode !== 'online' || !readyToPlay() || frame.actions.length) return
  const target = placing?.legal ? placing.point : null
  room.sendAim(tablePreview(frame, cue ?? address(), !placing && (director.cueView || !director.view.threeD), target))
  return true
}

function schedulePreview(cue?: Shot) {
  if (!sendPreview(cue)) return
  clearTimeout(previewTimer)
  // Send one quiet update in case a throttle suppressed the last change.
  previewTimer = window.setTimeout(sendPreview, 2 * AIM_INTERVAL_MS)
}

function updatePosition() {
  if (director.moving || !mode) return
  const cue = address()
  showContact(cue)
  const degrees = Math.round(cue.elevation * 180 / Math.PI) + '°'
  if (el('lift-value').textContent !== degrees) el('lift-value').textContent = degrees
  const ready = readyToPlay()
  const preview = watching()
  const shown = spectatorFrame(frame, preview)
  const marker = preview?.stance === 'placing' && preview.cuePosition ?
    { point: preview.cuePosition, legal: true } : ready ? placing ?? undefined : undefined
  const pullback = input.pulling ? drawGap(aim.power) : readyGap(preview?.power ?? aim.power)
  el('game').toggleAttribute('data-preview', !!preview)
  const showCue = preview ? (preview.stance ?? 'cue') === 'cue' :
    !placing && ready && (director.cueView || !director.view.threeD)
  director.show(editing?.balls ?? shown.balls, preview ?? cue, pullback, showCue, showCue && ready && prefs.guides, {
    observing: !!preview,
    lift: preview ? undefined : manualLift,
    editing: !!editing,
    placement: marker,
    selected: editing ? editing.selected : shown.freeBallNominee,
    showPower3D: director.cueView && mayShoot() && !placing
  })
  schedulePreview(cue)
}

function sightedInfo(shown = frame) {
  const shot = director.sightedShot
  return inspect(shown, shot && shown.ballOn === COLOURS ? initialDirection(shot) : undefined)
}

function liveLabels() {
  if (mode === 'free' || frame.winner !== null) {
    el('rule-banner').hidden = true
    return
  }
  const shown = spectatorFrame(frame, watching())
  const { ball, flags } = labels(shown, sightedInfo(shown), director.moving)
  replaceHtml(el('ball-on'), ball)
  const banner = el('rule-banner')
  replaceHtml(banner, flags)
  banner.hidden = !flags || !!modal
}

function updateDesk() {
  let text = ''
  control('nominate').hidden = !mayShoot() || mode === 'free' || frame.actions.length > 0 || !(frame.freeBall || frame.ballOn === COLOURS)
  if (!director.moving && frame.winner === null && mode !== 'free') {
    if (jump) {
      text = `<div class="cap">Jump ball review</div><p>Did the white pass over the object ball illegally?</p>
        <div class="acts">${button('jump-clean', 'Legal')}${button('jump-foul', 'Foul')}${button('jump-replay', 'Replay')}</div>`
    } else if (mine() || appeal || (manualReview() && mode === 'single')) {
      text = decisionCard(frame, sightedInfo(), appeal && !manualReview(), !practice() && offerConcede, nominating)
    }
  }
  const desk = el('desk')
  replaceHtml(desk, text)
  desk.hidden = !text
  el('game').toggleAttribute('data-decision', !!text && (!!frame.actions.length || !!jump))
}

function showContact(cue: Shot) {
  for (const item of tipDots) {
    item.style.left = 50 + cue.side * 43 + '%'
    item.style.top = 50 - cue.vertical * 43 + '%'
  }
  requestedTip.hidden = Math.abs(cue.vertical - aim.vertical) < .02
  if (!requestedTip.hidden) {
    requestedTip.style.left = 50 + aim.side * 43 + '%'
    requestedTip.style.top = 50 - aim.vertical * 43 + '%'
  }
}

function aimUI() {
  updatePosition()
  power.value = String(Math.round(aim.power * 1000) / 10)
  el('strength').textContent = power.value + '%'
  if (mode === 'free') el('drill-power').textContent = power.value + '%'
  lift.value = String(Math.round(manualLift * 180 / Math.PI))
  liveLabels()
  updateDesk()
}
function refresh() {
  if (!mode) return
  const moving = director.moving
  const open = frame.winner === null
  const can = readyToPlay()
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

function settleControls() {
  // Only a spectator action can cross the last frame. W, R, a new
  // placement or a referee decision always returns control explicitly.
  if (!director.observingTable || placing || !mayShoot()) input.release()
}

function enterTurn(reason: 'new' | 'settled' | 'retry' | 'play-on' = 'new') {
  const restored = reason === 'retry'
  cancelTurn()
  stopClock()
  if (!restored) clock.reset(clock.frameMs)
  // A retry restores a white already placed. P is still available to
  // move it again, but incidental mouse motion must leave it alone.
  placing = !restored && frame.inHand && mine() && !frame.actions.length && frame.winner === null ? placementCursor() : null
  if (reason === 'settled') settleControls()
  else input.release()
  if (placing) director.camera('table', true)
  nominating = frame.freeBall && !frame.freeBallDeclined
  el('more').hidden = true
  el('turn').hidden = el('foul').hidden = true
  if (!restored && reason !== 'play-on') resetAim()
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
    const target = labels(frame, sightedInfo(), false).target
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
  clearTimeout(previewTimer)
  input.release()
  el('spin-panel').hidden = true
  stopClock()
  for (const id of ['foul', 'turn', 'readout', 'more']) el(id).hidden = true
  director.start(stroke, finish, drawn)
  refresh()
}

function strike(selected?: Shot, drawn = false) {
  if (!mode || (!selected && !mayShoot())) return
  if (!selected && placing) return notify(director.view.threeD ? 'Place the white or press W to aim' : 'Place the white first')
  if (tickClock()) return
  const shot = selected ? { ...selected } : address()
  const takeover = !selected && frame.actions.includes('play-on')
  const before = takeover ? respond(frame, 'play-on') : frame
  if (takeover && before.winner !== null) {
    if (commit(before)) enterTurn()
    return
  }
  const issue = mode === 'free' ? null : validateShot(before, shot)
  if (issue) {
    if (!selected && !takeover && (before.freeBall || (before.ballOn === COLOURS && !before.nominatedColour))) {
      nominating = true
      updateDesk()
    }
    return notify(takeover && before.freeBall ? 'Select Play On to choose a free ball' : issue)
  }
  if (takeover && !commit(before)) return
  stopClock()
  const stroke = playShot(mode, before, shot, clock.shotSeconds, {
    match, frameMs: clock.frameMs, lift: manualLift, requestedHeight: selected ? shot.vertical : aim.vertical
  })
  if (mode === 'online' && !room.startShot(before, shot, stroke.after)) {
    refresh()
    return notify('Waiting for the other player')
  }
  last = stroke
  placing = null
  play(stroke, () => {
    if (stroke.sim.jumpReview && mode !== 'free' && mode !== 'online') {
      input.release()
      frame = { ...before, balls: stroke.sim.balls }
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
    if (!modal) announce(breakAward(points))
  }
  if (frame.last && frame.last.score < 0 && !practice()) {
    appeal = mode === 'single' && before.player === 0 && !!frame.actions.length
    if (!frame.actions.length) notify('Foul · ' + -frame.last.score)
  }
  enterTurn('settled')
}

function decideJump(foul: boolean) {
  if (!jump) return
  const stroke = ruleOnJump(jump, foul, mode === 'practice')
  last = stroke
  jump = null
  complete(stroke)
}

function replay(stroke: Stroke) {
  if (director.moving) return
  const prior = frame
  frame = stroke.before
  cancelTurn()
  play(stroke, () => {
    frame = prior
    if (readyToPlay()) director.resumeAim(frame.balls[0], aim.direction)
    settleControls()
    refresh()
    runOpponent()
  })
}
function retry() {
  if (!retryEnabled() || !last?.restore || editing || director.moving) return
  if (modal) dismiss()
  stopClock()
  clock.reset(last.restore.frameMs, last.elapsed * 1000)
  match = last.restore.match
  frame = last.before
  aim = { ...last.shot, vertical: last.restore.requestedHeight ?? last.shot.vertical }
  manualLift = last.restore.lift
  jump = last = null
  director.camera('table', true)
  el('announcement').hidden = true
  notify('')
  enterTurn('retry')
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
    enterTurn(action === 'play-on' ? 'play-on' : 'new')
  }
}

function reviewFoul() {
  const stroke = last
  if (!stroke || !appeal || cancelReview) return
  show('reviewing')
  cancelReview = reviewStroke(stroke, ruling => {
    cancelReview = null
    if (last !== stroke) return
    if (!ruling) {
      dismiss()
      notify('Review unavailable. The original call stands.')
      return
    }
    const original = stroke.after.last
    const agreed = ruling.last?.foulCode === original?.foulCode && ruling.last?.score === original?.score
    if (!agreed) {
      frame = ruling
      last = { ...stroke, after: ruling }
      appeal = false
    }
    show('verdict', agreed ? 'Foul confirmed' : 'Ruling revised')
    refresh()
  })
}

function show(page: Sheet, verdict?: string) {
  if (page === 'controls') settings.rememberHelp()
  el('first-help').hidden = true
  stopClock()
  el('announcement').hidden = el('rule-banner').hidden = el('more').hidden = true
  el('turn').hidden = el('foul').hidden = el('instant-replay').hidden = el('skip').hidden = el('readout').hidden = true
  if (!modal) {
    if (input.pulling) aim.power = input.pulling.power
    input.release()
    if (mode !== 'online') director.pause(true)
    cancelTurn()
  }
  modal = page
  sheetEl.dataset.panel = page
  sheetEl.innerHTML = dialog(page, {
    mode, frame, match, players: players(), prefs, verdict, threeD: director.view.threeD,
    canReplay: !!last && !director.moving && !editing,
    canRetry: retryEnabled() && !!last && !editing && !director.moving,
    driver: chat.driver,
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
  if (mode) focusTable()
  if (mode !== 'online') director.pause(false)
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
      start('online', { received: frame })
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
    const stroke = receiveShot(frame, event.shot, event.result)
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
  if (link) void copyRoomLink(link, () => modal === 'private' && room.inviteURL === link)
}

function adjust(direction: Point) {
  if (!mayShoot()) return
  aim = { ...aim, direction }
  updatePosition()
  if (mode !== 'free' && (frame.ballOn === COLOURS || frame.freeBall)) {
    liveLabels()
    updateDesk()
  }
}
function finishEditing(commit: boolean, stance: CameraMode = 'table') {
  if (!editing) return
  input.release()
  const changed = commit && editing.balls !== frame.balls
  if (changed) {
    // Editing a loose ball must leave the player's shot alone. Recompute
    // only the minimum clearance above the new layout, not a new target.
    customRack = { balls: editing.balls, opening: editing.opening ?? { ...aim }, lift: editing.opening ? 0 : manualLift }
    frame = { ...newFrame(), inHand: false, balls: customRack.balls }
    last = null
    resetAim()
  }
  editing = null
  el('readout').hidden = true
  notify('')
  director.camera(stance, true)
  refresh()
}

function action(id: string, event?: Event) {
  if (id.startsWith('level-')) {
    prefs.difficulty = id.slice(6) as Difficulty
    settings.save()
    return start('single')
  }
  if (id.startsWith('respond-')) return follow(id.slice(8) as Response)
  if (id.startsWith('nominate-')) {
    // A declaration changes the rules of this stroke, never its aim.
    frame = nominate(frame, id === 'nominate-clear' ? null : Number(id.slice(9)))
    notify('')
    nominating = false
    refresh()
    return
  }
  if (id.startsWith('ball-') && editing) {
    editing.choose(Number(id.slice(5)))
    return refresh()
  }
  if (id.startsWith('layout-') && editing) {
    const layout = layouts.find(kind => id === 'layout-' + kind)
    if (!layout) return
    dismiss()
    editing = LayoutEditor.preset(layout)
    refresh()
    return
  }
  switch (id) {
    case 'single': case 'duo': case 'practice': case 'private': case 'opponent': return show(id)
    case 'create': return room.create(newFrame(), prefs.bestOf)
    case 'connect': case 'disconnect':
      if (chat.connect(id === 'disconnect')) closeModal()
      return
    case 'chat': return chat.toggle()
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
      return start(mode!, { nextFrame: match.winner === null })
    case 'restart-now': return start(mode!, { nextFrame: true })
    case 'concede-now':
      dismiss()
      if (commit(concede(frame))) enterTurn()
      return
    case 'audio': case 'guides': case 'record': case 'dots': case 'hints': case 'adaptive':
      prefs[id] = !prefs[id]
      settings.save()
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
    case 'cue': case 'table': return input.camera(id, event)
    case 'reposition':
      if (frame.inHand && mayShoot()) {
        placing ??= placementCursor()
        input.camera('table')
        refresh()
      }
      return
    case 'spin':
      el('spin-panel').hidden = !el('spin-panel').hidden
      if (el('spin-panel').hidden) focusTable()
      return
    case 'reset-spin':
      manualLift = 0
      return input.setSpin(0, 0)
    case 'strike': return input.strike(event)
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
      if (director.cueView) input.camera('table')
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

function placementCursor() {
  return new PlacementCursor(cursor => placementTarget(director.view, frame, cursor))
}

function finishPlacement(stance: CameraMode = 'table') {
  placing = null
  input.release()
  director.camera(stance, true)
  notify('')
  refresh()
}

function placeAt(cursor: { x: number, y: number } | null, confirm: boolean) {
  if (!placing || !mayShoot()) return
  const changed = placing.reproject(cursor)
  if (confirm && placing.legal && placing.point) {
    frame = placeCue(frame, placing.point)
    return finishPlacement()
  }
  if (changed) {
    director.invalidate()
    schedulePreview()
  }
}

function bind(canvas: HTMLCanvasElement) {
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-icon]')) b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon!))
  const unlock = (event: Event) => {
    if (!(event.target instanceof Element && event.target.closest('#first-help'))) el('first-help').hidden = true
    if (!el('turn').hidden) el('turn').classList.add('leaving')
    if (mode || modal === 'private') foley.unlock()
  }
  canvas.addEventListener('pointerdown', () => {
    if (!el('more').hidden) action('more')
  })
  document.addEventListener('pointerdown', unlock, true)
  document.addEventListener('keydown', unlock, true)
  document.addEventListener('fullscreenchange', () => {
    icons()
    if (modal === 'menu') show('menu')
  })
  document.addEventListener('click', event => {
    const b = (event.target as Element).closest<HTMLButtonElement>('button[data-do]')
    if (!b || b.disabled || b.closest('[hidden]')) return
    if ((event as MouseEvent).detail) b.blur()
    action(b.dataset.do!, event)
  })
  document.addEventListener('change', event => {
    const item = event.target
    if (!(item instanceof HTMLSelectElement)) return
    if (item.id === 'format' || item.id === 'clock') {
      if (item.id === 'clock') prefs.clock = Number(item.value)
      else prefs.bestOf = Number(item.value)
      settings.save()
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
  input = bindTableInput(canvas, director, {
    read: () => ({ mode, modal: !!modal, frame, aim, manualLift, editing, placing: !!placing, jump: !!jump }),
    changeCue(shot, lift = manualLift) {
      aim = shot
      manualLift = lift
      aimUI()
    },
    strike: drawn => strike(undefined, drawn),
    mayShoot, retryEnabled, adjust, action, finishEditing, finishPlacement, placeAt,
    aimUI, refresh, icons
  })
}

async function boot() {
  const canvas = el<HTMLCanvasElement>('table')
  const view = await openTable(canvas)
  director = new Director(view, foley, icons, now => input.advance(now))
  foley.setEnabled(prefs.audio)
  bind(canvas)
  home()
  const drill = practiceLink(location.hash)
  if (drill) start('free', { drill })
  else if (location.protocol !== 'file:') room.joinFromURL()
  el('loading').hidden = true
  canvas.addEventListener('webglcontextrestored', () => director.invalidate())
}

boot().catch(error => {
  console.error(error)
  el('loading').innerHTML = '<div>Table unavailable</div><button class="primary">Reload</button>'
  el('loading').querySelector('button')!.onclick = () => location.reload()
})
