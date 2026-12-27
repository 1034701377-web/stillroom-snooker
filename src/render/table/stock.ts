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

// Batch the turned, swept and upholstered surfaces by finish. The folds and
// bevels share vertices within a strip, seams between strips stay sharp.
export class Surface {
  private xyz: number[] = []
  private uv: number[] = []
  private tint: number[] = []
  private faces: number[] = []

  get indexCount() { return this.faces.length }

  grid(u: number, v: number, at: (i: number, j: number) => Vertex) {
    for (let i = 0; i <= u; i++) {
      for (let j = 0; j <= v; j++) {
        const a = this.xyz.length / 3
        const [x, y, z, s, t, l] = at(i, j)
        this.xyz.push(x, y, z)
        this.uv.push(s, t)
        this.tint.push(l, l, l)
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
  return {
    cloth: new Surface(), walnut: new Surface(), leather: new Surface(),
    brass: new Surface(), maple: new Surface(), cord: new Surface(), lining: new Surface()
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

// A short sheared pile. The fibres run down the table, independent of the
// cutting direction of each separate strip on the cushions.
export function wool() {
  let fibre = 0
  return texture(384, 288, (x, y, noise) => {
    fibre = .66 * fibre + 58 * noise()
    return 217 + fibre + 35 * noise() + 4 * Math.sin((x + y * 3) * Math.PI / 4)
  })
}

export function hide() {
  return texture(128, 128, (x, y, noise) => {
    return 225 + noise() * 38 + 6 * Math.cos(x + .5 * Math.sin(y)) * Math.sin(y * 1.1)
  })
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
  }, [70, 34, 21], [1, .74, .51])
  map.colorSpace = SRGBColorSpace
  return map
}
