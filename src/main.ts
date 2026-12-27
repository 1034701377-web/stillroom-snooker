import { getPlayer } from './agent/index.ts'
import { recordShot } from './ai/profile.ts'
import type { Difficulty, TurnDecision } from './ai/types.ts'
import { Foley } from './audio/foley.ts'
import { clamp, cueLift, firstAim, heading, towards } from './game/aim.ts'
import type { Frame, Response } from './game/frame.ts'
import { finishFrame, newMatch } from './game/match.ts'
import { cancelTurn, opponent, prepare, resetOpponent, think } from './game/player.ts'
import { arrange, freeResult, layout, type Layout } from './game/practice.ts'
import type { Stroke } from './game/replay.ts'
import type { Point, Shot } from './game/types.ts'
import { RoomClient, type RoomEvent } from './net/room.ts'
import { initialDirection, simulate } from './physics/index.ts'
import { Director, openTable } from './render/director.ts'
import { pick, type CameraMode } from './render/view.ts'
import { concede, inspect, newFrame, nominate, placeCue, respond, settle, targets, validateShot } from './rules/index.ts'
import { gestures, spinPad } from './ui/gestures.ts'
import { decisionCard, labels } from './ui/hud.ts'
import { about, board, button, controls, editor, icon, levels, menu, result, settings, sheet,
  type Mode, type Panel, type Preferences } from './ui/markup.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const control = (key: string) => document.querySelector<HTMLButtonElement>(`button[data-do="${key}"]`)!
const sheetEl = el<HTMLDialogElement>('sheet')
const power = el<HTMLInputElement>('power'), lift = el<HTMLInputElement>('lift')
const foley = new Foley()
const room = new RoomClient(online)
const prefKey = 'stillroom.options.v1'
const prefs: Preferences = { audio: true, guides: true, record: true, bestOf: 1, difficulty: 'matched' }
try {
  const saved = JSON.parse(localStorage.getItem(prefKey) || '{}')
  for (const key of ['audio', 'guides', 'record'] as const) {
    if (typeof saved[key] === 'boolean') prefs[key] = saved[key]
  }
  if (Number.isInteger(saved.bestOf) && saved.bestOf % 2 === 1 && saved.bestOf <= 35) prefs.bestOf = saved.bestOf
  if (typeof saved.difficulty === 'string' && Object.prototype.hasOwnProperty.call(levels, saved.difficulty)) prefs.difficulty = saved.difficulty
} catch { /* Play with defaults when browser storage is disabled. */ }
function savePreferences() {
  try { localStorage.setItem(prefKey, JSON.stringify(prefs)) } catch { /* This tab retains the choices. */ }
}

type Sheet = 'menu' | 'controls' | 'settings' | 'about' | 'layouts' | 'leave' | 'concede' |
  'result' | 'talk' | 'ai-error' | 'reviewing' | 'verdict' | 'restart'
let modal: Sheet | null = null
let panel: Panel = 'main'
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
let selection: number | null = null
let appeal = false
let offerConcede = true
let noticeTimer = 0
let celebrationTimer = 0
let roomState = ''
let review: Worker | null = null
let holding = 0
let activeGesture: number | null = null

Object.assign(window, { Stillroom: Object.freeze(opponent) })

function practice() { return mode === 'free' || mode === 'practice' }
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
  if (mode === 'single') return ['You', getPlayer() ? 'Guest' : levels[prefs.difficulty]]
  if (mode === 'online') return room.seat === 0 ? ['You', 'Guest'] : ['Host', 'You']
  return ['Player 1', 'Player 2']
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

function announce(text: string) {
  const banner = el('announcement')
  clearTimeout(celebrationTimer)
  banner.textContent = text
  banner.hidden = false
  celebrationTimer = window.setTimeout(() => { banner.hidden = true }, 2500)
}
function clearDesk() {
  notify('')
  el('announcement').hidden = true
  el('spin-panel').hidden = true
  selection = null
  activeGesture = null
  appeal = editing = false
  jump = last = null
  holding = 0
  review?.terminate()
  review = null
  resetOpponent()
  director.stop()
  dismiss()
}

function lobby(next: Panel = 'main') {
  panel = next
  el('stage').dataset.page = 'home'
  el('home').hidden = false
  el('game').hidden = true
  el('menu').dataset.panel = panel
  el('menu').innerHTML = menu(panel, prefs)
  if (next === 'invite') control('copy').hidden = true
}
function home() {
  mode = null
  clearDesk()
  room.leave()
  frame = newFrame()
  director.camera('home', true)
  director.show(frame.balls, initialAim(), 0, false, false)
  lobby()
  icons()
}

function start(kind: Mode, nextFrame = false, received?: Frame) {
  clearDesk()
  mode = kind
  if (!nextFrame) match = newMatch({ bestOf: kind === 'single' || kind === 'duo' ? prefs.bestOf : 1 })
  frame = received ?? newFrame(match.breaker)
  if (kind === 'free') {
    frame = { ...frame, balls: layout('line-up'), inHand: false }
    editing = true
  }
  el('stage').dataset.page = 'game'
  el('home').hidden = true
  el('game').hidden = false
  director.camera(kind === 'free' ? 'top' : 'table', true)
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
  const view = control('view')
  view.hidden = !director.view.threeD
  view.title = director.cueView ? 'Overhead view (V)' : director.mode === 'top' ? 'Table view (V)' : 'Cue view (V)'
  view.innerHTML = icon(director.cueView ? 'top' : director.mode === 'top' ? 'table' : 'cue')
  const guides = control('guides')
  guides.setAttribute('aria-pressed', String(prefs.guides))
  guides.title = 'Aiming guide (G)'
}

function updatePosition() {
  if (director.moving || !mode) return
  aim.elevation = Math.max(manualLift, cueLift(frame.balls, aim))
  const ready = mine() && frame.winner === null && !jump && !editing &&
    (!frame.actions.length || frame.actions.includes('play-on'))
  director.show(frame.balls, aim, .016 + .018 * aim.power, ready, prefs.guides,
    ready && frame.inHand, editing ? selection : frame.freeBallNominee)
}

function liveLabels() {
  if (mode === 'free' || frame.winner !== null) {
    el('ball-on').innerHTML = ''
    el('rule-banner').hidden = true
    return
  }
  const info = inspect(frame, initialDirection(aim))
  const { ball, flags } = labels(frame, info, director.moving)
  replaceHtml(el('ball-on'), ball)
  const banner = el('rule-banner')
  if (banner.textContent !== flags) banner.textContent = flags
  banner.hidden = !flags
}

function replaceHtml(node: HTMLElement, html: string) {
  if (node.innerHTML !== html) node.innerHTML = html
}
function updateDesk() {
  let text = ''
  if (!director.moving && frame.winner === null && mode !== 'free') {
    if (jump) {
      text = `<div class="cap">Jump ball review</div><p>Did the white pass over the object ball illegally?</p>
        <div class="acts">${button('jump-clean', 'Legal')}${button('jump-foul', 'Foul')}${button('jump-replay', 'Replay')}</div>`
    } else if (mine() || appeal || (manualReview() && mode === 'single')) {
      text = decisionCard(frame, inspect(frame, initialDirection(aim)), appeal && !manualReview(), offerConcede)
    }
  }
  const desk = el('desk')
  replaceHtml(desk, text)
  desk.hidden = !text
}

function aimUI() {
  updatePosition()
  power.value = String(Math.round(aim.power * 100))
  power.style.setProperty('--value', power.value + '%')
  el('strength').textContent = power.value + '%'
  lift.value = String(Math.round(manualLift * 180 / Math.PI))
  lift.style.setProperty('--value', (Number(lift.value) / 45) * 100 + '%')
  el('lift-value').textContent = Math.round(aim.elevation * 180 / Math.PI) + '°'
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
  el('score-panel').classList.toggle('free', mode === 'free')
  el('scores').innerHTML = board(frame, match, players(), mode)
  el('dock').hidden = !can
  if (!can) el('spin-panel').hidden = true
  el('practice-tools').hidden = !practice() || editing || moving
  control('retry').disabled = !last
  control('edit').hidden = mode !== 'free'
  el('skip').hidden = !moving
  el('editor').hidden = !editing
  if (editing) el('editor').innerHTML = editor(frame.balls, selection)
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
}

function enterTurn(resetAim = true) {
  cancelTurn()
  if (resetAim) {
    aim = initialAim()
    manualLift = 0
  }
  startTime = performance.now()
  offerConcede = true
  el('spin-panel').hidden = true
  if (frame.winner !== null) {
    match = finishFrame(match, frame.winner)
    refresh()
    return show('result')
  }
  refresh()
  runOpponent()
}

function runOpponent() {
  if (!aiSeat() || director.moving || modal || frame.winner !== null || jump || appeal || manualReview()) return
  think(frame, prefs.difficulty, prefs.record, perform, () => show('ai-error'))
}

function perform(decision: TurnDecision, speech?: string) {
  if (!aiSeat() || frame.winner !== null || modal) return
  if (speech) notify(speech, 3800)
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

function play(stroke: Stroke, finish: () => void) {
  el('spin-panel').hidden = true
  director.start(stroke, finish)
  refresh()
}

function strike(selected?: Shot) {
  if (!selected && !mayShoot()) return
  if (!selected && frame.actions.includes('play-on')) {
    if (!commit(respond(frame, 'play-on'))) return
    if (frame.winner !== null) return enterTurn()
  }
  const shot: Shot = { ...(selected || aim) }
  const before = frame
  const issue = mode === 'free' ? null : validateShot(before, shot)
  if (issue) return notify(issue)
  const elapsed = Math.max(0, performance.now() - startTime) / 1000
  const sim = simulate(before.balls, shot)
  const after = mode === 'free' ? { ...before, balls: freeResult(sim) } : settle(before, shot, sim, elapsed)
  const stroke = { before, shot, sim, after, elapsed }
  if (mode === 'online' && !room.startShot(before, shot, after)) return notify('Waiting for the other player')
  lastLift = manualLift
  last = stroke
  play(stroke, () => {
    if (sim.jumpReview && mode !== 'free' && mode !== 'online') {
      frame = { ...before, balls: sim.balls }
      jump = stroke
      refresh()
    } else complete(stroke)
  })
}

function complete(stroke: Stroke) {
  const { before, after, shot, sim } = stroke
  frame = after
  if (mode === 'single' && before.player === 0 && prefs.record) recordShot(before, shot, sim, after)
  const points = frame.breakPoints
  if (points === 155 || points === 147 || (points >= 100 && before.breakPoints < 100)) {
    announce(points >= 147 ? 'Maximum · ' + points : 'Century break')
  }
  if (frame.last && mode !== 'free') {
    const player = players()[frame.player]
    if (frame.last.score < 0) {
      appeal = mode === 'single' && before.player === 0 && !!frame.actions.length
      if (!frame.actions.length) notify('Foul · ' + -frame.last.score)
    } else if (before.player !== frame.player && !frame.actions.length && frame.winner === null) {
      notify(player === 'You' ? 'Your turn' : player + ' at the table', 1550)
    }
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
  const start = performance.now()
  play(stroke, () => {
    startTime += performance.now() - start
    frame = prior
    refresh()
    runOpponent()
  })
}
function retry() {
  if (!practice() || !last || editing || director.moving) return
  if (modal) {
    if (modal === 'result') match = newMatch()
    dismiss()
  }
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
  const { before, shot, elapsed, after } = last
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
  worker.postMessage({ before, shot, elapsed })
}

function show(page: Sheet, verdict?: string) {
  if (!modal) {
    suspendedAt = performance.now()
    if (mode !== 'online') director.pause(true)
    cancelTurn()
  }
  modal = page
  const title = mode === 'single' ? 'Single Play' : mode === 'duo' ? 'Duo Play' : mode === 'online' ? 'Private Room' : 'Practice'
  const close = button('close', 'Cancel')
  let html = ''
  switch (page) {
    case 'menu':
      html = sheet(title, `<section>
        ${button('close', 'Resume')}
        ${last && !director.moving && mode !== 'online' ? button('replay', 'Replay last shot') : ''}
        ${practice() && last && !editing && !director.moving ? button('retry', 'Retry shot') : ''}
        ${mode === 'single' && getPlayer() ? button('talk', 'Talk to opponent') : ''}
        ${!director.moving && mine() && inspect(frame).canConcede ? button('concede', 'Concede frame') : ''}
        ${button('controls', 'Controls')}
        ${button('settings', 'Settings')}
        ${document.fullscreenEnabled ? button('fullscreen', document.fullscreenElement ? 'Exit full screen' : 'Full screen') : ''}
        ${mode === 'online' ? '' : button('restart', 'Restart frame')}
        ${button('leave', mode === 'online' ? 'Leave room' : 'Return home')}
        </section>`, match.format.bestOf > 1 ? 'Best of ' + match.format.bestOf : '')
      break
    case 'controls': html = controls(director.view.threeD); break
    case 'settings': html = settings(prefs); break
    case 'about': html = about(); break
    case 'layouts':
      html = sheet('Set the table', `<section>
        ${button('layout-line-up', 'Line-up')}
        ${button('layout-straight', 'Straight red')}
        ${button('layout-rack', 'Full rack')}
        ${button('layout-empty', 'Clear table')}
      </section>`)
      break
    case 'result': html = result(frame, match, players(), mode!); break
    case 'leave':
      html = sheet(mode === 'online' ? 'Leave room?' : 'Return home?',
        `<p>${mode === 'online' ? 'The table will close for both players.' : 'The current match will end.'}</p>
          <div class="split">${close}${button('home', 'Leave', 'primary')}</div>`)
      break
    case 'restart':
      html = sheet('Restart frame?', `<p>The current frame will be reset.</p>
        <div class="split">${close}${button('restart-now', 'Restart', 'primary')}</div>`)
      break
    case 'concede':
      html = sheet('Concede frame?', `<div class="split">${close}${button('concede-now', 'Concede', 'primary')}</div>`)
      break
    case 'talk':
      html = sheet('Your message', `<input id="words" type="text" maxlength="280" aria-label="Your message" autocomplete="off">
        <div class="split">${close}${button('say', 'Send', 'primary')}</div>`)
      break
    case 'ai-error':
      html = sheet('Opponent paused', `<p>The opponent could not finish this turn.</p>
        <div class="split">${button('home', 'Home')}${button('close', 'Retry', 'primary')}</div>`)
      break
    case 'reviewing': html = sheet('Reviewing…', '', 'Appeal', false); break
    case 'verdict':
      html = sheet(verdict!, `<p>${frame.last?.reasons.join(' · ') || 'No foul'}</p>
        <div class="split">${button('replay', 'Replay')}${button('accept', 'Continue', 'primary')}</div>`, 'Appeal', false)
      break
  }
  sheetEl.innerHTML = html
  if (page === 'result' && practice() && last) sheetEl.querySelector('.split')?.insertAdjacentHTML('afterbegin', button('retry', 'Retry shot'))
  if (!sheetEl.open) sheetEl.showModal()
  if (page === 'talk') el('words').focus()
}
function dismiss() {
  if (!modal) return
  modal = null
  sheetEl.close()
  if (mode !== 'online') director.pause(false)
  startTime += performance.now() - suspendedAt
}
function closeModal() {
  if (modal === 'result' || modal === 'reviewing') return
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
    if (panel !== 'invite') lobby('invite')
    const invite = room.inviteURL
    el('room-info').textContent = event.state === 'reconnecting' ? 'Reconnecting…'
      : invite ? 'Send this link to one friend. Your match will start when they join.' : 'Opening the table…'
    const box = el<HTMLInputElement>('invitation')
    box.value = invite ?? ''
    box.hidden = control('copy').hidden = !invite
    return
  }
  if (mode === 'online' && modal && (event.type === 'sync' || modal === 'concede')) dismiss()
  director.stop()
  if (event.type === 'sync') {
    last = null
    frame = event.frame
    if (mode === 'online') {
      match = newMatch()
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
    control('copy').textContent = 'Link copied'
  }
  function manual() {
    if (document.execCommand('copy')) copied()
    else notify('Select and copy the invitation link')
  }
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(() => {
    if (panel === 'invite' && room.inviteURL === link) copied()
  }, manual)
  else manual()
}

function camera(next?: CameraMode) {
  if (!mode || !director.view.threeD) return
  director.camera(next ?? (director.mode === 'table' ? 'cue' : director.mode === 'cue' ? 'top' : 'table'), true)
  icons()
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
  const d = aim.direction
  adjust(heading(Math.atan2(d.z, d.x) + delta))
}
function updatePower(percent: number) {
  aim = { ...aim, power: clamp(Math.round(percent), 1, 100) / 100 }
  aimUI()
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
    case 'single': case 'duo': case 'practice': return lobby(id)
    case 'back':
      if (panel === 'invite') room.leave()
      return lobby()
    case 'private':
      lobby('invite')
      return room.create(newFrame())
    case 'copy': return copyInvite()
    case 'start-duo': return start('duo')
    case 'start-practice': return start('practice')
    case 'start-free': return start('free')
    case 'settings': case 'controls': case 'about': case 'menu': case 'layouts':
    case 'talk': case 'leave': case 'restart': case 'concede': return show(id)
    case 'home': return home()
    case 'close': return closeModal()
    case 'say':
      opponent.say(el<HTMLInputElement>('words').value)
      return closeModal()
    case 'next': return start(mode!, match.winner === null)
    case 'restart-now': return start(mode!, true)
    case 'concede-now':
      dismiss()
      if (commit(concede(frame))) enterTurn()
      return
    case 'audio': case 'guides': case 'record':
      prefs[id] = !prefs[id]
      savePreferences()
      foley.setEnabled(prefs.audio)
      if (id === 'audio' && prefs.audio) foley.unlock()
      if (modal === 'settings') show('settings')
      icons()
      if (mode) updatePosition()
      return
    case 'fullscreen':
      if (document.fullscreenElement) void document.exitFullscreen()
      else if (document.fullscreenEnabled) void document.documentElement.requestFullscreen().catch(() => notify('Full screen unavailable'))
      return
    case 'left': case 'right': return turn(id === 'left' ? -.00042 : .00042)
    case 'view': return camera()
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
      if (director.cueView) camera('top')
      refresh()
      return
    case 'remove':
      if (selection !== null && selection > 0) positionBall(selection, null, false)
      refresh()
      return
    case 'done':
      editing = false
      selection = null
      enterTurn()
      return
  }
}

function keyboard(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (modal) {
    if (modal === 'talk' && e.key === 'Enter') action('say')
    return
  }
  if (e.target instanceof HTMLSelectElement || (e.target instanceof HTMLInputElement && e.target.type !== 'range')) return
  const key = e.key.toLowerCase()
  if (!mode) {
    if (key === 'escape' && panel !== 'main') action('back')
    return
  }
  if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return
  if (e.target instanceof HTMLInputElement && key.startsWith('arrow')) return
  if (e.repeat && !key.startsWith('arrow')) return
  switch (key) {
    case 'escape':
      if (!el('spin-panel').hidden) action('spin')
      else if (editing) action('done')
      else show('menu')
      break
    case 'v': camera(); break
    case 't': camera('top'); break
    case 'c': camera('cue'); break
    case 'g': action('guides'); break
    case 'm': action('audio'); break
    case 'r': retry(); break
    case 'delete': case 'backspace':
      if (editing) action('remove')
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
      } else if (horizontal) turn(sign * (e.shiftKey ? .0001 : .00055))
      else updatePower(aim.power * 100 + sign * (e.shiftKey ? 1 : 3))
      break
    }
    default: return
  }
  e.preventDefault()
}

function bind(canvas: HTMLCanvasElement) {
  const view = director.view
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-icon]')) b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon!))
  const unlock = () => { if (mode || panel === 'invite') foley.unlock() }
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
    if (item instanceof HTMLSelectElement && item.id === 'format') {
      prefs.bestOf = Number(item.value)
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
  for (const key of ['left', 'right']) {
    const arrow = control(key)
    arrow.addEventListener('pointerdown', e => {
      arrow.setPointerCapture(e.pointerId)
      holding = e.pointerId
      const id = holding
      const repeat = () => {
        if (holding !== id || !mayShoot() || !arrow.hasPointerCapture(id)) return
        turn(key === 'left' ? -.00085 : .00085)
        window.setTimeout(repeat, 38)
      }
      window.setTimeout(repeat, 290)
    })
    arrow.addEventListener('lostpointercapture', () => { holding = 0 })
  }
  gestures(canvas, {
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
      if (frame.inHand && b?.i === 0) return 'place'
      return director.cueView ? 'fine' : 'aim'
    },
    point(kind, x, y, tap, coarse) {
      const p = view.point(x, y)
      if (director.moving || modal || !p) return
      if (kind === 'edit' && editing) {
        if (activeGesture === null) {
          if (tap) notify('Pick a ball below, then tap the cloth')
          return
        }
        const hit = pick(view, frame.balls, x, y, coarse ? 11 : 4)
        if (!tap || hit?.i !== activeGesture) positionBall(activeGesture, p, tap)
        if (tap || !hit) refresh()
      } else if (kind === 'place' && mayShoot()) {
        const next = placeCue(frame, p)
        if (next === frame && tap) notify('Drag the white inside the D')
        frame = next
        aimUI()
      } else if ((kind === 'aim' || kind === 'fine') && mayShoot()) {
        const white = frame.balls[0]
        const b = tap ? pick(view, frame.balls, x, y, coarse ? 7 : .6) : null
        if (Math.hypot(p.x - white.x, p.z - white.z) > .018) adjust(towards(white, b && b.i ? b : p))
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
  if (room.joinFromURL() && room.seat !== null && panel !== 'invite') lobby('invite')
  el('loading').hidden = true
  canvas.addEventListener('webglcontextrestored', () => director.invalidate())
}

boot().catch(error => {
  console.error(error)
  el('loading').innerHTML = '<div>Table unavailable</div><button class="primary">Reload</button>'
  el('loading').querySelector('button')!.onclick = () => location.reload()
})
