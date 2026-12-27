// The drawing coordinate system is in metres, with y pointing up from the skirting.
type Canvas = CanvasRenderingContext2D
type Stop = [number, string]
export type Wall = {
  name: 'gallery' | 'window' | 'entry' | 'salon'
  half: number
  lamp: number
  pictures: [number, number, number, number][]
}
export const height = 3.55

function noise(seed: number) {
  return () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296
}

function surface(w: number, h: number, resolution: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * resolution)
  canvas.height = Math.round(h * resolution)
  const c = canvas.getContext('2d', { alpha: false })!
  c.setTransform(canvas.width / w, 0, 0, -canvas.height / h, canvas.width / 2, canvas.height)
  return c
}

function shade(c: Canvas, y: number, end: number, stops: Stop[]) {
  const g = c.createLinearGradient(0, y, 0, end)
  for (const [p, colour] of stops) g.addColorStop(p, colour)
  c.fillStyle = g
}

function pool(c: Canvas, x: number, y: number, w: number, h: number, stops: Stop[]) {
  c.save()
  c.translate(x, y)
  c.scale(w, h)
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1)
  for (const [p, colour] of stops) g.addColorStop(p, colour)
  c.fillStyle = g
  c.fillRect(-2, -2, 4, 4)
  c.restore()
}

function edge(c: Canvas, x: number, y: number, w: number, h: number, bevel: number) {
  c.lineWidth = bevel
  c.strokeStyle = '#0503019c'
  c.strokeRect(x, y - bevel, w, h)
  c.strokeStyle = '#9b89652d'
  c.strokeRect(x, y, w, h)
  c.strokeStyle = '#04040384'
  c.strokeRect(x + bevel, y + bevel, w - 2 * bevel, h - 2 * bevel)
}

// Oil study of a loch. The backlit tree line is made of individual fir silhouettes.
function landscape(c: Canvas, x: number, y: number, w: number, h: number) {
  const rand = noise(Math.round((x + 10) * 897))
  c.save()
  c.translate(x - w / 2, y - h / 2)
  c.scale(w, h)
  c.beginPath()
  c.rect(0, 0, 1, 1)
  c.clip()
  shade(c, 0, 1, [
    [0, '#1c2322'], [.35, '#87795d'], [.36, '#3f433a'],
    [.48, '#d6bb88'], [.77, '#6f7b74'], [1, '#343f41'],
  ])
  c.fillRect(0, 0, 1, 1)
  const sun = .3 + rand() * .36
  pool(c, sun, .53, .36, .34, [[0, '#ffe0a8c5'], [1, '#ffc67700']])
  for (let i = 0; i < 110; i++) {
    pool(c, rand(), .57 + rand() * .46, rand() * .24 + .04, rand() * .05 + .006,
      [[0, i % 2 ? '#272f394d' : '#ecc79131'], [1, '#76563300']])
  }
  // Successive ridges fall into the light towards the centre of the valley.
  for (const [i, colour] of ['#8c826c', '#5f6360', '#434d46', '#253533'].entries()) {
    c.fillStyle = colour
    c.beginPath()
    c.moveTo(-.1, .36)
    let j = 0
    for (let n = 0; n <= 230; n++) {
      const u = n / 230
      j = (j + (rand() - .5) * .023) * .94
      const a = Math.abs(u - sun) * (.4 - i * .036)
      c.lineTo(u, .486 + a - .042 * i + Math.sin(u * 24 + i * 1.8) * .036 + j)
    }
    c.lineTo(1, .36)
    c.fill()
  }
  pool(c, sun, .25, .14, .19, [[0, '#daba815d'], [1, '#c3a17100']])
  for (let i = 0; i < 440; i++) {
    c.fillStyle = i % 2 ? '#e2c2974a' : '#2d313058'
    c.fillRect(rand(), rand() * .36, rand() * .086, rand() * .006)
  }
  for (let side = 0; side < 2; side++) {
    c.save()
    if (side) { c.translate(1, 0); c.scale(-1, 1) }
    const shore = .41 + rand() * .09
    for (let j = 0; j < 80; j++) {
      const u = rand() * shore
      const r = (shore - u) * (.17 + rand() * (side ? .35 : .87))
      const start = .104 + .17 * (shore - u) / shore + side * .078
      c.fillStyle = j % 3 ? '#161f1bcc' : '#303526e3'
      c.beginPath()
      c.moveTo(u, start + r)
      for (const s of [1, -1]) {
        for (let k = 0; k <= 21; k++) {
          const t = s > 0 ? k / 21 : 1 - k / 21
          c.lineTo(u + s * t * r * (.025 + .087 * rand()), start + r * (1 - t))
        }
      }
      c.fill()
    }
    c.fillStyle = side ? '#171f1e' : '#181c16'
    c.beginPath()
    c.moveTo(0, .31 + side * .05)
    c.lineTo(shore, .127 + side * .097)
    c.lineTo(1, -.03)
    c.lineTo(0, -.03)
    c.fill()
    c.restore()
  }
  shade(c, 0, 1, [[0, '#120e0bc6'], [.6, '#2417042a'], [1, '#0d0a09a4']])
  c.fillRect(0, 0, 1, 1)
  c.restore()
}

// Natural-history engravings, with differently shaped leaflets across the series.
function engraving(c: Canvas, x: number, y: number, w: number, h: number, gilt: boolean) {
  const rand = noise(Math.round((x + 6) * 100))
  c.save()
  c.translate(x - w / 2, y - h / 2)
  c.scale(w, h)
  c.fillStyle = '#1b1815'
  c.fillRect(0, 0, 1, 1)
  c.fillStyle = gilt ? '#15211e' : '#8a795b'
  c.fillRect(.054, .046, .892, .908)
  c.strokeStyle = '#63533a'
  c.lineWidth = .008
  c.strokeRect(.084, .069, .832, .862)
  const leaves = 8 + Math.floor(rand() * 11)
  const lean = (rand() - .5) * .32
  for (const branch of [-1, 1, 0]) {
    const stem = (t: number) => .5 + t * t * (lean + branch * .211)
    const tip = .168 + rand() * .12
    const rise = .698 - Math.abs(branch) * (.2 + rand() * .21)
    c.fillStyle = gilt ? (branch ? '#6c5234' : '#a28350') : (branch ? '#47432d' : '#232b20')
    c.strokeStyle = c.fillStyle
    c.beginPath()
    c.moveTo(.5, .14)
    c.quadraticCurveTo(.5, .14 + rise * .5, stem(1), .14 + rise)
    c.stroke()
    for (let n = 1; n <= leaves; n++) {
      const p = n / (leaves + 1)
      const length = tip * (.18 + .83 * Math.sin(p * Math.PI)) * (branch ? .41 : 1)
      for (const s of [-1, 1]) {
        c.save()
        c.translate(stem(p), .14 + p * rise)
        c.scale(s, 1)
        c.rotate(.25 + p * p)
        c.beginPath()
        c.moveTo(0, 0)
        c.quadraticCurveTo(length * .43, length * 1.53 / leaves, length, .01)
        c.quadraticCurveTo(length * .4, -length * 2.56 / leaves, 0, 0)
        c.fill()
        c.restore()
      }
    }
  }
  shade(c, 0, 1, [[0, '#180f09b5'], [.6, '#271e1a26'], [1, '#0c090775']])
  c.fillRect(0, 0, 1, 1)
  c.restore()
}

function windowView(c: Canvas) {
  const rand = noise(1476)
  c.save()
  c.beginPath()
  c.rect(-2.05, .65, 4.1, 2.4)
  c.clip()
  shade(c, .65, 3.05, [[0, '#0c1011'], [.44, '#384954'], [.77, '#233841'], [1, '#142831']])
  c.fillRect(-2.05, .65, 4.1, 2.4)
  // Rooftops and a few distant lights, softened by the glass.
  for (let j = 0; j < 2; j++) {
    c.fillStyle = j ? '#101a20' : '#223038'
    for (let x = -2.05; x < 2.1; x += .22) {
      const a = 1.5 - j * .32 + rand() * .2
      c.fillRect(x, 0, .24, a)
      c.fillRect(x + rand() * .12, a, .047, rand() * .16)
    }
  }
  for (let i = 0; i < 45; i++) {
    const x = (rand() - .5) * 4
    const y = 1.12 + Math.round(rand() * 4) * .1
    pool(c, x, y, .041, .044, [[0, '#e8c48c42'], [1, '#c7823f00']])
    c.fillStyle = i % 5 ? '#deae705e' : '#efd8b690'
    c.fillRect(x, y, .008 + rand() * .011, .009 + rand() * .021)
  }
  for (const s of [-1, 1]) {
    pool(c, 1.45 * s, 1.94, .35, .56, [[0, '#f3bb641c'], [1, '#fec75600']])
    pool(c, 1.45 * s, 1.94, .076, .26, [[0, '#f8cd8025'], [1, '#ffdb9300']])
  }
  for (let i = 0; i < 8; i++) {
    const x = .51 * (i - 4)
    c.fillStyle = i % 3 ? '#0711142d' : '#96b1c309'
    c.fillRect(x, .65, .51, 2.4)
  }
  shade(c, .65, 3.05, [[0, '#05090acf'], [.47, '#0a141b00'], [1, '#02060684']])
  c.fillRect(-2.05, .65, 4.1, 2.4)
  c.restore()
}

export function paintWall(w: Wall) {
  const c = surface(w.half * 2, height, 156)
  const rand = noise(382)
  const span = w.half * 2
  shade(c, 0, height, [[0, '#080d0e'], [.32, '#152321'], [.61, '#192929'], [1, '#0a1111']])
  c.fillRect(-w.half, 0, span, height)
  // Raised plaster fields and recessed walnut wainscot.
  const middle = w.name === 'window' ? 2.28 : w.name === 'salon' ? 1.65 : 1.42
  const side = 2 * w.lamp - middle
  const bays = [-w.half, -side, -middle, middle, side, w.half]
  for (let i = 0; i < bays.length - 1; i++) {
    const x = bays[i]
    const width = bays[i + 1] - x
    edge(c, x + .064, 1.202, width - .128, 1.924, .013)
    edge(c, x + .12, 1.26, width - .24, 1.808, .007)
  }
  shade(c, 0, 1.1, [[0, '#120e0b'], [.42, '#31221b'], [.88, '#32251c'], [1, '#0b0807']])
  c.fillRect(-w.half, 0, span, 1.1)
  const count = Math.round(span / .84)
  const panel = span / count
  for (let n = 0; n < count; n++) {
    const x = -w.half + n * panel
    edge(c, x + .057, .195, panel - .114, .766, .019)
    edge(c, x + .097, .237, panel - .194, .68, .009)
    c.fillStyle = '#0a070634'
    c.fillRect(x + .073, .206, panel - .146, .73)
  }
  for (let i = 0; i < 1700; i++) {
    c.fillStyle = i % 2 ? '#06050422' : '#a3663f0d'
    c.fillRect((rand() - .5) * span, rand() * .76, rand() * .008, rand() * .32)
  }
  // Indirect warm light and two soft-edged lobes from each shade.
  c.globalCompositeOperation = 'screen'
  for (const s of [-1, 1]) {
    const x = s * w.lamp
    pool(c, x, 1.91, 2.15, 2.12, [[0, '#d07b386f'], [.52, '#ad622828'], [1, '#a8582400']])
    pool(c, x, 1.94, .79, 1.31, [[0, '#fcb85674'], [.42, '#dd843633'], [1, '#b5632800']])
    for (const d of [-1, 1]) {
      pool(c, x, 1.94 + d * .299, .36, .51,
        [[0, '#ffc67097'], [.24, '#ffb4537b'], [.56, '#eb9a3b3b'], [1, '#d2772300']])
      pool(c, x, 1.94 + d * .596, .666, .682, [[0, '#e49d4e46'], [.25, '#e18b363b'], [1, '#ac5e2200']])
    }
    pool(c, x, 1.94, .344, .45, [[0, '#ffa34982'], [.32, '#ffba673b'], [1, '#d2772300']])
  }
  c.globalCompositeOperation = 'source-over'
  for (const s of [-1, 1]) {
    pool(c, s * w.lamp, 1.884, .133, .374, [[0, '#311606d0'], [.47, '#5a2e1576'], [1, '#2d120600']])
  }
  if (w.name === 'window') windowView(c)
  for (const [x, y, width, h] of w.pictures) {
    c.save()
    c.shadowBlur = 13
    c.shadowColor = '#040302f0'
    c.fillStyle = '#0a0908'
    c.fillRect(x - width / 2 - .05, y - h / 2 - .1, width + .1, h + .14)
    c.restore()
    if (width > 1.5 || w.name === 'entry') landscape(c, x, y, width, h)
    else engraving(c, x, y, width, h, w.name === 'gallery' || w.name === 'salon')
  }
  if (w.name === 'gallery' || w.name === 'salon') {
    pool(c, 0, .62, 1.92, .78, [[0, '#080403e0'], [.72, '#0604038f'], [1, '#04030200']])
  }
  for (const s of [-1, 1]) {
    const x = s * w.half
    const g = c.createLinearGradient(x, 0, x - s * 1.3, 0)
    g.addColorStop(0, '#030303dd')
    g.addColorStop(.3, '#00030269')
    g.addColorStop(1, '#00040200')
    c.fillStyle = g
    c.fillRect(x, 0, -s * 1.3, height)
  }
  if (w.name === 'gallery') {
    pool(c, -3.08, 1.06, .875, 1.47, [[0, '#040202e7'], [.73, '#00000099'], [1, '#00000000']])
  }
  shade(c, 0, height, [[0, '#020100d9'], [.19, '#00000000'], [.71, '#00000000'], [1, '#040908ea']])
  c.fillRect(-w.half, 0, span, height)
  return c.canvas
}

export function paintFloor() {
  const c = surface(10.4, 8.4, 135)
  const rand = noise(9600)
  c.translate(0, 4.2)
  c.fillStyle = '#120e0c'
  c.fillRect(-5.2, -4.2, 10.4, 8.4)
  c.save()
  c.rotate(Math.PI / 4)
  c.scale(.15, .15)
  // In this lattice the lengths of both perpendicular staves are five widths.
  const colours = ['#453225', '#493527', '#402d22', '#4d392a', '#3d2b22', '#553e2d']
  for (let i = -45; i <= 45; i++) {
    for (let k = -9; k <= 9; k++) {
      for (const vertical of [false, true]) {
        const x = k * 10 - i + (vertical ? 5 : 0)
        if (Math.abs(x) > 49) continue
        c.save()
        c.translate(x, i)
        if (vertical) { c.translate(1, 0); c.rotate(Math.PI / 2) }
        c.fillStyle = colours[Math.floor(rand() * colours.length)]
        c.fillRect(0, 0, 5, 1)
        c.fillStyle = '#c09c6c27'
        c.fillRect(.02, .02, 4.96, .035)
        for (let j = 0; j < 21; j++) {
          c.fillStyle = j % 2 ? '#25170b32' : '#c4895314'
          c.fillRect(rand() * 1.5, rand() * .96, rand() * 3.5, rand() * .05)
        }
        c.restore()
      }
    }
  }
  c.restore()
  pool(c, 0, 0, 5.8, 4.9, [[0, '#18120e11'], [.42, '#14110e55'], [.89, '#0b0907cb'], [1, '#090706e0']])
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      pool(c, 4.96 * s, t * 1.94, 1.35, 1.06, [[0, '#d29b4837'], [1, '#c67d3500']])
      pool(c, 2.76 * t, s * 4, 1.18, 1.39, [[0, '#d29b4837'], [1, '#c67d3500']])
    }
    pool(c, s * 5, 0, s < 0 ? .57 : 1.02, 2.32, [[0, '#010203f8'], [.7, '#0101019b'], [1, '#02030200']])
    pool(c, 0, s * 3.97, 2.11, .94, [[0, '#030303b0'], [1, '#02030200']])
  }
  const contact: Stop[] = [[0, '#020202fa'], [.54, '#020101bc'], [1, '#04030300']]
  for (const s of [-1, 1]) {
    pool(c, 3.68 * s, 3.48, .97, .856, contact)
    pool(c, 1.02 * s, -3.57, .923, .85, contact)
    pool(c, 4.592, 1.73 * s, .53, .507, contact)
    pool(c, 4.55, 1.18 * s, .59, .525, contact)
  }
  pool(c, 0, -3.592, .504, .515, contact)
  pool(c, 4.58, 0, .824, 1.884, contact)
  // Broad penumbra of the overhead diffuser. Individual foot contacts are on the table.
  c.fillStyle = '#03030311'
  for (let i = 0; i < 18; i++) {
    const edge = (i - 8.5) * .055
    c.beginPath()
    c.roundRect(-1.94 - edge, -1.045 - edge, 3.88 + 2 * edge, 2.09 + 2 * edge, .47 + edge * .79)
    c.fill()
  }
  return c.canvas
}

export function paintCeiling() {
  const c = surface(10.4, 8.4, 56)
  c.fillStyle = '#141716'
  c.fillRect(-5.2, 0, 10.4, 8.4)
  for (let x = 0; x < 5; x++) {
    for (let z = 0; z < 4; z++) {
      const u = -5.2 + x * 2.08
      const v = z * 2.1
      edge(c, u + .09, v + .09, 1.9, 1.92, .049)
      edge(c, u + .176, v + .176, 1.728, 1.748, .027)
    }
  }
  pool(c, 0, 4.2, 6.2, 5.4, [[0, '#00000032'], [.67, '#03040397'], [1, '#030403ee']])
  return c.canvas
}
