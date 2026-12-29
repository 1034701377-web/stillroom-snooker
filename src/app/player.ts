import type { TurnRequest, TurnDecision } from '../ai/types.ts'
import { loadProfile } from '../ai/profile.ts'
import { chatHistory, chooseWithAgent, clearChat, createOpenAICompatibleAgent, createScriptedAgent, getPlayer, onChatMessage,
  registerPlayer, sendPlayerMessage } from '../agent/index.ts'
import type { Frame } from '../game/frame.ts'
import { nominate, placeCue } from '../rules/index.ts'

let pending: AbortController | undefined

export const opponent = {
  registerPlayer, onChatMessage, sendPlayerMessage, chatHistory, createOpenAICompatibleAgent, createScriptedAgent,
  say(text: string) {
    if (getPlayer()) sendPlayerMessage(text)
  }
}

export function cancelTurn() {
  pending?.abort()
  pending = undefined
}

export function resetOpponent() {
  cancelTurn()
  clearChat()
}

export function prepare(frame: Frame, turn: TurnDecision) {
  let start = frame
  if (turn.placement) start = placeCue(start, turn.placement)
  if (start.freeBall) start = nominate(start, turn.freeBall ?? null)
  if (turn.nomination !== undefined) start = nominate(start, turn.nomination)
  return start
}

export function think(frame: Frame, difficulty: TurnRequest['difficulty'],
  perform: (turn: TurnDecision, speech?: string) => void, onError: () => void) {
  cancelTurn()
  const job = pending = new AbortController()
  const { signal } = job
  // Recording controls observations. A paused profile remains available for a matched game.
  const request: TurnRequest = { frame, difficulty, profile: loadProfile(),
    seed: crypto.getRandomValues(new Uint32Array(1))[0], budgetMs: 1000 }
  const worker = new Worker(new URL('../ai/worker.ts', import.meta.url), { type: 'module' })
  const timer = window.setTimeout(failed, 10000)
  function stop() {
    window.clearTimeout(timer)
    worker.terminate()
  }
  function failed() {
    stop()
    if (!signal.aborted) onError()
  }
  signal.addEventListener('abort', stop, { once: true })
  worker.onerror = failed
  worker.onmessage = async ({ data }: MessageEvent<TurnDecision>) => {
    stop()
    const driver = getPlayer()
    let selected = data, speech: string | undefined
    if (driver) {
      const result = await chooseWithAgent(frame, data, driver, signal, { request })
      if (!result) return
      selected = result.decision
      speech = result.speech
    }
    if (signal.aborted) return
    // Give the incoming player a moment to see who is at the table.
    const delay = window.setTimeout(() => {
      if (!signal.aborted) perform(selected, speech)
    }, selected.choice ? 680 : Math.max(180, 740 - data.elapsedMs))
    signal.addEventListener('abort', () => window.clearTimeout(delay), { once: true })
  }
  worker.postMessage(request)
}
