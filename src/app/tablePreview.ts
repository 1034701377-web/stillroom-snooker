import type { Frame } from '../game/frame.ts'
import type { Point, Shot } from '../game/types.ts'
import type { AimPreview } from '../net/protocol.ts'
import { COLOURS, nominate, placeCue } from '../rules/index.ts'

/** An aim packet is a complete visual snapshot. Never send a Ball object,
 * an automatically inferred colour or the contents of a scorecard. */
export function tablePreview(frame: Frame, shot: Shot, visible: boolean, marker: Point | null): AimPreview {
  const preview: AimPreview = { ...shot, stance: marker ? 'placing' : visible ? 'cue' : 'table' }
  if (frame.inHand) {
    const { x, z } = marker ?? frame.balls[0]
    preview.cuePosition = { x, z }
    if (marker) preview.cueOrigin = { x: frame.balls[0].x, z: frame.balls[0].z }
  }
  if (frame.freeBall) {
    if (frame.freeBallNominee !== null || frame.freeBallDeclined) preview.nomination = frame.freeBallNominee
  } else if (frame.ballOn === COLOURS) {
    preview.nomination = frame.nominatedColour === null ? null :
      frame.balls.find(b => b.active && b.n === frame.nominatedColour)?.i
  }
  return preview
}

/** The marker only affects the overlay. A confirmed position and the
 * player's choice affect the spectator's copy, never the room revision. */
export function spectatorFrame(frame: Frame, preview: AimPreview | null): Frame {
  if (!preview) return frame
  const accepted = preview.stance === 'placing' ? preview.cueOrigin : preview.cuePosition
  const white = frame.balls[0]
  const placed = accepted && (accepted.x !== white.x || accepted.z !== white.z) ? placeCue(frame, accepted) : frame
  return preview.nomination === undefined ? placed : nominate(placed, preview.nomination)
}
