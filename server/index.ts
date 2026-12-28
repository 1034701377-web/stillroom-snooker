import { DurableObject } from 'cloudflare:workers'
import type { Frame, Seat } from '../src/game/frame.ts'
import { finishFrame, newMatch, validBestOf, type Match } from '../src/game/match.ts'
import { newFrame } from '../src/rules/index.ts'
import { AIM_INTERVAL_MS, MAX_MESSAGE, ROOM_ID, type Action, type Aim, type NextFrame, type Hello, type ServerMessage } from '../src/net/protocol.ts'
import { token, validAction, validAim, validFrame } from './validate.ts'

interface Env {
  ASSETS: Fetcher
  ROOMS: DurableObjectNamespace<SnookerRoom>
}

export default {
  fetch(request, env) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/rooms/')) return env.ASSETS.fetch(request)
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 })
    }
    if (request.headers.get('Origin') !== url.origin) return new Response(null, { status: 403 })
    // Credentials travel in the first WebSocket message, never in an HTTP URL or a header.
    const room = url.pathname.slice('/api/rooms/'.length)
    if (url.search || (room !== 'new' && !ROOM_ID.test(room))) return new Response(null, { status: 404 })
    let id: DurableObjectId
    try {
      id = room === 'new' ? env.ROOMS.newUniqueId() : env.ROOMS.idFromString(room)
    } catch {
      // IDs from another deployment do not belong to this namespace.
      return new Response(null, { status: 404 })
    }
    return env.ROOMS.get(id).fetch(request)
  }
} satisfies ExportedHandler<Env>

const TTL = 12 * 60 * 60 * 1000
interface Room {
  host: string
  invite: string | null
  guest: string | null
  frame: Frame
  match?: Match
  seq: number
  last?: { id: string; seat: Seat }
  expires: number
}
type Attachment = Seat | 'new' | 'resume' | 'replaced'

function send(ws: WebSocket | undefined, message: ServerMessage) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
}

export class SnookerRoom extends DurableObject<Env> {
  private lastAim = new WeakMap<WebSocket, number>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  fetch(request: Request): Response {
    if (this.ctx.getWebSockets().length >= 6) return new Response(null, { status: 429 })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment(new URL(request.url).pathname === '/api/rooms/new' ? 'new' : 'resume')
    return new Response(null, { status: 101, webSocket: client })
  }

  private socket(seat: number) {
    return this.ctx.getWebSockets().find(ws => ws.readyState === WebSocket.OPEN && ws.deserializeAttachment() === seat)
  }

  private sync(ws: WebSocket, room: Room, seat: Seat) {
    send(ws, {
      type: 'sync', seat, room: this.ctx.id.toString(), peer: !!this.socket(1 - seat), claimed: !!room.guest,
      seq: room.seq, frame: room.frame, match: room.match
    })
  }

  private attach(ws: WebSocket, room: Room, seat: Seat) {
    const old = this.socket(seat)
    if (old) {
      old.serializeAttachment('replaced')
      old.close(4002, 'Your seat is open in another tab.')
    }
    ws.serializeAttachment(seat)
    this.sync(ws, room, seat)
    send(this.socket(1 - seat), { type: 'peer', online: true })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const seat: Attachment = ws.deserializeAttachment()
    if (seat === 'replaced') return
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return ws.close(4000, 'Invalid message.')
    let msg: Hello | Action | NextFrame | Aim | { type: 'leave' }
    try {
      msg = JSON.parse(raw)
    } catch {
      return ws.close(4000, 'Invalid message.')
    }
    if (!msg || typeof msg !== 'object') return ws.close(4000, 'Invalid message.')

    // The synchronous KV API is backed by SQLite. No await splits a seat claim or turn commit.
    const { storage } = this.ctx
    const now = Date.now()
    const room = storage.kv.get<Room>('room')
    if (seat === 'new') {
      if (room || msg.type !== 'create' || !token(msg.key) || !token(msg.invite) || msg.key === msg.invite
        || !validFrame(msg.frame) || msg.frame.winner !== null || (msg.bestOf !== undefined && !validBestOf(msg.bestOf))) return ws.close(4000, 'Cannot open this table.')
      const created: Room = {
        match: newMatch({ bestOf: msg.bestOf ?? 1 }, msg.frame.player),
        host: msg.key, invite: msg.invite, guest: null, seq: 0, frame: msg.frame, expires: now + TTL
      }
      storage.kv.put('room', created)
      this.attach(ws, created, 0)
      await storage.setAlarm(created.expires)
      return
    }
    if (!room || room.expires <= now) return ws.close(4004, 'This table has expired.')
    // Pre-series rooms were single frames. Upgrade on the next commit.
    if (!room.match) {
      room.match = newMatch()
      if (room.frame.winner !== null) room.match = finishFrame(room.match, room.frame.winner, room.frame.stats)
    }
    if (seat === 'resume') {
      if (msg.type !== 'resume' || !token(msg.key)) return ws.close(4001, 'Invalid seat.')
      if (msg.key === room.host) return this.attach(ws, room, 0)
      if (msg.key === room.guest) return this.attach(ws, room, 1)
      if (!room.invite) return ws.close(4001, 'This invitation has already been used.')
      if (msg.invite !== room.invite || msg.key === room.invite) return ws.close(4001, 'Invalid invitation.')
      room.guest = msg.key
      room.invite = null
      room.expires = now + TTL
      storage.kv.put('room', room)
      return this.attach(ws, room, 1)
    }
    if (msg.type === 'leave') return this.end('Your opponent left the table.')
    if (msg.type === 'aim') {
      if (!room.guest || room.frame.winner !== null || room.frame.actions.length || room.frame.player !== seat ||
          msg.seq !== room.seq || !validAim(msg) || now - (this.lastAim.get(ws) ?? -Infinity) < AIM_INTERVAL_MS) return
      this.lastAim.set(ws, now)
      const { seq, direction: { x, z }, power, vertical, side, elevation } = msg
      return send(this.socket(1 - seat), { type: 'aim', seq, direction: { x, z }, power, vertical, side, elevation })
    }
    if (msg.type === 'next-frame') {
      // Either seat may continue. Only one competing request can consume this revision.
      if (!room.guest || room.frame.winner === null || room.match.winner !== null ||
          msg.seq !== room.seq || !token(msg.id)) return this.sync(ws, room, seat)
      const seq = room.seq++
      room.frame = newFrame(room.match.breaker)
      room.last = { id: msg.id, seat }
      room.expires = now + TTL
      storage.kv.put('room', room)
      const change = { type: 'next-frame', id: msg.id, seq, frame: room.frame, match: room.match } as const
      send(ws, change)
      send(this.socket(1 - seat), change)
      return
    }
    if (msg.type !== 'shot' && msg.type !== 'settle') return ws.close(4000, 'Invalid message.')
    if (room.last?.id === msg.id && room.last?.seat === seat && msg.seq === room.seq - 1) {
      return send(ws, { type: 'ack', id: msg.id, seq: room.seq })
    }
    if (!room.guest || room.frame.winner !== null || room.frame.player !== seat
      || room.seq !== msg.seq || !validAction(room.frame, msg)) return this.sync(ws, room, seat)

    room.seq++
    room.last = { id: msg.id, seat }
    room.frame = msg.type === 'shot' ? msg.result : msg.frame
    if (room.frame.winner !== null) room.match = finishFrame(room.match, room.frame.winner, room.frame.stats)
    room.expires = now + TTL
    storage.kv.put('room', room)
    send(ws, { type: 'ack', id: msg.id, seq: room.seq })
    send(this.socket(1 - seat), msg)
  }

  webSocketClose(ws: WebSocket) {
    const seat: Attachment = ws.deserializeAttachment()
    ws.close()
    if (typeof seat === 'number' && !this.socket(seat)) {
      send(this.socket(1 - seat), { type: 'peer', online: false })
    }
  }

  webSocketError(ws: WebSocket) {
    this.webSocketClose(ws)
  }

  async alarm() {
    const room = this.ctx.storage.kv.get<Room>('room')
    // Only reschedule when the original deadline arrives, not on every shot.
    if (room && room.expires > Date.now()) return this.ctx.storage.setAlarm(room.expires)
    await this.end('This table has expired.')
  }

  private async end(reason: string) {
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, reason)
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }
}
