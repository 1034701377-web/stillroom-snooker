import { BAULK, D_RADIUS, HALF_LENGTH as X, HALF_WIDTH as Z, POCKETS, pocketArc, RADIUS as R, SPOTS, TIP_OFFSET } from '../game/table.ts'
import type { Point } from '../game/types.ts'
import { clamp, sightline } from '../game/aim.ts'
import { placementInk, type Picture, type View } from './view.ts'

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
  function draw({ pose, balls, shot, guides, placement, selected, pullback }: Picture) {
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
    placement?.reproject?.()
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
      const { start, end } = pocketArc(p)
      ctx.beginPath()
      ctx.arc(p.x, p.z, p.r + .009, start, end)
      ctx.lineWidth = .018
      ctx.strokeStyle = '#76573b'
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(p.x, p.z, p.r, start, end)
      ctx.closePath()
      ctx.fillStyle = '#0a0909'
      ctx.fill()
    }
    if (shot && guides) {
      const { path, end, object, opacity, after } = sightline(balls, shot)
      const band = (points: Point[]) => {
        if (points.length < 2) return
        const start = points[0], stop = points[points.length - 1]
        const wash = ctx.createLinearGradient(start.x, start.z, stop.x, stop.z)
        wash.addColorStop(0, '#fffdf453')
        wash.addColorStop(.6, '#fffdf42a')
        wash.addColorStop(1, '#fffdf400')
        ctx.lineJoin = 'round'
        ctx.lineWidth = 1.1 * R
        ctx.strokeStyle = wash
        ctx.beginPath()
        ctx.moveTo(start.x, start.z)
        for (const p of points) ctx.lineTo(p.x, p.z)
        ctx.stroke()
      }
      band(path)
      if (object && after) {
        ctx.globalAlpha = opacity
        const { leave, sector, radius } = after
        if (sector.length) {
          const wash = ctx.createRadialGradient(object.x, object.z, R, object.x, object.z, radius)
          wash.addColorStop(0, '#ffc3408a')
          wash.addColorStop(1, '#ffc34000')
          ctx.beginPath()
          ctx.moveTo(object.x, object.z)
          for (const p of sector) ctx.lineTo(p.x, p.z)
          ctx.fillStyle = wash
          ctx.fill()
        }
        band(leave)
        ctx.lineWidth = Math.max(.004, 1 / scale)
        circle(end, R * .92, 'transparent', '#fff9')
        circle(object, R * .92, 'transparent', '#fff9')
        ctx.globalAlpha = 1
      }
    }
    if (shot) {
      const d = shot.direction, cue = pose.cue
      const side = TIP_OFFSET * R * shot.side
      const p = { x: cue.x - (R + pullback) * d.x - d.z * side, z: cue.z - (R + pullback) * d.z + d.x * side }
      line(p, { x: p.x - 1.45 * d.x, z: p.z - 1.45 * d.z }, '#dbb77d', .018)
    }
    if (placement?.point) {
      ctx.lineWidth = Math.max(.004, 1.5 / scale)
      circle(placement.point, R, 'transparent', placement.legal ? placementInk.legal : placementInk.blocked)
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
      if (selected === b.i) circle(b, r * 1.55, 'transparent', '#ffdf9b')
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
