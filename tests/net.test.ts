import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { simulate } from '../src/physics/index.ts'
import { COLOURS, newFrame, respond, settle } from '../src/rules/index.ts'
import { BAULK } from '../src/game/table.ts'
import type { Shot } from '../src/game/types.ts'
import { RoomClient, type RoomEvent } from '../src/net/room.ts'
import { newMatch, finishFrame } from '../src/game/match.ts'
import { AIM_INTERVAL_MS, MAX_MESSAGE, ROOM_ID, type Aim, type AimPreview, type ServerMessage } from '../src/net/protocol.ts'
import { validAction, validAim, validFrame } from '../server/validate.ts'

const hostKey = 'a'.repeat(32), guestKey = 'b'.repeat(32), invite = 'c'.repeat(32)
const frame = newFrame(0, 17)
const shot: Shot = { direction: { x: 1, z: 0 }, power: .15, side: 0, vertical: 0, elevation: 0 }
const result = settle(frame, shot, simulate(frame.balls, shot, { record: false }), 3.5)
const move = { type: 'shot', frame, shot, result, id: '1'.repeat(32), seq: 0 } as const
const aim: Aim = { ...shot, type: 'aim', seq: 0 }
const cuePosition = { x: BAULK - .12, z: 0 }

test('the room accepts a real foul and rejects malformed or displaced positions', () => {
  assert.ok(result.actions.includes('play-on'))
  assert.ok(validAction(frame, move))
  assert.ok(JSON.stringify(move).length < MAX_MESSAGE)
  assert.ok(!validFrame({ ...frame, balls: frame.balls.slice(2) }))
  assert.ok(!validFrame({ ...frame, previous: result }))
  assert.ok(!validFrame({ ...frame, scores: [1, NaN] }))
  assert.ok(!validAction(frame, { ...move, shot: { ...shot, power: 7 } }))
  assert.ok(!validAction(frame, { ...move, result: { ...result, seed: 22 } }))
  const moved = structuredClone(frame)
  moved.balls[1].x += .16
  assert.ok(!validAction(frame, { ...move, frame: moved }))
  assert.ok(!validAction(frame, { type: 'settle', frame, seq: 0, id: move.id }))
})

test('preview placement requires a free spot inside the D while in hand', () => {
  const placing: Aim = { ...aim, stance: 'placing', cuePosition }
  assert.ok(validAim(placing, frame))
  assert.ok(validAim({ ...placing, cueOrigin: frame.balls[0] }, frame))
  assert.ok(!validAim({ ...placing, cueOrigin: { x: BAULK + .1, z: 0 } }, frame))
  assert.ok(!validAim({ ...placing, stance: 'cue', cueOrigin: cuePosition }, frame))
  assert.ok(!validAim(aim, result)) // decision pending
  assert.ok(!validAim(aim, { ...frame, winner: 0, ballOn: 0 }))
  assert.ok(validAim({ ...placing, stance: 'cue' }, frame))
  assert.ok(validAim({ ...placing, stance: 'table' }, frame))
  assert.ok(!validAim({ ...aim, stance: 'placing' }, frame))
  assert.ok(!validAim({ ...aim, cuePosition }, { ...frame, inHand: false }))
  assert.ok(!validAim({ ...placing, cuePosition: { x: BAULK, z: 0 } }, frame)) // brown
  assert.ok(!validAim({ ...placing, cuePosition: { x: BAULK + .1, z: 0 } }, frame))
  assert.ok(!validAim({ ...placing, cuePosition: { x: BAULK - .4, z: 0 } }, frame))
  assert.ok(!validAim({ ...placing, cuePosition: { x: BAULK, z: NaN } }, frame))
})

test('preview nominations use active rack indices and distinguish no choice from clearing one', () => {
  const colours = { ...newFrame(), ballOn: COLOURS, inHand: false, nominatedColour: 5 }
  colours.balls[20].active = false
  const before = structuredClone(colours)
  assert.ok(validAim(aim, colours))
  assert.ok(validAim({ ...aim, nomination: 21 }, colours))
  assert.ok(validAim({ ...aim, nomination: null }, colours))
  for (const nomination of [0, 7, 16.5, 20, 22]) assert.ok(!validAim({ ...aim, nomination }, colours))
  assert.ok(!validAim({ ...aim, nomination: 21 }, frame))
  assert.ok(!validAim({ ...aim, nomination: null }, frame))
  const free = { ...frame, freeBall: true }
  assert.ok(validAim({ ...aim, nomination: 19 }, free))
  assert.ok(validAim({ ...aim, nomination: null }, free))
  assert.ok(!validAim({ ...aim, nomination: 1 }, free))
  const yellowOn = { ...free, ballOn: 1 << 2 }
  assert.ok(!validAim({ ...aim, nomination: 16 }, yellowOn))
  assert.ok(validAim({ ...aim, nomination: 21 }, yellowOn))
  assert.deepEqual(colours, before)
})

const origin = 'https://stillroom.test'

async function connect(mf: Miniflare, room: string) {
  const response = await mf.dispatchFetch(origin + '/api/rooms/' + room, {
    headers: { Upgrade: 'websocket', Origin: origin }
  })
  assert.equal(response.status, 101)
  const ws = response.webSocket!
  const messages: string[] = []
  let waiting: ((message: string) => void) | undefined
  ws.addEventListener('message', ({ data }) => {
    const resolve = waiting
    waiting = undefined
    if (resolve) resolve(String(data))
    else messages.push(String(data))
  })
  const closed = new Promise<number>(resolve => ws.addEventListener('close', e => resolve(e.code)))
  ws.accept()
  async function next() {
    if (messages.length) return messages.shift()!
    return new Promise<string>(resolve => { waiting = resolve })
  }
  async function read<T extends ServerMessage['type']>(type: T) {
    const message = JSON.parse(await next())
    assert.equal(message.type, type)
    return message as Extract<ServerMessage, { type: T }>
  }
  return {
    read, next, closed, close: () => ws.close(1000),
    send: (payload: object | string) => ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload))
  }
}

test('workerd enforces seats, one-use invites and ordered turns across reconnects', { timeout: 90000 }, async t => {
  const bundle = await build({
    entryPoints: ['server/index.ts'], bundle: true, format: 'esm', platform: 'neutral',
    external: ['cloudflare:workers'], write: false
  })
  const mf = new Miniflare({
    port: 0, cf: false, telemetry: { enabled: false }, enableDevRegistry: false,
    workers: [{ config: {
      name: 'rooms', compatibilityDate: '2026-07-01',
      manifest: { mainModule: 'room.js', modules: { 'room.js': { type: 'esm', contents: bundle.outputFiles[0].text } } },
      exports: { SnookerRoom: { type: 'durable-object', storage: 'sqlite' } },
      env: { ROOMS: { type: 'durable-object', worker: 'rooms', exportName: 'SnookerRoom' } }
    } }]
  })
  t.after(() => mf.dispose())
  const path = origin + '/api/rooms/new'
  assert.equal((await mf.dispatchFetch(path)).status, 426)
  const external = await mf.dispatchFetch(path, { headers: { Origin: 'https://elsewhere.test', Upgrade: 'websocket' } })
  assert.equal(external.status, 403)

  const badFormat = await connect(mf, 'new')
  badFormat.send({ type: 'create', frame, key: hostKey, invite, bestOf: 4 })
  assert.equal(await badFormat.closed, 4000)
  const host = await connect(mf, 'new')
  host.send({ type: 'create', frame, key: hostKey, invite })
  const initial = await host.read('sync')
  const { room } = initial
  assert.match(room, ROOM_ID)
  assert.equal(initial.match?.format.bestOf, 1)
  assert.equal(initial.seat, 0)
  assert.ok(!initial.peer && !initial.claimed)
  assert.ok(!JSON.stringify(initial).includes(invite))
  host.send(move)
  assert.equal((await host.read('sync')).seq, 0)

  const invalid = await connect(mf, room)
  invalid.send({ type: 'resume', key: guestKey, invite: 'e'.repeat(32) })
  assert.equal(await invalid.closed, 4001)
  const guest = await connect(mf, room)
  guest.send({ type: 'resume', key: guestKey, invite })
  const joined = await guest.read('sync')
  assert.ok(joined.seat === 1 && joined.peer && joined.claimed)
  assert.ok(!JSON.stringify(joined).includes(hostKey))
  assert.ok((await host.read('peer')).online)
  const late = await connect(mf, room)
  late.send({ type: 'resume', key: 'd'.repeat(32), invite })
  assert.equal(await late.closed, 4001)

  guest.send(move)
  assert.equal((await guest.read('sync')).seq, 0)
  host.send({ ...aim, stance: 'top' })
  host.send({ ...aim, stance: 'placing', cuePosition: null })
  host.send({ ...aim, cuePosition: { ...cuePosition, x: String(cuePosition.x) } })
  host.send({ ...aim, nomination: 21 })
  host.send({ ...aim, stance: 'placing', cuePosition: { ...cuePosition, y: 1 },
    direction: { ...aim.direction, extra: 1 }, extra: 1 })
  assert.deepEqual(await guest.read('aim'), { ...aim, stance: 'placing', cuePosition })
  host.send({ ...move, seq: 1 })
  const stillOpening = await host.read('sync')
  assert.equal(stillOpening.seq, 0)
  assert.deepEqual(stillOpening.frame, frame)
  host.send(move)
  assert.deepEqual(await guest.read('shot'), move)
  const ack = await host.read('ack')
  assert.deepEqual(ack, { type: 'ack', seq: 1, id: move.id })
  host.send(move)
  assert.deepEqual(await host.read('ack'), ack)
  guest.send('ping')
  assert.equal(await guest.next(), 'pong')

  host.close()
  assert.equal((await guest.read('peer')).online, false)
  const restored = await connect(mf, room)
  restored.send({ type: 'resume', key: hostKey })
  const snapshot = await restored.read('sync')
  assert.equal(snapshot.seq, 1)
  assert.equal(snapshot.seat, 0)
  assert.ok(snapshot.claimed && snapshot.peer)
  assert.deepEqual(snapshot.frame, result)
  assert.ok((await guest.read('peer')).online)

  const choice = { type: 'settle', frame: respond(result, 'play-on'), seq: 1, id: '2'.repeat(32) }
  restored.send(choice)
  assert.equal((await restored.read('sync')).seq, 1)
  guest.send({ ...aim, seq: 1 }) // decision pending
  guest.send(choice)
  assert.deepEqual(await restored.read('settle'), choice)
  assert.equal((await guest.read('ack')).seq, 2)
  guest.send({ ...aim, seq: 1 })
  guest.send({ ...aim, seq: 2, stance: 'cue', cuePosition }) // no longer in hand
  guest.send({ ...aim, seq: 2 })
  assert.deepEqual(await restored.read('aim'), { ...aim, seq: 2 })

  const replacement = await connect(mf, room)
  replacement.send({ type: 'resume', key: guestKey })
  assert.equal(await guest.closed, 4002)
  assert.deepEqual((await replacement.read('sync')).frame, choice.frame)
  assert.ok((await restored.read('peer')).online)
  replacement.send({ type: 'leave' })
  assert.equal(await restored.closed, 4004)
  const expired = await connect(mf, room)
  expired.send({ type: 'resume', key: guestKey })
  assert.equal(await expired.closed, 4004)

  const a = await connect(mf, 'new')
  const colourTurn = { ...frame, ballOn: COLOURS, inHand: false }
  a.send({ type: 'create', frame: colourTurn, key: hostKey, invite, bestOf: 3 })
  const series = await a.read('sync')
  assert.equal(series.match?.format.bestOf, 3)
  const b = await connect(mf, series.room)
  b.send({ type: 'resume', key: guestKey, invite })
  await b.read('sync')
  await a.read('peer')
  const preview = { ...aim, side: .25, stance: 'table', nomination: 21 }
  b.send(preview)
  a.send({ ...preview, seq: 5 })
  a.send({ ...preview, power: 5 })
  a.send({ ...preview, direction: { x: 0, z: 0 } })
  a.send({ ...preview, nomination: '21' })
  a.send({ ...preview, nomination: 7 })
  a.send(preview)
  a.send({ ...preview, side: .3 })
  assert.deepEqual(await b.read('aim'), preview)
  const next = { type: 'next-frame', id: '9'.repeat(32), seq: 0 }
  a.send(next)
  const unchanged = await a.read('sync')
  assert.equal(unchanged.seq, 0)
  assert.deepEqual(unchanged.frame, colourTurn)
  assert.ok(!('aim' in unchanged))
  const end = { type: 'settle', id: '3'.repeat(32), seq: 0,
    frame: { ...frame, ballOn: 0, winner: 0, endReason: 'Concession' } }
  a.send(end)
  assert.deepEqual(await b.read('settle'), end)
  assert.equal((await a.read('ack')).seq, 1)
  b.send({ ...next, seq: 1 })
  const restart = await b.read('next-frame')
  assert.deepEqual(await a.read('next-frame'), restart)
  assert.equal(restart.frame.player, 1)
  assert.deepEqual(restart.frame.scores, [0, 0])
  assert.deepEqual(restart.match.wins, [1, 0])
  assert.equal(restart.match.winner, null)
  a.send({ ...next, seq: 1 })
  assert.equal((await a.read('sync')).seq, 2)
  a.close()
  assert.equal((await b.read('peer')).online, false)
  const again = await connect(mf, series.room)
  again.send({ type: 'resume', key: hostKey })
  const snapshot2 = await again.read('sync')
  assert.equal(snapshot2.seat, 0)
  assert.deepEqual(snapshot2.match, restart.match)
  assert.deepEqual(snapshot2.frame, restart.frame)
  await b.read('peer')
  b.send({ ...end, seq: 2, frame: { ...restart.frame, winner: 0, ballOn: 0 } })
  await again.read('settle')
  await b.read('ack')
  again.send({ ...next, seq: 3 })
  const final = await again.read('sync')
  assert.equal(final.seq, 3)
  assert.equal(final.match?.winner, 0)
  assert.deepEqual(final.match?.wins, [2, 0])
  again.close()
  b.close()
})

test('room client keeps aim ephemeral, resends an unconfirmed next frame once and restores seat scores', t => {
  const packets: string[] = [], events: RoomEvent[] = [], previews: (AimPreview | null)[] = []
  let socket: Socket
  class Socket {
    static OPEN = 1
    readyState = 1
    bufferedAmount = 0
    onopen!: () => void
    onmessage!: (e: { data: string }) => void
    constructor() { socket = this }
    send(packet: string) { packets.push(packet) }
    deliver(msg: ServerMessage) { this.onmessage({ data: JSON.stringify(msg) }) }
    close() { this.readyState = 3 }
  }
  let saved = '', now = 0
  const browser = {
    performance: { now: () => now },
    window: Object.assign(new EventTarget(), { setTimeout, clearTimeout }),
    document: new EventTarget(), location: { host: 'test', hash: '', protocol: 'https:' },
    WebSocket: Socket, sessionStorage: {
      getItem: () => saved, setItem: (_: string, value: string) => { saved = value }, removeItem: () => { saved = '' }
    }
  }
  for (const [key, value] of Object.entries(browser)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const client = new RoomClient(e => events.push(e))
  client.onAim = p => previews.push(p)
  client.create(frame, 3)
  socket!.onopen()
  assert.equal(JSON.parse(packets[0]).bestOf, 3)
  const match = newMatch({ bestOf: 3 })
  const sync = { type: 'sync', seq: 0, room: 'f'.repeat(64), seat: 0, peer: true, claimed: true,
    frame: { ...frame, freeBall: true }, match } as const
  socket!.deliver(sync)
  const snapshot = saved
  assert.equal(client.sendAim(shot), true)
  assert.deepEqual(JSON.parse(packets.at(-1)!), aim)
  const placing = { ...shot, stance: 'placing', cuePosition, nomination: 21 } as const
  assert.equal(client.sendAim(placing), false)
  now += AIM_INTERVAL_MS
  const withExtras = { ...placing, cuePosition: { ...cuePosition, r: 1 }, extra: 1 }
  assert.equal(client.sendAim(withExtras), true)
  assert.deepEqual(JSON.parse(packets.at(-1)!), { ...placing, type: 'aim', seq: 0 })
  now += AIM_INTERVAL_MS
  const decline = { ...shot, stance: 'cue', cuePosition, nomination: null } as const
  assert.equal(client.sendAim(decline), true)
  assert.deepEqual(JSON.parse(packets.at(-1)!), { ...decline, type: 'aim', seq: 0 })
  socket!.deliver(aim) // own turn
  assert.equal(previews.at(-1), null)
  assert.equal(saved, snapshot)
  const end = { ...frame, winner: 0 as const, ballOn: 0 }
  assert.equal(client.settle(end), true)
  const id = JSON.parse(packets.at(-1)!).id
  socket!.deliver({ type: 'ack', seq: 1, id })
  assert.deepEqual(client.match?.wins, [1, 0])
  assert.equal(client.nextFrame(), true)
  assert.equal(client.nextFrame(), false)
  const pending = packets.at(-1)!
  const session = saved
  client.leave()
  saved = session
  const restored = new RoomClient(e => events.push(e))
  restored.onAim = p => previews.push(p)
  assert.equal(restored.joinFromURL(), true)
  socket!.onopen()
  const series = finishFrame(match, 0)
  socket!.deliver({ ...sync, seq: 1, frame: end, match: series })
  assert.equal(packets.at(-1), pending)
  socket!.deliver({ ...JSON.parse(pending), frame: { ...newFrame(1), freeBall: true }, match: series })
  assert.equal(JSON.parse(saved).next, undefined)
  assert.equal(restored.seat, 0)
  assert.deepEqual(restored.match?.wins, [1, 0])
  assert.equal(restored.sendAim(shot), false)
  const eventCount = events.length
  const stored = saved
  socket!.deliver({ ...shot, type: 'aim', seq: 1 })
  assert.equal(previews.at(-1), null)
  socket!.deliver({ ...shot, type: 'aim', seq: 2 })
  assert.deepEqual(previews.at(-1), shot)
  socket!.deliver({ ...withExtras, type: 'aim', seq: 2 })
  assert.deepEqual(previews.at(-1), placing)
  socket!.deliver({ ...decline, type: 'aim', seq: 2 })
  assert.deepEqual(previews.at(-1), decline)
  const standing: AimPreview = { ...shot, stance: 'table', cuePosition }
  socket!.deliver({ ...standing, type: 'aim', seq: 2 })
  assert.deepEqual(previews.at(-1), standing)
  assert.equal(events.length, eventCount)
  assert.equal(saved, stored)
  socket!.deliver({ type: 'peer', online: false })
  socket!.deliver({ ...placing, type: 'aim', seq: 2 })
  assert.equal(previews.at(-1), null)
  socket!.deliver({ type: 'peer', online: true })
  socket!.deliver({ ...placing, type: 'aim', seq: 2 })
  assert.deepEqual(previews.at(-1), placing)
  socket!.deliver({ type: 'settle', id: move.id, seq: 2, frame: end })
  socket!.deliver({ ...placing, type: 'aim', seq: 2 })
  assert.equal(previews.at(-1), null)
  restored.leave()
})
