import type { Difficulty } from '../ai/types.ts'
import type { Preferences } from './preferences.ts'
import type { Frame, Seat, Statistics } from '../game/frame.ts'
import type { Match } from '../game/match.ts'
import { layouts, type Layout } from '../game/practice.ts'
import type { Mode } from '../game/session.ts'
import type { Ball } from '../game/types.ts'

const paths: Record<string, string> = {
  next: 'M9 5l7 7-7 7',
  layout: 'M2 5h20v14H2z M7 5v14 M7 9a3 3 0 1 0 0 6 M13 12h.1 M18 9h.1 M17 15h.1',
  retry: 'M8 4 3 9l5 5 M3 9h12a5.5 5.5 0 1 1 0 11h-4',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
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
  rack: 'M11 3.9a1.15 1.15 0 0 1 2 0l8.6 14.8a1.2 1.2 0 0 1-1 1.8H3.4a1.2 1.2 0 0 1-1-1.8z M12 10v.1 M9 15v.1 M15 15v.1',
}

export const icon = (key: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}" ${key === 'pause' || key === 'replay' ? 'fill="currentColor" fill-rule="evenodd" stroke="none"' : ''}/></svg>`
function mouse(kind: 'spin' | 'wheel' | 'drag' | 'click') {
  const spin = kind === 'spin', wheel = kind === 'wheel'
  return `<svg class="mouse" role="img" aria-label="${spin ? 'Drag for spin' : wheel ? 'Mouse wheel' : kind === 'drag' ? 'Left drag' : 'Left click'}"
      viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.8">
    <rect x="9" y="6" width="14" height="20" rx="7"/>
    ${wheel ? '<rect x="14.5" y="9" width="3" height="7" rx="1.5" fill="currentColor" stroke="none"/><path d="M27 9v13m-3-10 3-3 3 3m-6 7 3 3 3-3"/>'
      : '<path d="M9 15h14M16 6v9"/>'}
    ${spin || kind === 'drag' ? '<path d="M6 13l-3 3 3 3m20-6 3 3-3 3"/>' : ''}
    ${spin ? '<path d="M13 4l3-3 3 3m-6 24 3 3 3-3"/>' : ''}
    ${!wheel ? '<path d="M10 14v-1a6 6 0 0 1 5-6v7z" stroke="none" fill="currentColor"/>' : ''}
  </svg>`
}

export function shortcuts(stance: string, placing: boolean) {
  const key = (text: string) => `<kbd>${text}</kbd>`
  const hints = stance === 'cue'
    ? [[key('A') + key('D'), 'Aim'], [key('S'), 'Stand'], [key('Space'), 'Strike'], [mouse('wheel'), 'Power'],
      [key('Alt') + mouse('spin'), 'Spin'], [key('C'), 'Centre'], [key('Alt') + mouse('wheel'), 'Lift']]
    : placing ? [[key('W'), 'Aim'], [key('Esc'), 'Cancel']]
    : stance === 'top' ? [[key('W'), 'Aim'], [key('S'), 'Stand'], [key('T'), 'Return'], [mouse('click'), 'Target']]
    : [[key('A') + key('D'), 'Move'], [key('W'), 'Aim'], [key('X'), 'Hold low'],
      [mouse('drag'), 'Look'], [key('R'), 'Reset'], [key('T'), 'Top']]
  const keys = hints.map(([input, label]) => `<span>${input} ${label}</span>`)
  if (stance === 'cue') return `<div>${keys.slice(0, 3).join('')}</div><div>${keys.slice(3).join('')}</div>`
  return keys.join('')
}

export const button = (act: string, text: string, cls = '') => `<button data-do="${act}" class="${cls}">${text}</button>`
export const names = ['White', 'Red', 'Yellow', 'Green', 'Brown', 'Blue', 'Pink', 'Black']
export const levels: Record<Difficulty, string> = { easy: 'Easy', matched: 'Matched', challenge: 'Challenge' }
export const orb = (n: number) => `<i class="ball" data-n="${n}" aria-hidden="true"></i>`
export const responses = {
  'play-on': 'Play On', 'play-again': 'Play Again', 'replace': 'Replace', 'call-miss': 'Call Miss & Replace',
  'no-miss': 'No Miss', 'award-free': 'Free Ball', 'no-free': 'No Free Ball', 'take': 'Take the Shot', 'pass': 'Pass'
}
export type Panel = 'single' | 'duo' | 'practice' | 'private'
export type Driver = 'local' | 'demo' | 'endpoint'
const cancel = button('close', 'Cancel', 'key')
export const escapeText = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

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
      const subtitles = ['Forgiving opponent', 'Adapts to your shots', 'Long pots and tight safety']
      const rows = Object.entries(levels).map(([id, name], i) => {
        const rating = [0, 1, 2].map(j => `<i${j <= i ? ' class="lit"' : ''}></i>`).join('')
        return button('level-' + id, `<span>${name}<small>${subtitles[i]}</small></span>
          <span class="rating" aria-hidden="true">${rating}</span>${icon('next')}`, 'level')
      })
      const opponent = driver === 'local' ? 'Choose an opponent' : driver === 'demo' ? 'Demo opponent' : 'LLM opponent'
      return sheet('Single Player', `<section class="setup">${format}${clock}
        <h3>${opponent}</h3>${rows.join('')}</section>`)
    }
    case 'practice':
      return sheet('Practice', `<section class="setup">
        ${button('start-practice', icon('rack') + '<span>Standard Frame<small>Play a full rack with scoring</small></span>' + icon('next'), 'level')}
        ${button('start-free', icon('layout') + '<span>Free Table<small>Set up a shot or choose a drill</small></span>' + icon('next'), 'level')}
        </section>`)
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

export function basicControls() {
  return `<div class="basic">
    <div class="cap">Your first shot</div>
    <div class="hint"><kbd>W</kbd><span>Aim</span></div>
    <div class="hint"><kbd>A</kbd><kbd>D</kbd><span>Turn left or right</span></div>
    <div class="hint">${mouse('wheel')}<span>Scroll for power</span></div>
    <div class="hint"><kbd>Space</kbd><span>Strike</span></div>
    <button data-do="dismiss-help" class="icon" aria-label="Dismiss tips">${icon('close')}</button>
  </div>`
}

export function controls(threeD: boolean) {
  const row = (label: string, action: string) => `<div><dt>${label}</dt><dd>${action}</dd></div>`
  const desk = `<section><h3>At the table</h3><dl>
    ${threeD ? row('<kbd>W</kbd> / <kbd>S</kbd>', 'Aim along your chosen line or stand. ↑ and ↓ work too.') +
      row(mouse('drag'), 'Look around without turning the cue.') +
      row('Balls in motion', 'A / D to walk, drag to look, right-drag to move. Scroll to zoom.') +
      row('<kbd>X</kbd> / <kbd>R</kbd>', 'Hold X to crouch. R resets your view.') +
      row('<kbd>T</kbd> / <kbd>V</kbd>', 'Overhead or cycle views') +
      row(mouse('click'), 'Click a target in overhead view to line up.') :
      row(mouse('click'), 'Click or drag on the cloth to line up.')}
    ${row('<kbd>P</kbd>', 'Move the ring inside the D. Click to place the white, Esc to cancel.')}
    ${row('<kbd>G</kbd> / <kbd>M</kbd>', 'Guide / sound')}
    ${row('Edit', 'Arrow keys move the selected ball 1 mm. Hold Shift for 0.25 mm.')}
    ${row('<kbd>Backspace</kbd>', 'Retry a shot where allowed. Shift + R also works.')}
  </dl></section>
  <section><h3>While aiming</h3><dl>
    ${row('<kbd>A</kbd> / <kbd>D</kbd>', 'Move left or right around the white. Tap for a nudge, hold to turn.')}
    ${row(mouse('wheel'), 'Scroll up for less power, down for more.')}
    ${row('Nominate', 'After a red, aim at a colour or name one without moving the cue. Auto follows your aim.')}
    ${row('Arrow keys', threeD ? '← and → work like A and D.' : '← and → aim. ↑ and ↓ adjust power.')}
    ${row('<kbd>Shift</kbd>', threeD ? 'Fine aim with A / D or the arrow keys' : 'Fine aim or power with the arrow keys')}
    ${row('<kbd>Alt</kbd> + ' + mouse('spin'), 'Drag to move the tip for spin.')}
    ${row('<kbd>C</kbd>', 'Centre the tip')}
    ${row('<kbd>Alt</kbd> + ' + mouse('wheel'), 'Raise or lower the cue')}
    ${row('<kbd>Space</kbd>', threeD ? 'Strike from the aiming stance. Press again to skip play.' : 'Strike or skip play')}
  </dl></section>`
  const touch = `<section><h3>Touch controls</h3><dl>
    ${row('Target', 'Tap a ball to line up. Tap inside the D to place the white.')}
    ${threeD ? row('View', 'Drag to look around. Use two fingers to orbit or pinch to zoom.') : ''}
    ${row('Aim', threeD ? 'Tap Aim, then drag sideways. Move slowly for fine control.' : 'Drag on the cloth to turn.')}
    ${row('Spin', 'Tap the white ball by the power bar. Drag the dot and set elevation.')}
    ${row('Strike', 'Adjust the power slider, then tap Strike.')}
  </dl></section>`
  const coarse = matchMedia('(pointer: coarse)').matches
  return sheet('Basic Controls', `<div class="manual">${coarse ? touch : desk}</div>`)
}

export const toggle = (act: string, label: string, on: boolean) =>
  `<button data-do="${act}" aria-pressed="${on}">${label}<span class="value">${on ? 'On' : 'Off'}</span></button>`

export function settings(p: Preferences, threeD: boolean) {
  return sheet('Settings', `<section class="options">
    ${toggle('audio', 'Sound', p.audio)}
    ${toggle('guides', 'Aiming guide', p.guides)}
    ${toggle('record', 'Record shots', p.record)}
    ${toggle('dots', 'Cue ball dots', p.dots)}
    ${threeD && matchMedia('(pointer: fine)').matches ? toggle('hints', 'Keyboard hints', p.hints) : ''}
    ${threeD ? toggle('adaptive', 'Adaptive resolution', p.adaptive) : ''}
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
  if (mode === 'free') return '<span class="solo-title">Free Table<span class="drill-meter">Power <b id="drill-power"></b></span></span>'
  const seat = (n: Seat) => `<div class="player ${n ? 'right' : 'left'} ${frame.player === n ? 'active' : ''}">
    <span class="name">${escapeText(players[n])}</span>${frame.player === n ? '<span id="ball-on"></span>' : ''}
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

const layoutNames: Record<Layout, string> = {
  'line-up': 'Line-up', straight: 'Straight red', 'half-ball': 'Half-ball cut',
  weight: 'Pocket weight', double: 'Double to middle', pace: 'Pace control',
  rack: 'Full rack', empty: 'Clear table'
}

export function breakAward(points: number) {
  if (points === 155) return '155 Ultimate break'
  if (points === 147) return '147 Maximum break'
  return points >= 100 ? '100 Century break' : ''
}

function result(frame: Frame, match: Match, players: string[], mode: Mode, canRetry: boolean) {
  players = players.map(escapeText)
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
        ${button('close', 'Resume', 'primary')}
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
    case 'settings': html = settings(prefs, threeD); break
    case 'about': html = about(); break
    case 'layouts':
      html = sheet('Set the table', `<section>
        ${layouts.map(kind => button('layout-' + kind, layoutNames[kind])).join('')}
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
