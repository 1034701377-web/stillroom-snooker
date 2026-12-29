import { BAULK, D_RADIUS, HALF_LENGTH as X, HALF_WIDTH as Z, POCKETS, RADIUS as R, SPOTS, TIP_OFFSET } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import { clamp, sightline } from '../game/aim.ts'
import type { Picture, View } from './view.ts'

/** The same game remains playable on browsers that deny a WebGL2 context. */
export function createPlan(canvas: HTMLCanvasElement): View {
  const ctx = canvas.getContext('2d')!
  const pigment = ['#fffbe9', '#d91422', '#f6c720', '#006e44', '#90401e', '#115bcf', '#ff8ea7', '#11131b']
  let w = 0, h = 0, sx = 0, sy = 0, scale = 1, angle = 0, dpr = 1
  function circle(p: Point, radius: number, fill: string | CanvasGradient, stroke?: string) {
    ctx.beginPath()
    ctx.arc(p.x, p.z, radius, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.stroke()
    }
  }
  function line(a: Point, b: Point, color: string | CanvasGradient, width: number) {
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.moveTo(a.x, a.z)
    ctx.lineTo(b.x, b.z)
    ctx.stroke()
  }
  function draw({ pose, balls, shot, guides, movingCue, selected, pullback }: Picture) {
    const tall = h > w * 1.07, home = pose.mode === 'home'
    const bottom = h < 540 ? 62 : tall ? 130 : 90
    const top = h < 540 ? 50 : 74
    angle = tall ? -Math.PI / 2 : 0
    sx = w * .5
    sy = h * .5 + (top - bottom) / 2
    scale = Math.min((w - 22) / (tall ? 2.05 : 3.84), (h - top - bottom) / (tall ? 3.84 : 2.05))
    if (home) {
      angle -= .29
      sx = tall ? w * .71 : w * .75
      sy = tall ? h * .6 : h * .55
      scale = tall ? h / 4.8 : w / 4.38
    } else {
      const center = clamp(pose.zoom - 1, 0, 1)
      scale *= pose.zoom
      sx -= (tall ? pose.cue.z : pose.cue.x) * scale * center
      sy -= (tall ? -pose.cue.x : pose.cue.z) * scale * center
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const room = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(w, h) * .75)
    room.addColorStop(0, '#423127')
    room.addColorStop(1, '#0a0d0c')
    ctx.fillStyle = room
    ctx.fillRect(0, 0, w, h)
    ctx.save()
    ctx.translate(sx, sy)
    ctx.rotate(angle)
    ctx.scale(scale, scale)
    const bed = ctx.createRadialGradient(0, 0, .1, 0, 0, 2.08)
    bed.addColorStop(0, '#188352')
    bed.addColorStop(1, '#10573d')
    ctx.shadowColor = '#0009'
    ctx.shadowBlur = 30
    let pad = .135
    for (const [i, tone] of ['#563521', '#a58856', '#392414', '#084531', '#1a6d41', bed].entries()) {
      ctx.fillStyle = tone
      ctx.fillRect(-X - pad, -Z - pad, (X + pad) * 2, (Z + pad) * 2)
      pad = [.12, .115, .055, .048, 0][i]
      ctx.shadowBlur = 0
    }
    ctx.strokeStyle = '#fff7'
    ctx.lineWidth = .003
    ctx.beginPath()
    ctx.moveTo(BAULK, -Z)
    ctx.lineTo(BAULK, Z)
    ctx.arc(BAULK, 0, D_RADIUS, Math.PI / 2, Math.PI * 1.5)
    ctx.stroke()
    for (const p of Object.values(SPOTS)) circle(p, .005, '#ebf0d780')
    for (const p of POCKETS) {
      circle(p, p.r + .018, '#be905d')
      circle(p, p.r, '#0a0909')
    }
    if (shot && guides) {
      const { path, end, object, target, angle: heading, cut, opacity } = sightline(balls, shot)
      const start = path[0], stop = path[path.length - 1]
      const band = ctx.createLinearGradient(start.x, start.z, stop.x, stop.z)
      band.addColorStop(0, '#fffcf44a')
      band.addColorStop(.7, '#fffcf42b')
      band.addColorStop(1, '#fffcf400')
      ctx.lineJoin = 'round'
      ctx.lineWidth = 1.55 * R
      ctx.strokeStyle = band
      ctx.beginPath()
      ctx.moveTo(start.x, start.z)
      for (const p of path) ctx.lineTo(p.x, p.z)
      ctx.stroke()
      if (object && opacity) {
        ctx.globalAlpha = opacity
        const exit = ctx.createLinearGradient(object.x, object.z, target.x, target.z)
        exit.addColorStop(0, '#ffbb35ff')
        exit.addColorStop(1, '#ffbb350a')
        line(object, target, exit, Math.max(.005, 1.6 / scale))
        ctx.lineWidth = Math.max(.002, 1 / scale)
        circle(end, R, 'transparent', '#fff9')
        ctx.beginPath()
        ctx.moveTo(end.x, end.z)
        ctx.arc(end.x, end.z, 1.27 * R, heading, heading + cut, cut < 0)
        ctx.fillStyle = '#ffbb35da'
        ctx.fill()
        ctx.globalAlpha = 1
      }
    }
    if (shot) {
      const d = shot.direction, cue = pose.cue
      const side = TIP_OFFSET * R * shot.side
      const p = { x: cue.x - (R + pullback) * d.x - d.z * side, z: cue.z - (R + pullback) * d.z + d.x * side }
      line(p, { x: p.x - 1.45 * d.x, z: p.z - 1.45 * d.z }, '#dbb77d', .018)
    }
    for (const b of balls) {
      if (!b.active || b.y < 0) continue
      const r = b.r
      const gradient = ctx.createRadialGradient(b.x - r * .22, b.z - r * .36, 0, b.x, b.z, r)
      gradient.addColorStop(0, '#ffffff')
      gradient.addColorStop(.17, pigment[b.n])
      gradient.addColorStop(.55, pigment[b.n])
      gradient.addColorStop(1, b.n === 0 ? '#a9b8ab' : '#0c1914')
      ctx.shadowBlur = scale * R * .76
      ctx.shadowColor = '#000d'
      ctx.shadowOffsetY = scale * R * .3
      circle(b, r, gradient)
      ctx.shadowBlur = ctx.shadowOffsetY = 0
      ctx.shadowColor = 'transparent'
      ctx.lineWidth = .004
      if (selected === b.i || (movingCue && b.i === 0)) circle(b, r * 1.55, 'transparent', '#ffdf9b')
    }
    ctx.restore()
  }
  return {
    threeD: false, draw,
    resize() {
      w = canvas.clientWidth
      h = canvas.clientHeight
      dpr = Math.min(2.5, devicePixelRatio)
      canvas.width = w * dpr
      canvas.height = h * dpr
    },
    project(p) {
      return { x: sx + scale * (p.x * Math.cos(angle) - p.z * Math.sin(angle)),
        y: sy + scale * (p.x * Math.sin(angle) + p.z * Math.cos(angle)) }
    },
    point(x, y) {
      const u = (x - sx) / scale, v = (y - sy) / scale
      return { x: u * Math.cos(angle) + v * Math.sin(angle), z: -u * Math.sin(angle) + v * Math.cos(angle) }
    }
  }
}
