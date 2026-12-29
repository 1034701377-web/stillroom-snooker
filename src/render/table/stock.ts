import {
  BufferGeometry, DataTexture, Float32BufferAttribute, LinearFilter,
  LinearMipmapLinearFilter, Mesh, RepeatWrapping, SRGBColorSpace
} from 'three'
import type { Group, Material } from 'three'
import type { Point } from '../../game/types.ts'

export const TAU = 2 * Math.PI
export const offset = (p: Point, n: Point, r: number): Point =>
  ({ x: p.x + n.x * r, z: p.z + n.z * r })
export const mix = (a: Point, b: Point, t: number): Point =>
  ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })
export const unit = (a: Point, b: Point): Point => {
  const d = Math.hypot(b.x - a.x, b.z - a.z)
  return { x: (b.x - a.x) / d, z: (b.z - a.z) / d }
}
export const outside = (t: Point): Point => ({ x: t.z, z: -t.x })
export const radial = (a: number): Point => ({ x: Math.cos(a), z: Math.sin(a) })

export type Vertex = [x: number, y: number, z: number, u: number, v: number, light: number]
export type Profile = [offset: number, height: number, light: number][]
type Lighting = (y: number, light: number) => number

// Batch the turned, swept and upholstered surfaces by finish. The folds and
// bevels share vertices within a strip, seams between strips stay sharp.
export class Surface {
  private xyz: number[] = []
  private uv: number[] = []
  private tint: number[] = []
  private faces: number[] = []

  private readonly lighting?: Lighting

  constructor(lighting?: Lighting) { this.lighting = lighting }

  get indexCount() { return this.faces.length }

  grid(u: number, v: number, at: (i: number, j: number) => Vertex) {
    for (let i = 0; i <= u; i++) {
      for (let j = 0; j <= v; j++) {
        const a = this.xyz.length / 3
        const [x, y, z, s, t, l] = at(i, j)
        this.xyz.push(x, y, z)
        this.uv.push(s, t)
        const level = this.lighting ? this.lighting(y, l) : l
        this.tint.push(level, level, level)
        if (i < u && j < v) {
          const b = a + v + 1
          this.faces.push(a, b, a + 1, b, b + 1, a + 1)
        }
      }
    }
  }

  add(group: Group, name: string, material: Material) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.xyz, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    geometry.setAttribute('color', new Float32BufferAttribute(this.tint, 3))
    geometry.setIndex(this.faces)
    geometry.computeVertexNormals()
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }
}

export function stock() {
  // The underside of the cushion sees the bright bed. Fade the bounce
  // out at the nose and keep the cloth inside the pockets in shadow.
  const cloth = new Surface((y, light) => y > 0 ? light + .36 * Math.max(0, 1 - y / .035) : light)
  return {
    cloth, walnut: new Surface(), leather: new Surface(),
    brass: new Surface(), maple: new Surface(), lining: new Surface()
  }
}
export type Stock = ReturnType<typeof stock>

function texture(w: number, h: number, draw: (x: number, y: number, noise: () => number) => number,
                 base = [0, 0, 0], strength = [1, 1, 1]) {
  const pixels = new Uint8ClampedArray(w * h * 4)
  let seed = 9047
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296 - .5
  }
  for (let y = 0, k = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = draw(x, y, noise)
      pixels[k++] = base[0] + v * strength[0]
      pixels[k++] = base[1] + v * strength[1]
      pixels[k++] = base[2] + v * strength[2]
      pixels[k++] = 255
    }
  }
  const map = new DataTexture(new Uint8Array(pixels.buffer), w, h)
  map.wrapS = map.wrapT = RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

// Central differences wrap around the tile. Sample the same height field
// for normal and roughness so the tips of the fibres catch a softer light.
function relief(map: DataTexture, gain: number) {
  const { width: w, height: h, data } = map.image
  const at = (x: number, y: number) => data[4 * (((y + h) % h) * w + (x + w) % w)]
  const normals = texture(w, h, () => 0)
  const pixels = normals.image.data
  for (let y = 0, k = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x, k += 4) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * gain
      const dy = (at(x, y - 1) - at(x, y + 1)) * gain
      const scale = 127 / Math.sqrt(1 + dx * dx + dy * dy)
      pixels[k] = 128 + scale * dx
      pixels[k + 1] = 128 + scale * dy
      pixels[k + 2] = 128 + scale
    }
  }
  return normals
}

export function wool() {
  const w = 512, h = 256
  const seeds = texture(w, h, (_x, _y, noise) => 128 + noise() * 254).image.data
  // Tease the pile along the length of the cloth, with a finer cross-grain
  // beneath it. Vary the direction slightly from tuft to tuft.
  const at = (x: number, y: number) => seeds[4 * (((y + h) % h) * w + (x + w) % w)] - 128
  const map = texture(w, h, (x, y) => {
    const phase = .4 * Math.sin(TAU * y / 32) + .23 * Math.cos(TAU * (x - y) / 64)
    const strand = at(x - 1, y) + 1.4 * at(x, y) + at(x + 1, y)
    const weft = Math.cos(TAU * y / 4 + phase + .001 * strand)
    const twill = Math.sin((x + 2 * y) * TAU / 8 + phase + .002 * strand)
    const nap = at(x - 2, y) + at(x + 2, y) - .56 * at(x, y - 1)
    return 128 + .158 * strand + .044 * nap + .099 * at(x, y + 1) + 11 * twill * weft + 7 * weft
  })
  // R holds the soft pile used on the cushions. G includes short slanting
  // tufts on the bed. Balance each ridge with its shadow so the extra
  // contrast disappears in the mip chain when looking down the table.
  const pixels = new Uint8ClampedArray(map.image.data.buffer)
  for (let y = 0, k = 0; y < h; y++) {
    for (let x = 0; x < w; x++, k += 4) {
      const ridge = at(x, y) + .6 * (at(x - 1, y - 1) + at(x + 1, y + 1))
      const shadow = .65 * (at(x - 2, y) + at(x + 2, y)) + .45 * (at(x - 2, y + 1) + at(x + 2, y - 1))
      pixels[k] = 188 + 1.37 * (pixels[k] - 128)
      pixels[k + 1] += .22 * (ridge - shadow)
    }
  }
  return { map }
}

// Irregular embossed cells in the hide. The nearest two seeds determine
// the crease width across each boundary, including the repeat seam.
export function hide() {
  const cells = 32
  const seeds = texture(cells * 2, cells, (_x, _y, noise) => 128 + 205 * noise()).image.data
  const height = texture(256, 256, (x, y, noise) => {
    const u = x / 8, v = y / 8
    let first = 9, second = 9
    for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
      for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {
        const k = 8 * (((j + cells) % cells) * cells + (i + cells) % cells)
        const d = (u - i - seeds[k] / 255) ** 2 + (v - j - seeds[k + 4] / 255) ** 2
        if (d < first) { second = first; first = d }
        else second = Math.min(d, second)
      }
    }
    return 218 - 97 * Math.exp((first - second) * 8) + noise() * 25
  })
  return relief(height, .0044)
}

export function brushed() {
  let streak = 0
  return texture(256, 64, (x, _y, noise) => {
    if (x === 0 || noise() > .45) streak = 36 * noise()
    return 224 + streak + noise() * 20
  })
}

export function walnut() {
  // Follow the growth rings through a slightly undulating cut. Long pores
  // break up the figure without a repeating photographic grain sample.
  const { sin, cos } = Math
  let pore = 0
  const map = texture(768, 256, (x, y, noise) => {
    const u = x / 768 * TAU, v = y / 256 * TAU
    const depth = v + .11 * sin(2 * u + v) + .055 * cos(3 * u - 2 * v) + .016 * sin(7 * u + v)
    const wave = depth * 14 + 3 * sin(depth * 3 + sin(u)) + .34 * sin(depth * 9 - 3 * u)
    const ring = sin(wave + .25 * sin(wave * 2 + u))
    const curl = sin(depth * 5 + sin(4 * u)) + .6 * cos(u + 3 * v)
    if (noise() > .34) pore = noise() ** 3 * 69
    return curl * 7 + ring * 9 + sin(2 * wave) * 3 + sin(5 * wave) * 2.5 + pore + noise() * 6
  }, [53, 39, 30], [.48, .36, .29])
  map.colorSpace = SRGBColorSpace
  return map
}
