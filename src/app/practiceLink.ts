import { LayoutEditor, layouts, type PracticeSetup } from '../game/practice.ts'

/** An optional power is part of the starting position, never a preference.
 * A link only sets up a shot. The player still decides when to strike. */
export function practiceLink(hash: string): PracticeSetup | undefined {
  const match = /^#practice\/([a-z-]+)(?:\/(100|[1-9]?\d))?$/.exec(hash)
  if (!match) return
  const kind = layouts.find(layout => layout === match[1])
  if (!kind) return
  const setup = LayoutEditor.preset(kind)
  if (match[2] !== undefined) {
    if (!setup.opening) return
    setup.opening.power = Number(match[2]) / 100
  }
  return setup
}
