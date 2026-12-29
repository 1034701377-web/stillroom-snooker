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
  pause: 'M6 4h4v16H6z M14 4h4v16h-4z',
  replay: 'M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M7 8v8l6-4z M18 9l5-3v12l-5-3z',
  close: 'M5 5l14 14 M5 19 19 5',
  edit: 'M4 16 16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z M14 6l4 4 M12 20h9',
  skip: 'M4 5l10 7-10 7z M18 5v14',
  rack: 'M12 3 2 20h20z M12 10v.1 M9 15v.1 M15 15v.1',
}

export const icon = (key: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}" ${key === 'pause' || key === 'replay' ? 'fill="currentColor" fill-rule="evenodd" stroke="none"' : ''}/></svg>`
function mouse(kind: 'spin' | 'wheel' | 'drag' | 'click') {
  const spin = kind === 'spin', wheel = kind === 'wheel'
  return `<svg class="mouse" role="img" aria-label="${spin ? 'Move mouse' : wheel ? 'Mouse wheel' : kind === 'drag' ? 'Left drag' : 'Left click'}"
      viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.8">
    <rect x="9" y="6" width="14" height="20" rx="7"/>
    ${wheel ? '<rect x="14.5" y="9" width="3" height="7" rx="1.5" fill="currentColor" stroke="none"/><path d="M27 9v13m-3-10 3-3 3 3m-6 7 3 3 3-3"/>'
      : '<path d="M9 15h14M16 6v9"/>'}
    ${spin || kind === 'drag' ? '<path d="M6 13l-3 3 3 3m20-6 3 3-3 3"/>' : ''}
    ${spin ? '<path d="M13 4l3-3 3 3m-6 24 3 3 3-3"/>' : ''}
    ${!spin && !wheel ? '<path d="M10 14v-1a6 6 0 0 1 5-6v7z" stroke="none" fill="currentColor"/>' : ''}
  </svg>`
}

export function shortcuts(stance: string, placing: boolean) {
  const key = (text: string) => `<kbd>${text}</kbd>`
  const hints = stance === 'cue'
    ? [[key('S'), 'Stand'], [key('Space'), 'Shot'], [key('Alt') + ' + ' + mouse('spin'), 'Add spin'],
      [key('C'), 'Clear spin'], [mouse('wheel'), 'Set power'], [key('Alt') + ' + ' + mouse('wheel'), 'Elevation']]
    : placing ? [[key('W'), 'Aim'], [key('Esc'), 'Cancel']]
    : stance === 'top' ? [[key('W'), 'Aim'], [key('S'), 'Stand'], [key('T'), 'Return'], [mouse('click'), 'Target']]
    : [[key('W'), 'Aim'], [key('X'), 'Crouch'], [key('T'), 'Top'], [mouse('drag'), 'Look'], [key('R'), 'Reset']]
  return hints.map(([input, label]) => `<span>${input} ${label}</span>`).join('')
}

export const button = (act: string, text: string, cls = '') => `<button data-do="${act}" class="${cls}">${text}</button>`
export const names = ['White', 'Red', 'Yellow', 'Green', 'Brown', 'Blue', 'Pink', 'Black']
export const levels: Record<Difficulty, string> = { easy: 'Easy', matched: 'Matched', challenge: 'Challenge' }
export const orb = (n: number) => `<i class="ball" data-n="${n}" aria-hidden="true"></i>`
export const responses = {
  'play-on': 'Play On', 'play-again': 'Play Again', 'replace': 'Replace', 'call-miss': 'Call Miss & Replace',
  'no-miss': 'No Miss', 'award-free': 'Free Ball', 'no-free': 'No Free Ball', 'take': 'Take the Shot', 'pass': 'Pass'
}
export type Mode = 'single' | 'duo' | 'practice' | 'free' | 'online'
export type Panel = 'single' | 'duo' | 'practice' | 'private'
export type Driver = 'local' | 'demo' | 'endpoint'
export interface Preferences {
  audio: boolean
  guides: boolean
  dots: boolean
  clock: number
  record: boolean
  bestOf: number
  difficulty: Difficulty
}
const cancel = button('close', 'Cancel', 'key')
const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export function chooseFormat(bestOf: number) {
  const options = Array.from({ length: 18 }, (_, i) => {
    const n = i * 2 + 1
    return `<option value="${n}" ${n === bestOf ? 'selected' : ''}>${i ? 'Best of ' + n : 'Single frame'}</option>`
  })
  return `<label class="choice">Match length<select id="format" aria-label="Match length">${options.join('')}</select></label>`
}

function setup(panel: Panel, prefs: Preferences, driver: Driver) {
  const format = chooseFormat(prefs.bestOf)
  const clock = `<label class="choice">Clock<select id="clock">
    ${[0, 15, 30, 60, 600].map(n => `<option value="${n}" ${n === prefs.clock ? 'selected' : ''}>${n === 600 ? '10m Shoot-Out' : n ? n + 's Shot' : 'Off'}</option>`).join('')}
    </select></label>`
  switch (panel) {
    case 'duo':
      return sheet('Two Players', `<section>
        <label class="choice">Seat 1<input id="first" value="Player 1" maxlength="18"></label>
        <label class="choice">Seat 2<input id="second" value="Player 2" maxlength="18"></label>
        <label class="choice">Allow retry<input type="checkbox" id="allow-retry"></label>
        ${format}${clock}</section><div class="split">${cancel}${button('start-duo', 'Start match', 'primary')}</div>`, 'One device', false)
    case 'single': {
      const subtitles = ['Room for error', 'Adapts to your game', 'Tight safety and long pots']
      const rows = Object.entries(levels).map(([id, name], i) => {
        const dots = Array.from({length: 10}, (_, j) =>
          `<i style="--fill:${Math.min(1, Math.max(0, [3.5, 6.5, 9][i] - j)) * 100}%"></i>`).join('')
        return button('level-' + id, `<span>${name}<small>${subtitles[i]}</small></span><span class="rating" aria-hidden="true">${dots}</span>`, 'level ' + id)
      })
      return sheet('Select level', `<section>${rows.join('')}${format}${clock}</section>${cancel}`,
        driver === 'local' ? 'Single Player' : driver === 'demo' ? 'Simulated LLM' : 'LLM opponent', false)
    }
    case 'practice':
      return sheet('Practice', `<section>
        ${button('start-practice', '<span>Standard Frame<small>Solo · Full rack with scoring</small></span>', 'level')}
        ${button('start-free', '<span>Free Table<small>Set up your own shots</small></span>', 'level')}
        </section>${cancel}`, '', false)
    case 'private':
      return sheet('Private Room', `<section>${format}
        ${button('create', 'Create & copy invite link', 'primary')}
        <div id="room-info" role="status">Invite one friend to play.</div>
        <input id="invitation" aria-label="Invitation link" readonly hidden>
        <button data-do="copy" hidden>Copy invite link</button></section>${cancel}`, '', false)
  }
}

export function sheet(title: string, content: string, kicker = '', closable = true) {
  return (closable ? `<button data-do="close" class="close icon" aria-label="Close">${icon('close')}</button>` : '') +
    (kicker ? `<div class="eyebrow">${kicker}</div>` : '') +
    `<h2 id="sheet-title">${title}</h2>${content}`
}

export function basicControls(first = false) {
  return `<div class="basic">
    <h2 ${first ? '' : 'id="sheet-title"'}>Basic Controls</h2>
    <div class="guide-keys">
      <span><kbd>W</kbd>Aiming mode</span>
      <span><kbd>A</kbd>Left</span><span><kbd>S</kbd>Stand</span><span><kbd>D</kbd>Right</span>
    </div>
    <div class="guide-look">${mouse('drag')} Mouse drag to look around</div>
    <div class="guide-look"><kbd>R</kbd> Reset view</div>
    <p>More controls appear at bottom right as you aim.</p>
    ${button(first ? 'dismiss-help' : 'close', 'Close', 'key')}
  </div>`
}

export function controls(threeD: boolean) {
  if (threeD && matchMedia('(pointer: fine) and (min-width: 651px)').matches) return basicControls()
  return sheet('Controls', `<dl>
    ${threeD ? '<dt>Stand</dt><dd>S to stand. Drag to look around, click a target, scroll to zoom. X to crouch. R resets the camera.</dd><dt>Aim</dt><dd>W to aim. Drag to aim, right-drag to lean. T toggles overhead. V cycles views.</dd>' : '<dt>Aim</dt><dd>Click or drag on the cloth to aim.</dd>'}
    <dt>Turn</dt><dd>A / D or ← / →. Hold Shift for precision.</dd>
    <dt>Shot</dt><dd>Scroll while aiming or use ↑ / ↓ for power. Space to strike${threeD ? ', or pull and release the shaft' : ''}.</dd>
    <dt>Spin</dt><dd>Alt + move for side, top or screw. C to centre. Alt + scroll for elevation.</dd>
    <dt>In hand</dt><dd>Click inside the D to place. P to reposition, Esc to cancel.</dd>
    <dt>Retry</dt><dd>Backspace or Shift + R when enabled.</dd>
    <dt>Touch</dt><dd>Tap a target or drag in Aim. Use two fingers to orbit or pinch. Tap the white button for spin.</dd>
    </dl>${button('close', 'Back', 'key')}`)
}

export const toggle = (act: string, label: string, on: boolean) =>
  button(act, `${label}<span class="value">${on ? 'On' : 'Off'}</span>`)

export function settings(p: Preferences) {
  return sheet('Settings', `<section class="options">
    ${toggle('audio', 'Sound', p.audio)}
    ${toggle('guides', 'Aiming guide', p.guides)}
    ${toggle('record', 'Record shots', p.record)}
    ${toggle('dots', 'Cue ball dots', p.dots)}
    ${button('opponent', 'AI Opponent / LLM')}
    </section><p>With recording on, the AI learns from your shots in Single Player. Your statistics stay on this device.</p>`)
}

export function about() {
  return sheet('Stillroom', `<p>A private snooker table by <a href="https://github.com/1034701377-web" target="_blank" rel="noopener noreferrer">1034701377-web</a>.</p>
    <p>The referee, practice tools and opponent grew out of my work on the PCOL enhancement script. The room, equipment and simulation were built for Stillroom.</p>
    <p class="links"><a href="https://github.com/1034701377-web/stillroom-snooker" target="_blank" rel="noopener noreferrer">Source on GitHub</a>
      <a href="/licenses.txt" target="_blank" rel="noopener noreferrer">Credits</a></p><div class="split">${button('controls', 'Controls')}${button('settings','Settings')}</div>`, 'Snooker')
}

export function board(frame: Frame, match: Match, players: string[], mode: Mode) {
  if (mode === 'free') return '<span class="solo-title">Free Table</span>'
  const seat = (n: Seat) => `<div class="player ${n ? 'right' : 'left'} ${frame.player === n ? 'active' : ''}">
    <span class="name">${escape(players[n])}</span>${frame.player === n ? '<span id="ball-on"></span>' : ''}
    <span class="break">${n ? '' : 'Brk '}${frame.player === n ? frame.breakPoints : 0}${n ? ' Brk' : ''}</span>
    <span class="score">${frame.scores[n]}</span></div>`
  if (mode === 'practice') return seat(0)
  const { wins, format } = match
  const series = format.bestOf > 1 ? `${wins[0]} <small>(${format.bestOf})</small> ${wins[1]}` : ''
  const clock = format.shotClockSeconds || (format.frameClockSeconds && !frame.respottedBlack) ? '<time id="timer"></time>' : ''
  return seat(0) + (series || clock ? `<span class="middle">${series}${clock}</span>` : '') + seat(1)
}

export function editor(balls: Ball[], selected: number | null) {
  const row = names.map((label, n) => {
    const available = balls.filter(b => b.n === n && !b.active).length
    const chosen = selected !== null && balls[selected].n === n
    return `<button data-do="ball-${n}" aria-label="${label}" aria-pressed="${chosen}" ${n === 1 && !available ? 'disabled' : ''}>${orb(n)}${n === 1 ? '<small>' + available + '</small>' : ''}</button>`
  }).join('')
  const enabled = selected !== null && selected > 0 && balls[selected].active
  return `<button data-do="rack" aria-label="Toggle rack" aria-expanded="true">Rack ${icon('rack')}</button>
    <div id="rack"><div class="balls">${row}</div>
    <button data-do="remove" title="Remove ball" aria-label="Remove ball" ${enabled ? '' : 'disabled'}>Remove</button>
    <button data-do="layouts" aria-label="Layouts">${icon('rack')}Layouts</button>
    ${button('cancel-edit', 'Cancel')}${button('done', 'Done', 'primary')}</div>`
}

export function breakAward(points: number) {
  if (points === 155) return '155 Ultimate break'
  if (points === 147) return '147 Maximum break'
  return points >= 100 ? '100 Century break' : ''
}

function result(frame: Frame, match: Match, players: string[], mode: Mode, canRetry: boolean) {
  players = players.map(escape)
  const won = frame.winner!
  const done = match.winner !== null
  const solo = mode === 'practice'
  const title = solo ? 'Practice complete' : players[won] + (players[won] === 'You' ? ' win' : ' wins')
  const rate = (pots: number, shots: number) => shots ? Math.round(100 * pots / shots) + '%' : '–'
  const row = (label: string, metric: (s: Statistics) => number | string) =>
    `<tr><td>${metric(frame.stats[0])}</td><th>${label}</th>${solo ? '' : '<td>' + metric(frame.stats[1]) + '</td>'}</tr>`
  const extra = match.format.bestOf === 1 ? '' : ` · ${match.wins[0]} – ${match.wins[1]}`
  const award = breakAward(frame.breakPoints)
  return sheet(title, `${award ? '<div class="award">' + award + '</div>' : ''}<table class="winner-${won}">
    <tr class="points"><td>${frame.scores[0]}</td><th>${solo ? 'Score' : frame.endReason}</th>${solo ? '' : '<td>' + frame.scores[1] + '</td>'}</tr>
    ${solo ? row('Shots', s => s.shots) : `<tr><td>${players[0]}</td><th></th><td>${players[1]}</td></tr>`}
    ${row('Highest break', s => s.highBreak)}
    ${row('50s / 100s', s => s.fifties + ' / ' + s.centuries)}
    ${row('Pot success', s => rate(s.pots, s.attempts))}
    ${row('Long pots', s => rate(s.longPots, s.longAttempts))}
    ${row(solo ? 'Foul points' : 'Foul points given', s => s.foulPoints)}
    ${row('Avg. shot time', s => s.shots ? (s.seconds / s.shots).toFixed(1) + 's' : '–')}
    </table>
    <div class="split">${canRetry ? button('retry', 'Retry shot', 'key') : ''}${button('home', 'Home', 'key')}
    ${mode === 'online' && done ? '' : button('next', solo ? 'New rack' : done ? (canRetry ? 'New match' : 'Retry') : 'Next frame', done ? 'key' : 'primary')}</div>`,
    (done && match.format.bestOf > 1 ? 'Match' : 'Frame') + ' result' + extra, false)
}

export type Sheet = Panel | 'opponent' | 'menu' | 'controls' | 'settings' | 'about' | 'layouts' | 'leave' | 'concede' |
  'result' | 'ai-error' | 'reviewing' | 'verdict' | 'restart'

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
  driver: Driver
  verdict?: string
}

export function dialog(page: Sheet, state: SheetState) {
  const { mode, frame, match, players, prefs, threeD, canReplay, canRetry, canConcede, driver, verdict } = state
  const title = mode === 'single' ? 'Single Player' : mode === 'duo' ? 'Two Players' : mode === 'online' ? 'Private Room' : 'Practice'
  const close = cancel
  let html = ''
  switch (page) {
    case 'menu':
      html = sheet(title, `<section>
        ${button('close', 'Resume')}
        ${canReplay ? button('replay', 'Replay last shot') : ''}
        ${canRetry ? button('retry', 'Retry shot') : ''}
        ${mode === 'single' ? button('opponent', 'AI Opponent / LLM') : ''}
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
    case 'single': case 'duo': case 'practice': case 'private': return setup(page, prefs, driver)
    case 'opponent':
      return sheet('AI Opponent / LLM', `<section>
        <select id="driver" aria-label="Opponent">
          <option value="local">Local Adaptive AI</option>
          <option value="demo" ${driver === 'demo' ? 'selected' : ''}>Simulated LLM (Offline Demo)</option>
          <option value="endpoint" ${driver === 'endpoint' ? 'selected' : ''}>OpenAI-Compatible Endpoint</option>
        </select>
        <div id="endpoint" ${driver === 'endpoint' ? '' : 'hidden'}>
          <label>Base URL<input type="url" id="base" placeholder="http://localhost:1234/v1"></label>
          <label>Model<input id="model" autocomplete="off"></label>
          <label>API key<input id="secret" type="password" autocomplete="off"></label>
          <label>System prompt<textarea id="prompt" rows="2"></textarea></label>
          <small>Single Player sends the table and chat to this endpoint on the opponent’s turn. The key stays in this tab.</small>
        </div>
        <div id="connection" role="status">${driver === 'local' ? 'Local play' : driver === 'demo' ? 'Demo active' : 'Endpoint configured'}</div>
        </section><div class="split">${button('close', 'Back', 'key')}
        ${driver !== 'local' ? button('disconnect', 'Disconnect') : ''}${button('connect', 'Connect', 'primary')}</div>`)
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
