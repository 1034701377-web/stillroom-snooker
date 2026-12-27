import type { Difficulty } from '../ai/types.ts'
import type { Frame, Seat, Statistics } from '../game/frame.ts'
import type { Match } from '../game/match.ts'
import type { Ball } from '../game/types.ts'

const paths: Record<string, string> = {
  controls: 'M3 5.5h18v13H3z M6 9h.1m2.8 0H9m2.9 0h.1m2.9 0h.1m2.9 0h.1 M6 12h.1m2.8 0H9m2.9 0h.1m2.9 0h.1m2.9 0h.1 M8.7 15H15',
  settings: 'M3 6h4m4 0h10 M3 12h10m4 0h4 M3 18h5m4 0h9 M7 6a2 2 0 1 1 4 0 2 2 0 1 1-4 0 M13 12a2 2 0 1 1 4 0 2 2 0 1 1-4 0 M8 18a2 2 0 1 1 4 0 2 2 0 1 1-4 0',
  audio: 'M3 9h4l5-4v14l-5-4H3z M15 8q4 4 0 8 M18 5q7 7 0 14',
  muted: 'M3 9h4l5-4v14l-5-4H3z M16 10l5 5 M21 10l-5 5',
  fullscreen: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  exit: 'M9 4v5H4 M20 9h-5V4 M15 20v-5h5 M4 15h5v5',
  menu: 'M3 6h18 M3 12h18 M3 18h18',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  back: 'M20 12H4m6-6-6 6 6 6',
  close: 'M5 5l14 14 M5 19 19 5',
  retry: 'M3 4v6h6 M3.5 10A9 9 0 1 1 5 17',
  edit: 'M4 16 16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z M14 6l4 4 M12 20h9',
  guide: 'M3 21l8-8 M12 4a5 5 0 1 0 8 6 5 5 0 1 0-8-6 M6 13l-1-1M9 10 8 9M12 7l-1-1',
  table: 'M3 8h18l1 9H2z M2 17v2h20v-2 M5 12h.1 M17 13h.1',
  top: 'M2 5h20v14H2z M7 5v14 M7 9a3 3 0 0 0 0 6 M16 12h.1',
  cue: 'M1.7 12Q12-2.5 22.3 12 12 26.5 1.7 12Z M8.5 12a3.5 3.5 0 1 1 7 0 3.5 3.5 0 1 1-7 0',
  skip: 'M4 5l10 7-10 7z M18 5v14',
  remove: 'M4 6h16 M7 6l1 14h8l1-14 M9 6V3h6v3 M11 10v6 M14 10v6',
  rack: 'M12 3 2 20h20z M12 10v.1 M9 15v.1 M15 15v.1',
  copy: 'M8 8h12v13H8z M16 5V3H4v14h1'
}

export const icon = (key: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`
export const button = (act: string, text: string, cls = '') => `<button data-do="${act}" class="${cls}">${text}</button>`
export const names = ['White', 'Red', 'Yellow', 'Green', 'Brown', 'Blue', 'Pink', 'Black']
export const levels: Record<Difficulty, string> = { easy: 'Easy', matched: 'Matched', challenge: 'Challenge' }
export const orb = (n: number) => `<i class="ball" data-n="${n}" aria-hidden="true"></i>`
export const responses = {
  'play-on': 'Play On', 'play-again': 'Play Again', 'replace': 'Replace', 'call-miss': 'Call Miss & Replace',
  'no-miss': 'No Miss', 'award-free': 'Free Ball', 'no-free': 'No Free Ball', 'take': 'Take the Shot', 'pass': 'Pass'
}
export type Mode = 'single' | 'duo' | 'practice' | 'free' | 'online'
export type Panel = 'main' | 'single' | 'duo' | 'practice' | 'invite'
export interface Preferences {
  audio: boolean
  guides: boolean
  record: boolean
  bestOf: number
  difficulty: Difficulty
}
const back = button('back', icon('back') + 'Back', 'back')
const divider = (text: string) => `<div class="menu-title">${text}</div>`

export function chooseFormat(bestOf: number) {
  const options = Array.from({ length: 18 }, (_, i) => {
    const n = i * 2 + 1
    return `<option value="${n}" ${n === bestOf ? 'selected' : ''}>${i ? 'Best of ' + n : 'Single frame'}</option>`
  })
  return `<label class="choice">Match<select id="format" aria-label="Match length">${options.join('')}</select></label>`
}

export function menu(panel: Panel, prefs: Preferences) {
  switch (panel) {
    case 'main':
      return button('single', 'Single Play') + button('duo', 'Duo Play') +
        button('practice', 'Practice') + button('private', 'Private Room')
    case 'duo':
      return divider('Two players · One device') + button('start-duo', 'Start Match', 'detail') + chooseFormat(prefs.bestOf) + back
    case 'single':
      return divider('Select opponent') +
        Object.entries(levels).map(([id, name]) => button('level-' + id, name, 'detail')).join('') + chooseFormat(prefs.bestOf) + back
    case 'practice':
      return divider('Practice') +
        button('start-practice', '<span>Standard Frame<small>Full rack · Match rules</small></span>', 'detail') +
        button('start-free', '<span>Free Table<small>Set up your own shots</small></span>', 'detail') + back
    case 'invite':
      return divider('Private room') + '<p id="room-info">Opening the table…</p>' +
        '<input id="invitation" aria-label="Invitation link" readonly hidden>' +
        button('copy', icon('copy') + 'Copy invite link', 'connect') + button('back', icon('back') + 'Cancel', 'back')
  }
}

export function sheet(title: string, content: string, kicker = '', closable = true) {
  return (closable ? `<button data-do="close" class="close icon" aria-label="Close">${icon('close')}</button>` : '') +
    (kicker ? `<div class="eyebrow">${kicker}</div>` : '') +
    `<h2 id="sheet-title">${title}</h2>${content}`
}

export function controls(threeD: boolean) {
  return sheet('Controls', `<dl>
    <dt>Aim</dt><dd>Tap the table, or drag to line up. Use A / D to turn, ← and → for fine adjustments.</dd>
    <dt>Strike</dt><dd>Slide the power bar, then press Strike or Space.${threeD ? ' Or pull the cue back and release.' : ''}</dd>
    <dt>Spin</dt><dd>Open the white ball. Move the tip up for follow, down for screw, or to either side.</dd>
    <dt>In hand</dt><dd>Drag the white inside the D, or press P and tap a spot.</dd>
    ${threeD ? '<dt>Camera</dt><dd>V cycles views. Right-drag or use two fingers to look around. Pinch or scroll to zoom.</dd>' : ''}
    ${threeD ? '<dt>Stance</dt><dd>W to aim, X to crouch, S to stand. T looks straight down.</dd>' : ''}
    <dt>Practice</dt><dd>R restores the last shot, including aim and spin.</dd>
    </dl>`)
}

export const toggle = (act: string, label: string, on: boolean) =>
  button(act, `${label}<span class="value">${on ? 'On' : 'Off'}</span>`)

export function settings(p: Preferences) {
  return sheet('Settings', `<section class="options">
    ${toggle('audio', 'Sound', p.audio)}
    ${toggle('guides', 'Aiming guide', p.guides)}
    ${toggle('record', 'Record shots', p.record)}
    </section><p>Single Play uses your shot statistics to adjust the opponent. They stay on this device.</p>`)
}

export function about() {
  return sheet('Stillroom', `<p>A private snooker table by <a href="https://github.com/1034701377-web" target="_blank" rel="noopener noreferrer">1034701377-web</a>.</p>
    <p>The referee, practice tools and opponent grew out of my work on the PCOL enhancement script. The room, equipment and simulation were built for Stillroom.</p>
    <p class="links"><a href="https://github.com/1034701377-web/stillroom-snooker" target="_blank" rel="noopener noreferrer">Source on GitHub</a>
      <a href="/licenses.txt" target="_blank" rel="noopener noreferrer">Credits</a></p>`, 'Snooker')
}

export function board(frame: Frame, match: Match, players: string[], mode: Mode) {
  if (mode === 'free') return '<span class="solo-title">Free Table</span>'
  const seat = (n: Seat) => `<div class="player ${frame.player === n ? 'active' : ''}"><span class="name">${players[n]}</span><span class="score">${frame.scores[n]}</span></div>`
  const { wins, format } = match
  const middle = format.bestOf > 1
    ? `<span class="middle">${wins[0]} <small>(${format.bestOf})</small> ${wins[1]}</span>`
    : '<span class="middle empty"></span>'
  return seat(0) + middle + seat(1)
}

export function editor(balls: Ball[], selected: number | null) {
  const row = names.map((label, n) => {
    const available = balls.filter(b => b.n === n && !b.active).length
    const chosen = selected !== null && balls[selected].n === n
    return `<button data-do="ball-${n}" aria-label="${label}" aria-pressed="${chosen}">${orb(n)}${n === 1 ? '<small>' + available + '</small>' : ''}</button>`
  }).join('')
  const enabled = selected !== null && selected > 0 && balls[selected].active
  return `<div class="balls">${row}</div>
    <button data-do="remove" title="Remove ball" aria-label="Remove ball" ${enabled ? '' : 'disabled'}>${icon('remove')}</button>
    <button data-do="layouts" aria-label="Layouts">${icon('rack')}Layouts</button>
    ${button('done', 'Done', 'primary')}`
}

function result(frame: Frame, match: Match, players: string[], mode: Mode, canRetry: boolean) {
  const won = frame.winner!
  const done = match.winner !== null
  const title = mode === 'practice' ? 'Frame complete' : players[won] + (players[won] === 'You' ? ' win' : ' wins')
  const rate = (pots: number, shots: number) => shots ? Math.round(100 * pots / shots) + '%' : '–'
  const row = (label: string, metric: (s: Statistics) => number | string) =>
    `<tr><td>${metric(frame.stats[0])}</td><th>${label}</th><td>${metric(frame.stats[1])}</td></tr>`
  const extra = match.format.bestOf === 1 ? '' : ` · ${match.wins[0]} – ${match.wins[1]}`
  return sheet(title, `<table>
    <tr class="points"><td>${frame.scores[0]}</td><th>${frame.endReason}</th><td>${frame.scores[1]}</td></tr>
    <tr><td>${players[0]}</td><th></th><td>${players[1]}</td></tr>
    ${row('Highest break', s => s.highBreak)}
    ${row('50s / 100s', s => s.fifties + ' / ' + s.centuries)}
    ${row('Pot success', s => rate(s.pots, s.attempts))}
    ${row('Long pots', s => rate(s.longPots, s.longAttempts))}
    ${row('Foul points given', s => s.foulPoints)}
    ${row('Avg. shot time', s => s.shots ? (s.seconds / s.shots).toFixed(1) + 's' : '–')}
    </table>
    <div class="split">${canRetry ? button('retry', 'Retry shot') : ''}${button('home', 'Home')}
    ${mode === 'online' ? '' : button('next', done ? 'Play again' : 'Next frame', 'primary')}</div>`,
    (done && match.format.bestOf > 1 ? 'Match' : 'Frame') + ' result' + extra, false)
}

export type Sheet = 'menu' | 'controls' | 'settings' | 'about' | 'layouts' | 'leave' | 'concede' |
  'result' | 'talk' | 'ai-error' | 'reviewing' | 'verdict' | 'restart'

interface SheetState {
  mode: Mode | null
  frame: Frame
  match: Match
  players: string[]
  prefs: Preferences
  threeD: boolean
  canReplay: boolean
  canRetry: boolean
  canConcede: boolean
  canTalk: boolean
  verdict?: string
}

export function dialog(page: Sheet, state: SheetState) {
  const { mode, frame, match, players, prefs, threeD, canReplay, canRetry, canConcede, canTalk, verdict } = state
  const title = mode === 'single' ? 'Single Play' : mode === 'duo' ? 'Duo Play' : mode === 'online' ? 'Private Room' : 'Practice'
  const close = button('close', 'Cancel')
  let html = ''
  switch (page) {
    case 'menu':
      html = sheet(title, `<section>
        ${button('close', 'Resume')}
        ${canReplay ? button('replay', 'Replay last shot') : ''}
        ${canRetry ? button('retry', 'Retry shot') : ''}
        ${canTalk ? button('talk', 'Talk to opponent') : ''}
        ${canConcede ? button('concede', 'Concede frame') : ''}
        ${button('controls', 'Controls')}
        ${button('settings', 'Settings')}
        ${document.fullscreenEnabled ? button('fullscreen', document.fullscreenElement ? 'Exit full screen' : 'Full screen') : ''}
        ${mode === 'online' ? '' : button('restart', 'Restart frame')}
        ${button('leave', mode === 'online' ? 'Leave room' : 'Return home')}
        </section>`, match.format.bestOf > 1 ? 'Best of ' + match.format.bestOf : '')
      break
    case 'controls': html = controls(threeD); break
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
    case 'result': html = result(frame, match, players, mode!, canRetry); break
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
  return html
}
