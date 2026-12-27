import type { Frame, Inspection } from '../game/frame.ts'
import { COLOURS } from '../rules/index.ts'
import { button, names, orb, responses } from './markup.ts'

const distinct = (values: number[]) => Array.from(new Set(values)).map(v => names[v]).join(', ')
export function labels(f: Frame, info: Inspection, moving: boolean) {
  const on = f.ballOn === COLOURS ? f.nominatedColour ?? info.inferredColour : Math.log2(f.ballOn)
  const nominee = f.freeBallNominee === null ? undefined : f.balls[f.freeBallNominee]
  const value = nominee ? nominee.n : on
  const target = value && names[value] ? orb(value) + names[value] : 'Colour'
  const run = f.breakPoints ? `<small>Break ${f.breakPoints}</small>` : ''
  const ball = `<span>${target}</span>${run}<span>${info.remaining} left</span>`
  const flags = []
  if (!moving) {
    if (f.respottedBlack) flags.push('Re-spotted Black')
    if (f.inHand) flags.push('White in hand')
    if (f.freeBall && !f.freeBallDeclined) flags.push('Free ball')
    if (info.touching.length) flags.push('Touching ball · ' + distinct(info.touching.map(i => f.balls[i].n)))
    if (f.misses >= 2) flags.push('Next miss loses frame')
  }
  return { ball, flags: flags.join('  ·  ') }
}

export function decisionCard(frame: Frame, info: Inspection, appeal: boolean, concede: boolean) {
  if (frame.actions.length) {
    const outcome = frame.last!
    const prompt = frame.actions.includes('take') ? 'Re-spotted Black'
      : frame.actions.includes('award-free') ? 'Free ball review'
      : (outcome.miss ? 'Foul and a miss' : 'Foul') + ' · ' + Math.abs(outcome.score)
    const reason = frame.actions.includes('take') ? 'Choose who plays first.'
      : frame.actions.includes('award-free') ? 'Is the white snookered everywhere in the D?'
      : outcome.reasons.join(' · ')
    const choices = appeal ? button('appeal', 'Appeal', 'appeal') + button('accept', 'Continue')
      : frame.actions.map(key => button('respond-' + key, responses[key])).join('')
    return `<div class="cap ${outcome.score < 0 ? 'foul' : ''}">${prompt}</div><p>${reason}</p><div class="acts">${choices}</div>`
  }
  if (frame.freeBall || frame.ballOn === COLOURS) {
    const free = frame.freeBall
    const choices = frame.balls.filter(b => b.active && b.n && (free ? !(frame.ballOn & (1 << b.n)) : b.n >= 2))
      .map(b => {
        const active = free ? frame.freeBallNominee === b.i : (frame.nominatedColour ?? info.inferredColour) === b.n
        return `<button data-do="nominate-${b.i}" aria-pressed="${active}" aria-label="Nominate ${names[b.n]}">${orb(b.n)}</button>`
      }).join('')
    const title = free ? 'Free ball' : frame.nominatedColour ? 'Nominated colour' : info.needsColour ? 'Nominate a colour' : 'Colour on'
    return `<div class="cap">${title}</div><div class="acts">${choices}${button('nominate-clear', free ? 'Decline' : 'Auto')}</div>`
  }
  if (info.canConcede && concede) return `<div class="cap">Snookers required</div>
    <div class="acts">${button('stay', 'Continue')}${button('concede', 'Concede frame')}</div>`
  return ''
}
