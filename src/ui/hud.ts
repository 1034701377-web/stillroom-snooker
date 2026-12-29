import type { Frame, Inspection } from '../game/frame.ts'
import { COLOURS } from '../rules/index.ts'
import { button, escapeText, names, orb, responses } from './markup.ts'

export function failureReason(frame: Frame) {
  return frame.last?.reasons.join(' · ').replace('No contact', 'Missed ball on') ?? ''
}

export function labels(f: Frame, info: Inspection, moving: boolean) {
  const on = f.ballOn === COLOURS ? f.nominatedColour ?? info.inferredColour : Math.log2(f.ballOn)
  const nominee = f.freeBallNominee === null ? undefined : f.balls[f.freeBallNominee]
  const value = nominee ? nominee.n : on
  const target = value && names[value] ? names[value] : 'Colour'
  const ball = `<span aria-label="${target}" title="${target}">${orb(value ?? -1)}</span>`
  const flags = []
  if (!moving) {
    if (info.touching.length) {
      const colours = new Set(info.touching.map(i => f.balls[i].n))
      const red = colours.has(1)
      const bead = colours.size === 1 ? orb(f.balls[info.touching[0]].n) : ''
      flags.push(`<span>${bead}<b>Touching ball</b> ${red ? 'Red · Play away' :
        info.needsColour ? 'Colour · Nominate colour' : 'Colour · Play away'}</span>`)
    }
    if (f.freeBall && !f.freeBallDeclined) flags.push('<span><b>Free ball</b></span>')
  }
  return { ball, target, flags: flags.join('') }
}

export function decisionCard(frame: Frame, info: Inspection, appeal: boolean, concede: boolean, nominating: boolean) {
  if (frame.actions.length) {
    const outcome = frame.last!
    const prompt = frame.actions.includes('take') ? 'Re-spotted Black'
      : frame.actions.includes('award-free') ? 'Free ball review'
      : (outcome.miss ? 'Foul and a miss' : 'Foul') + ' · ' + Math.abs(outcome.score)
    const reason = frame.actions.includes('take') ? 'Choose who plays first.'
      : frame.actions.includes('award-free') ? 'Is the white snookered everywhere in the D?'
      : ''
    const choices = appeal ? button('appeal', 'Appeal', 'appeal') + button('accept', 'Continue')
      : frame.actions.map(key => button('respond-' + key, responses[key])).join('')
    const detail = reason ? `<p>${reason}</p>` : `<span class="cause">${escapeText(failureReason(frame))}</span>`
    return `<div class="cap ${outcome?.score < 0 ? 'foul' : ''}">${prompt}</div>${detail}<div class="acts">${choices}</div>`
  }
  if (nominating && (frame.freeBall || frame.ballOn === COLOURS)) {
    const free = frame.freeBall
    const choices = frame.balls.filter(b => b.active && b.n && (free ? !(frame.ballOn & (1 << b.n)) : b.n >= 2))
      .map(b => {
        const active = free ? frame.freeBallNominee === b.i : (frame.nominatedColour ?? info.inferredColour) === b.n
        return `<button data-do="nominate-${b.i}" aria-pressed="${active}" aria-label="Nominate ${names[b.n]}">${orb(b.n)}</button>`
      }).join('')
    const title = free ? 'Free ball' : frame.nominatedColour ? 'Nominated colour' : info.needsColour ? 'Nominate a colour' : 'Colour on'
    return `<div class="cap">${title}</div><div class="acts">${choices}${button('nominate-clear', free ? 'Decline' : 'Auto')}</div>`
  }
  if (info.canConcede && concede) return `<div class="cap required">Snookers required</div>
    <div class="acts">${button('stay', 'Continue')}${button('concede', 'Concede frame')}</div>`
  return ''
}
