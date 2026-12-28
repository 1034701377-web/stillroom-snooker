import type { Frame, Seat } from '../game/frame.ts'
import type { Match } from '../game/match.ts'
import type { Shot } from '../game/types.ts'

export type Change =
  | { type: 'shot'; frame: Frame; shot: Shot; result: Frame }
  | { type: 'settle'; frame: Frame }

/** Each submission applies to exactly one revision, including across reconnects. */
export type Action = Change & { seq: number; id: string }
export type NextFrame = { type: 'next-frame'; seq: number; id: string }
export type Aim = Shot & { type: 'aim'; seq: number }
export const AIM_INTERVAL_MS = 67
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
