import type { Difficulty } from '../ai/types.ts'
import { validBestOf } from '../game/match.ts'

export interface Preferences {
  audio: boolean
  guides: boolean
  dots: boolean
  hints: boolean
  adaptive: boolean
  clock: number
  record: boolean
  bestOf: number
  difficulty: Difficulty
}

const prefKey = 'stillroom.options.v1'
const helpKey = 'stillroom.controls.v1'

export function readPreferences(raw: string | null): Preferences {
  const prefs: Preferences = {
    audio: true, guides: true, record: true, dots: false, hints: true, adaptive: true,
    clock: 0, bestOf: 1, difficulty: 'matched'
  }
  if (!raw) return prefs
  try {
    const saved = JSON.parse(raw)
    if (saved && typeof saved === 'object') {
      for (const key of ['audio', 'guides', 'record', 'dots', 'hints', 'adaptive'] as const) {
        if (typeof saved[key] === 'boolean') prefs[key] = saved[key]
      }
      if ([0, 15, 30, 60, 600].includes(saved.clock)) prefs.clock = saved.clock
      if (validBestOf(saved.bestOf)) prefs.bestOf = saved.bestOf
      if (['easy', 'matched', 'challenge'].includes(saved.difficulty)) prefs.difficulty = saved.difficulty
    }
  } catch { /* Discard only unreadable settings. */ }
  return prefs
}

export function preferences() {
  let raw: string | null = null, showHelp = true
  try {
    showHelp = !localStorage.getItem(helpKey)
    raw = localStorage.getItem(prefKey)
  } catch { /* Storage can be unavailable, especially in an offline tab. */ }
  const prefs = readPreferences(raw)
  return {
    prefs,
    get showHelp() { return showHelp },
    save() {
      try { localStorage.setItem(prefKey, JSON.stringify(prefs)) } catch { /* Session only. */ }
    },
    rememberHelp() {
      showHelp = false
      try { localStorage.setItem(helpKey, 'seen') } catch { /* Once per tab. */ }
    }
  }
}
