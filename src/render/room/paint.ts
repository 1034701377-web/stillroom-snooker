// Local coordinates are metres above the carpet. Bake illumination into the
// room once so the wall washes need no per-frame lights or shadow maps.
export type Wall = {
  name: 'bar' | 'window' | 'end' | 'bench'
  half: number
  lamp: number
}
export const height = 3.55
export const lampY = 1.94
export const glassHeight = 1.325

function surface(w: number, h: number, resolution: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * resolution)
  canvas.height = Math.round(h * resolution)
  const c = canvas.getContext('2d', { alpha: false })!
  c.setTransform(canvas.width / w, 0, 0, -canvas.height / h, canvas.width / 2, canvas.height)
  return c
}

function pool(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, tint: string) {
  c.save()
  c.translate(x, y)
  c.scale(w, h)
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1)
  g.addColorStop(0, tint)
  g.addColorStop(1, tint.slice(0, 7) + '00')
  c.fillStyle = g
  c.fillRect(-1, -1, 2, 2)
  c.restore()
}

// Tonal landscape on the recessed panel above the sideboard. The muted
// horizon is deliberately broken up so there is no straight line to read
// as an aiming reference above the far cushion.
function hills(c: CanvasRenderingContext2D) {
  c.save()
  c.beginPath()
  c.rect(-1.28, 1.254, 2.56, 1.04)
  c.clip()
  const sky = c.createLinearGradient(0, 1.38, 0, 2.32)
  sky.addColorStop(0, '#947053')
  sky.addColorStop(.53, '#765b43')
  sky.addColorStop(1, '#393135')
  c.fillStyle = sky
  c.fillRect(-1.28, 1.25, 2.56, 1.06)
  pool(c, .49, 1.92, .83, .47, '#c694606e')
  for (let j = 0; j < 5; ++j) {
    c.fillStyle = ['#665343', '#51443d', '#403937', '#322f2e', '#252326'][j]
    c.beginPath()
    c.moveTo(-1.3, 1.21)
    for (let i = 0; i <= 420; ++i) {
      const x = i / 420 * 2.6 - 1.3
      let y = 1.81 - .106 * j + Math.abs(x) * .085
      for (let k = 1; k < 80; k *= 2) y += .1 / k * Math.sin(4 * k * x + Math.sin(2 * x + j) + j * 3.16 + k)
      c.lineTo(x, y)
    }
    c.lineTo(1.3, 1.21)
    c.fill()
  }
  const light = c.createLinearGradient(0, 1.25, 0, 2.29)
  light.addColorStop(0, '#0d0a0a80')
  light.addColorStop(.79, '#17100f4f')
  light.addColorStop(1, '#0b08068c')
  c.fillStyle = light
  c.fillRect(-1.28, 1.24, 2.56, 1.07)
  c.restore()
}

export function paintWall(plan: Wall) {
  const c = surface(2 * plan.half, height, plan.name === 'bar' ? 164 : 108)
  const { width, height: h } = c.canvas
  const image = c.createImageData(width, h)
  let seed = 97
  for (let y = 0, k = 0; y < h; ++y) {
    const v = height * (1 - y / h)
    const dy = Math.abs(v - lampY)
    const spread = .135 + .47 * dy
    const cone = (1 - Math.exp(-dy * dy * 36)) / (1 + 2.25 * dy * dy)
    const occlusion = 1 - .39 * Math.exp(-v * 3.6) - .25 * Math.exp((v - height) * 6)
    for (let x = 0; x < width; ++x) {
      const u = Math.abs((2 * x / width - 1) * plan.half)
      const d = (u - plan.lamp) ** 2
      const edge = occlusion * (1 - .27 * Math.exp((u - plan.half) * 2.8))
      const wash = 69 * cone * Math.exp(-d / (spread * spread))
        + 23 * Math.exp(-d * .86 - dy * dy * .71)
        + 21 * Math.exp(-d * 13 - dy * dy * 9)
      const grain = ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 24) / 119 - 1
      const bounce = 8 * Math.exp(-.18 * u * u - 1.7 * (v - 2.3) ** 2)
      const base = 39 + bounce + 8 * Math.exp(-.12 * u * u - .74 * (v - 1.35) ** 2)
      image.data[k++] = (base + wash) * edge + grain
      image.data[k++] = (.79 * base + .682 * wash) * edge + grain
      image.data[k++] = (.716 * base + .39 * wash) * edge + grain
      image.data[k++] = 255
    }
  }
  c.putImageData(image, 0, 0)
  if (plan.name === 'window') pool(c, 0, 1.43, 2.32, 1.77, '#33374b50')
  if (plan.name === 'bench') pool(c, 0, .49, 2.04, .67, '#060609ea')
  if (plan.name === 'bar') {
    pool(c, 0, 1.76, 1.86, .89, '#090606dd')
    pool(c, 0, .89, 6, .35, '#090605da')
    hills(c)
    pool(c, 0, 2.42, 1.53, .22, '#aa734730')
  }
  for (const s of [-1, 1]) pool(c, s * plan.lamp, lampY, .18, .25, '#211410b3')
  return c.canvas
}

export function paintFloor() {
  const c = surface(10.4, 8.4, 144)
  c.fillStyle = '#191619'
  c.fillRect(-5.2, 0, 10.4, 8.4)
  for (const s of [-1, 1]) {
    for (const side of [-1, 1]) {
      pool(c, s * 2.76, 4.2 + side * 4.1, 1.7, 1.5, '#6b40264d')
      pool(c, s * 5.1, 4.2 + side * 1.94, 1.5, 1.7, '#6b40264d')
    }
  }
  pool(c, 0, 4.2, 4.92, 3.77, '#3a302c')
  pool(c, 0, 4.2, 3.78, 2.55, '#514239b0')
  // The slate cuts a soft rectangular shadow out of the light spill.
  c.save()
  c.filter = 'blur(39px)'
  c.fillStyle = '#080608ee'
  c.fillRect(-1.98, 3.12, 3.96, 2.16)
  c.restore()
  pool(c, 0, .26, 2.12, .89, '#080608ef')
  for (const z of [-.84, 0, .84]) pool(c, 4.67, 4.2 - z, .51, .39, '#050405ec')
  const { width, height } = c.canvas
  const im = c.getImageData(0, 0, width, height)
  let seed = 143
  for (let j = 0, k = 0; j < height; ++j) {
    for (let i = 0; i < width; ++i, k += 4) {
      const weave = ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 24) / 26 - 5 + ((i + j) % 2) * 2
      for (let n = k; n < k + 3; n++) im.data[n] += weave
    }
  }
  c.putImageData(im, 0, 0)
  return c.canvas
}

export function paintCeiling() {
  const c = surface(10.4, 8.4, 48)
  c.fillStyle = '#211b1c'
  c.fillRect(-5.2, 0, 10.4, 8.4)
  pool(c, 0, 4.2, 4.1, 3.3, '#503d3070')
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      pool(c, s * 2.76, 4.2 + t * 4.2, 1.45, 1.2, '#5637219e')
      pool(c, s * 5.2, 4.2 + t * 1.94, 1.2, 1.45, '#5637219e')
    }
  }
  return c.canvas
}
