import type { Frame, Seat } from '../game/frame.ts'
import type { Match } from '../game/match.ts'
import type { Point, Shot } from '../game/types.ts'

export type Change =
  | { type: 'shot'; frame: Frame; shot: Shot; result: Frame }
  | { type: 'settle'; frame: Frame }

/** Each submission applies to exactly one revision, including across reconnects. */
export type Action = Change & { seq: number; id: string }
export type NextFrame = { type: 'next-frame'; seq: number; id: string }
export type AimPreview = Shot & {
  stance?: 'table' | 'cue' | 'placing'
  cuePosition?: Point
  /** The accepted white stays visible behind a remote placement ring. */
  cueOrigin?: Point
  /** Stable rack index. Null restores auto or declines a free ball. Omit to keep the current choice. */
  nomination?: number | null
}
export type Aim = AimPreview & { type: 'aim'; seq: number }
export const AIM_INTERVAL_MS = 67

/** Keep only wire fields, even when a point is taken directly from a ball. */
export function aimPreview(aim: AimPreview): AimPreview {
  const { direction, power, side, vertical, elevation, stance, cuePosition, cueOrigin, nomination } = aim
  const preview: AimPreview = { direction: { x: direction.x, z: direction.z }, power, side, vertical, elevation }
  if (stance !== undefined) preview.stance = stance
  if (cuePosition !== undefined) preview.cuePosition = { x: cuePosition.x, z: cuePosition.z }
  if (cueOrigin !== undefined) preview.cueOrigin = { x: cueOrigin.x, z: cueOrigin.z }
  if (nomination !== undefined) preview.nomination = nomination
  return preview
}

export type Hello =
  | { type: 'create'; key: string; invite: string; frame: Frame; bestOf?: number }
  | { type: 'resume'; key: string; invite?: string }

export type ServerMessage =
  | { type: 'sync'; room: string; seat: Seat; peer: boolean; claimed: boolean; seq: number; frame: Frame; match?: Match }
  | (NextFrame & { frame: Frame; match: Match })
  | Aim
  | { type: 'peer'; online: boolean }
  | { type: 'ack'; id: string; seq: number }
  | Action

export const ROOM_ID = /^[a-f0-9]{64}$/
export const TOKEN = /^[a-f0-9]{32}$/
export const MAX_MESSAGE = 32 * 1024
