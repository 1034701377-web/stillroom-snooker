import type { Frame, Seat } from '../game/frame.ts'
import { finishFrame, newMatch, type Match } from '../game/match.ts'
import type { Shot } from '../game/types.ts'
import { AIM_INTERVAL_MS, type NextFrame, MAX_MESSAGE, ROOM_ID, TOKEN, type Action, type Change, type Hello, type ServerMessage } from './protocol.ts'

type Status = 'connecting' | 'waiting' | 'ready' | 'reconnecting' | 'closed'
export type RoomEvent = Change
  | { type: 'sync'; frame: Frame; match?: Match }
  | { type: 'status'; state: Status; reason?: string }

interface Session {
  room: string
  seat: Seat
  key: string
  invite?: string
  pending: Action[]
  next?: NextFrame
}
const STORAGE = 'stillroom.room.v1'
function nonce() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

function savedSession(): Session | null {
  try {
    const s: Session = JSON.parse(sessionStorage.getItem(STORAGE) || 'null')
    if (s && ROOM_ID.test(s.room) && TOKEN.test(s.key) && (s.seat === 0 || s.seat === 1)
      && (!s.invite || TOKEN.test(s.invite)) && Array.isArray(s.pending)) return s
  } catch { /* Storage may be unavailable in a private tab. */ }
  return null
}

function finalFrame(move: Change) {
  return move.type === 'shot' ? move.result : move.frame
}

export class RoomClient {
  private session: Session | null = null
  private initial?: Frame
  private series?: Match
  private lastAim = -Infinity
  /** Previews never advance the game, interrupt a replay or enter session storage. */
  onAim?: (aim: Shot | null) => void
  private ws?: WebSocket
  private status: Status = 'closed'
  private seq = 0
  private turn: Seat | null = null
  private attempt = 0
  private retry?: number
  private timeout?: number

  constructor(private readonly notify: (event: RoomEvent) => void) {}

  get match() { return this.series }
  get seat() { return this.session?.seat ?? null }
  get connected() { return this.status === 'ready' || this.status === 'waiting' }
  get peerOnline() { return this.status === 'ready' }
  get inviteURL(): string | null {
    const s = this.session
    if (s?.seat !== 0 || !s.room || !s.invite) return null
    return location.origin + location.pathname + '#join=' + s.room + '.' + s.invite
  }

  create(frame: Frame, bestOf = 1) {
    const series = newMatch({ bestOf }, frame.player)
    this.leave()
    this.series = series
    this.initial = frame
    this.open({ room: '', seat: 0, key: nonce(), invite: nonce(), pending: [] })
  }

  /** Call once at startup. An explicit invite takes precedence over a previous room. */
  joinFromURL(): boolean {
    if (this.session) return true
    let session = savedSession()
    if (location.hash.startsWith('#join=')) {
      const [room, invite, extra] = location.hash.slice(6).split('.')
      history.replaceState(history.state, '', location.pathname + location.search)
      if (!ROOM_ID.test(room) || !TOKEN.test(invite) || extra !== undefined) {
        this.report('closed', 'Invalid invitation.')
        return true
      }
      if (session?.room !== room || session.seat !== 1) {
        session = { room, seat: 1, key: nonce(), invite, pending: [] }
      }
    }
    if (!session) return false
    this.open(session)
    return true
  }

  sendAim(shot: Shot): boolean {
    const now = performance.now()
    if (!this.peerOnline || this.ws?.readyState !== WebSocket.OPEN || this.turn !== this.seat ||
        now - this.lastAim < AIM_INTERVAL_MS || this.ws.bufferedAmount > MAX_MESSAGE) return false
    this.lastAim = now
    this.ws.send(JSON.stringify({ ...shot, type: 'aim', seq: this.seq }))
    return true
  }

  nextFrame(): boolean {
    const s = this.session
    if (!s || s.next || this.turn !== null || this.series?.winner !== null ||
        !this.peerOnline || this.ws?.readyState !== WebSocket.OPEN) return false
    s.next = { type: 'next-frame', seq: this.seq, id: nonce() }
    this.save()
    this.ws.send(JSON.stringify(s.next))
    this.watch()
    return true
  }

  startShot(frame: Frame, shot: Shot, result: Frame): boolean {
    return this.submit({ type: 'shot', frame, shot, result })
  }

  settle(frame: Frame): boolean {
    return this.submit({ type: 'settle', frame })
  }

  leave() {
    if (!this.session) return
    // A finished match has no next turn. Let the peer finish watching the
    // final stroke and read the scorecard independently.
    if (this.series?.winner === null && this.connected && this.ws?.readyState === WebSocket.OPEN) this.ws.send('{"type":"leave"}')
    this.finish()
  }

  private save() {
    try {
      if (this.session?.room) sessionStorage.setItem(STORAGE, JSON.stringify(this.session))
      else sessionStorage.removeItem(STORAGE)
    } catch { /* The active tab can still play and reconnect in memory. */ }
  }

  private report(state: Status, reason?: string) {
    this.status = state
    this.notify({ type: 'status', state, reason })
  }

  private open(session: Session) {
    this.session = session
    this.attempt = 0
    this.save()
    window.addEventListener('online', this.wake)
    window.addEventListener('offline', this.reconnect)
    window.addEventListener('pageshow', this.wake)
    document.addEventListener('visibilitychange', this.wake)
    this.report('connecting')
    this.connect()
  }

  private connect() {
    const s = this.session
    if (!s || this.ws) return
    window.clearTimeout(this.retry)
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = this.ws = new WebSocket(scheme + '//' + location.host + '/api/rooms/' + (s.room || 'new'))
    this.watch()
    ws.onopen = () => {
      if (ws !== this.ws) return
      const hello: Hello = this.initial
        ? { type: 'create', frame: this.initial, bestOf: this.series?.format.bestOf, key: s.key, invite: s.invite! }
        : { type: 'resume', key: s.key, invite: s.seat === 1 ? s.invite : undefined }
      ws.send(JSON.stringify(hello))
    }
    ws.onmessage = ({ data }) => {
      if (ws !== this.ws) return
      if (data === 'pong') {
        if (this.connected && !s.pending.length && !s.next) window.clearTimeout(this.timeout)
        return
      }
      this.receive(JSON.parse(data))
    }
    ws.onclose = ({ code, reason }) => {
      if (ws !== this.ws) return
      if (code >= 4000 && code <= 4004) this.finish(reason || 'This table is closed.')
      else this.reconnect()
    }
  }

  private submit(change: Change): boolean {
    const s = this.session
    if (!s || !this.peerOnline || this.ws?.readyState !== WebSocket.OPEN
      || s.seat !== this.turn || s.pending.length >= 8) return false
    const packet = JSON.stringify({ ...change, seq: this.seq, id: nonce() })
    if (packet.length > MAX_MESSAGE) return false
    // Keep an immutable copy until the server confirms it. A reload may lose an acknowledgement.
    s.pending.push(JSON.parse(packet))
    this.save()
    this.advance(finalFrame(change))
    this.ws.send(packet)
    this.watch()
    return true
  }

  private advance(frame: Frame) {
    this.seq++
    this.lastAim = -Infinity
    this.onAim?.(null)
    if (frame.winner !== null && this.series) this.series = finishFrame(this.series, frame.winner, frame.stats)
    this.turn = frame.winner === null ? frame.player : null
  }

  private receive(message: ServerMessage) {
    const s = this.session!
    if (message.type === 'aim') {
      if (message.seq === this.seq && this.turn !== s.seat && this.turn !== null) {
        const { direction, side, vertical, power, elevation } = message
        this.onAim?.({ direction, side, vertical, power, elevation })
      }
      return
    }
    if (message.type === 'next-frame') {
      if (message.seq !== this.seq) return this.reconnect()
      delete s.next
      this.save()
      window.clearTimeout(this.timeout)
      this.series = message.match
      this.advance(message.frame)
      this.notify({ type: 'sync', frame: message.frame, match: this.series })
      return
    }
    if (message.type === 'sync') {
      this.onAim?.(null)
      this.series = message.match ?? newMatch()
      if (!message.match && message.frame.winner !== null)
        this.series = finishFrame(this.series, message.frame.winner, message.frame.stats)
      if (this.connected || (s.next && s.next.seq < message.seq)) delete s.next
      window.clearTimeout(this.timeout)
      this.attempt = 0
      this.initial = undefined
      s.room = message.room
      s.seat = message.seat
      if (message.claimed) delete s.invite
      // A sync while connected rejects a stale action. On reconnect, replay only uncommitted moves.
      s.pending = this.connected ? [] : s.pending.filter(a => a.seq >= message.seq)
      if (s.pending.length && s.pending[0].seq !== message.seq) s.pending = []
      this.save()
      this.seq = message.seq
      this.turn = message.frame.winner === null ? message.frame.player : null
      let frame = message.frame
      for (const move of s.pending) {
        this.ws!.send(JSON.stringify(move))
        frame = finalFrame(move)
        this.advance(frame)
        this.watch()
      }
      if (s.next && s.next.seq === this.seq) {
        this.ws!.send(JSON.stringify(s.next))
        this.watch()
      }
      this.status = message.peer ? 'ready' : 'waiting'
      this.notify({ type: 'sync', frame, match: this.series })
      this.report(this.status)
    } else if (message.type === 'peer') {
      if (!message.online) this.onAim?.(null)
      if (message.online && s.invite) {
        delete s.invite
        this.save()
      }
      this.report(message.online ? 'ready' : 'waiting')
    } else if (message.type === 'ack') {
      if (s.pending[0]?.id !== message.id) return
      s.pending.shift()
      this.save()
      if (!s.pending.length && !s.next) window.clearTimeout(this.timeout)
    } else {
      if (message.seq !== this.seq) return this.reconnect()
      this.advance(finalFrame(message))
      this.notify(message)
    }
  }

  /** No periodic polling. Check for a stale mobile socket on foreground and on submissions. */
  private wake = () => {
    if (document.hidden || !navigator.onLine) return
    if (!this.ws) this.connect()
    else if (this.connected && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send('ping')
      this.watch(4500)
    }
  }

  private watch(ms = 10000) {
    window.clearTimeout(this.timeout)
    this.timeout = window.setTimeout(this.reconnect, ms)
  }

  private disconnect() {
    window.clearTimeout(this.timeout)
    window.clearTimeout(this.retry)
    const ws = this.ws
    this.onAim?.(null)
    this.ws = undefined
    ws?.close()
  }

  private reconnect = () => {
    this.disconnect()
    if (!this.session) return
    if (this.status !== 'reconnecting') this.report('reconnecting')
    if (!navigator.onLine || document.hidden) return
    if (this.attempt >= (this.initial ? 2 : 8)) {
      return this.finish('Unable to reach the table. Check your connection and reload.', true)
    }
    const delay = Math.min(10000, 500 * 2 ** this.attempt++) + Math.random() * 250
    this.retry = window.setTimeout(() => this.connect(), delay)
  }

  private finish(reason?: string, keepSession = false) {
    this.disconnect()
    window.removeEventListener('online', this.wake)
    window.removeEventListener('offline', this.reconnect)
    window.removeEventListener('pageshow', this.wake)
    document.removeEventListener('visibilitychange', this.wake)
    this.session = null
    this.initial = undefined
    this.series = undefined
    this.turn = null
    if (!keepSession) this.save()
    this.report('closed', reason)
  }
}
