import { opponent } from './player.ts'
import { control, el, focusTable } from '../ui/dom.ts'
import type { Driver } from '../ui/markup.ts'

/** One bridge for the public player API and the opponent settings sheet.
 * The API key stays inside the active agent, never in preferences or a form cache. */
export function opponentPanel(onRegistered: () => void) {
  let driver: Driver = 'local'
  Object.assign(window, { Stillroom: Object.freeze({
    ...opponent,
    registerPlayer(agent: Parameters<typeof opponent.registerPlayer>[0]) {
      opponent.registerPlayer(agent)
      driver = agent ? 'endpoint' : 'local'
      clear()
      onRegistered()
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
  el('send').addEventListener('submit', e => {
    e.preventDefault()
    const field = el<HTMLInputElement>('words')
    if (opponent.sendPlayerMessage(field.value)) {
      field.value = ''
      focusTable()
    } else {
      field.setCustomValidity('Enter a plain text message without angle brackets.')
      field.reportValidity()
    }
  })
  el('words').addEventListener('input', () => el<HTMLInputElement>('words').setCustomValidity(''))
  document.addEventListener('change', event => {
    const item = event.target
    if (!(item instanceof HTMLSelectElement) || item.id !== 'driver') return
    el('endpoint').hidden = item.value !== 'endpoint'
    control('connect').textContent = item.value === 'local' ? 'Use local AI' : 'Connect'
  })

  function clear() {
    el('messages').replaceChildren()
    el('conversation').hidden = true
    const field = el<HTMLInputElement>('words')
    field.value = ''
    field.setCustomValidity('')
    control('chat').setAttribute('aria-expanded', 'false')
  }

  function connect(disconnect: boolean) {
    const next = disconnect ? 'local' : el<HTMLSelectElement>('driver').value as Driver
    if (next === 'endpoint') {
      const value = (key: string) => el<HTMLInputElement>(key).value.trim()
      try {
        opponent.registerPlayer(opponent.createOpenAICompatibleAgent({
          baseUrl: value('base'), apiKey: value('secret'), model: value('model'), systemPrompt: value('prompt')
        }))
      } catch {
        el('connection').textContent = 'Check the base URL and model.'
        return false
      }
    } else opponent.registerPlayer(next === 'demo' ? opponent.createScriptedAgent() : undefined)
    driver = next
    clear()
    return true
  }

  function toggle() {
    const panel = el('conversation')
    panel.hidden = !panel.hidden
    control('chat').setAttribute('aria-expanded', String(!panel.hidden))
    if (panel.hidden) focusTable()
    else el('words').focus({ preventScroll: true })
  }

  return { get driver() { return driver }, clear, connect, toggle }
}
