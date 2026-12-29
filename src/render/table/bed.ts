import {
  BackSide, BufferGeometry, Color, LinearSRGBColorSpace, DataTexture, LinearFilter, Float32BufferAttribute, Mesh,
  MeshLambertMaterial, ShaderMaterial, ShapeUtils, Vector2
} from 'three'
import type { Group } from 'three'
import { BAULK, D_RADIUS, HALF_LENGTH as A, HALF_WIDTH as B, POCKETS, pocketArc, pocketDepth, SPOTS } from '../../game/table.ts'
import { offset, radial } from './stock.ts'
import type { Profile, Stock, Vertex, wool } from './stock.ts'

export const clothColor = new Color().setRGB(.018, .077, .023, LinearSRGBColorSpace)
export const keyHeight = 2.72
const repeats = 17

// Spread the pool across the playing width. The louvres near the ends of
// the diffuser cut the light more quickly behind the baulk and black spots.
export function bedIrradiance(x: number, z: number) {
  const q = (x / 1.91) ** 2 * (1 + .068 * x * x) + (z / 2.06) ** 2
  return .042 + .958 / (1 + q) ** 2.24
}

// Bake the broad pool and the narrow return under the rubber independently.
// RGB stores linear irradiance, alpha the visible fraction of the diffuser.
function lightmap() {
  const w = 768, h = 384
  const texels = new Uint8Array(w * h * 4)
  const corner = POCKETS[5], side = POCKETS[4]
  for (let j = 0, k = 0; j < h; j++) {
    const z = Math.abs((j + .5) / h * 2 - 1)
    for (let i = 0; i < w; i++) {
      const x = Math.abs((i + .5) / w * 4 - 2)
      const rail = Math.max(0, Math.min(A - x, B - z))
      const edge = Math.max(0, -Math.max(pocketDepth(corner, x, z), pocketDepth(side, x, z)))
      const shade = (1 - .64 * Math.exp(-rail * 77)) * (1 - .8 * Math.exp(-edge * 54))
      const pool = bedIrradiance(x, z) * shade * (1 - .09 * Math.exp(-17 * rail) - .12 * Math.exp(-18 * edge))
      texels[k++] = 255 * pool
      texels[k++] = 252 * pool
      texels[k++] = 242 * pool
      texels[k++] = 255 * shade
    }
  }
  const map = new DataTexture(texels, w, h)
  map.magFilter = map.minFilter = LinearFilter
  map.needsUpdate = true
  return map
}

// Evaluate chalk in metres on the baize. Pixel coverage keeps the thin lines
// continuous in a wide shot and clean when sighting along the cue.
function baize(nap: ReturnType<typeof wool>) {
  return new ShaderMaterial({
    uniforms: { baizeTint: { value: clothColor }, map: { value: nap.map }, bedLight: { value: lightmap() } },
    vertexShader: /* glsl */ `
      varying vec2 vMapUv;
      varying vec3 toEye;
      void main() {
        vMapUv = uv;
        toEye = cameraPosition - position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D map, bedLight;
      uniform vec3 baizeTint;
      varying vec2 vMapUv;
      varying vec3 toEye;
      void main() {
        vec2 p = vMapUv * vec2(${2 * A / repeats}, ${2 * B / repeats});
        vec2 b = p - vec2(${BAULK}, 0.);
        float radius = length(b);
        vec2 d = vec2(abs(b.x), abs(radius - ${D_RADIUS}));
        vec2 px = max(fwidth(vec2(b.x, radius)), vec2(.0004));
        // Filter the short fibres a quarter mip earlier as they recede.
        float pile = texture2D(map, vMapUv, .25).g;
        // A second, skewed sample at a different scale breaks up the repeating
        // pattern of warp and weft. Both fields are filtered in cloth space.
        float flock = texture2D(map, mat2(.46, -.87, 1.74, .46) * vMapUv * .42).r;
        float tuft = 1.66 * (pile - .502) + .43 * (flock - .735);
        float width = .00117 + .00035 * tuft;
        px = sqrt(px * px + vec2(.00000484));
        vec2 lines = clamp((vec2(width) - d) / px + .5, vec2(0.), min(vec2(1.), 2. * width / px));
        float chalk = max(lines.x, lines.y * (1. - smoothstep(-px.x, px.x, b.x)));
        float deposit = clamp(.19 + .19 * tuft, .08, .28);
        vec3 dye = mix(baizeTint, vec3(.245, .295, .275), chalk * deposit);

        float axis = min(abs(p.x), min(abs(p.x - ${SPOTS[6].x}), abs(p.x - ${SPOTS[7].x})));
        float spot = min(length(vec2(axis, p.y)), length(vec2(b.x, min(abs(p.y), abs(abs(p.y) - ${D_RADIUS})))));
        float feather = max(.0004, .6 * fwidth(spot));
        // A chalked spot in the same pile as the baulk line, not a small
        // black dot which reads as an obstacle halfway along an aim.
        vec3 mark = mix(baizeTint, vec3(.30, .315, .24), clamp(.18 + .30 * tuft, .04, .30));
        dye = mix(mark, dye, smoothstep(.0058 - feather, .0058 + feather, spot));

        vec4 pool = texture2D(bedLight, p * vec2(.25, .5) + .5);
        // Low-angle backscatter follows the pile. Evaluate both flecks in
        // cloth space so the table stays still when the camera pans.
        vec3 v = normalize(toEye);
        float fuzz = pow(1. - max(v.y, 0.), 3.);
        // At the bottom of a low view the near pile projects beyond a
        // pixel. Let adjacent fibres soften one another in front of the tip.
        float textureContrast = mix(1.20, .75, smoothstep(2.1, 3.3, gl_FragCoord.w));
        float nap = clamp(1. + textureContrast * tuft, .38, 1.67);
        float sheen = fuzz * (.101 + .034 * abs(v.x)) + .035 * (flock - .735);
        vec3 lit = dye * nap * vec3(1.76, 2.255, 1.88) * (.975 + sheen);
        // Reflected room light softens the dye at the dim ends of the bed.
        vec3 colour = lit * pool.rgb + vec3(.0115, .0075, .0078) * pool.a;
        gl_FragColor = vec4(colour, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  })
}

export function bed(group: Group, materials: Stock, nap: ReturnType<typeof wool>) {
  const count = 48
  const holes = POCKETS.map(p => {
    const { start, end } = pocketArc(p)
    const rim = Array.from({ length: count }, (_, i) => radial(start + (end - start) * i / (count - 1)))
    const opening = rim.map(n => new Vector2(p.x + n.x * p.r, p.z + n.z * p.r))
    // Cloth turns down over the front chord. The rounded wall behind
    // it is a dark binding continuous with the pocket leather.
    const lip: Profile = [[-.005, -.012, .045], [-.004, -.005, .08], [-.002, -.001, .16], [0, 0, .24]]
    const well: Profile = [[-p.r, -.16, .08], [-.016, -.15, .11], [-.005, -.09, .23], [-.005, -.012, .51]]
    const arc = (end - start) * p.r
    const perimeter = arc + 2 * Math.sqrt(p.r ** 2 - p.shelf ** 2)
    function section(i: number, [d, y, light]: Profile[number]): Vertex {
      const q = offset(p, rim[i % count], p.r + d)
      // Reserve the chord's share of the circumference. A single
      // straight edge should carry as many cords per metre as the arc.
      const u = i === count ? 1 : i / (count - 1) * arc / perimeter
      return [q.x, y, q.z, u, y * 5, light]
    }
    materials.cloth.grid(1, lip.length - 1, (i, j) => section(i + count - 1, lip[j]))
    materials.lining.grid(count - 1, lip.length - 1, (i, j) => section(i, lip[j]))
    materials.lining.grid(count, well.length - 1, (i, j) => section(i, well[j]))
    return opening
  })
  // Triangulate each pocket locally. Slivers running between opposing jaws
  // can fall below raster precision when the player's eye is near the bed.
  const points: Vector2[] = [], faces: number[] = []
  // Leave slate behind the back leather, including the deeper middle wells.
  const apron = Math.max(...POCKETS.map(p => Math.abs(p.z) - B + p.r)) + .006
  const xs = [-A - apron, -A + .10, -.105, .105, A - .10, A + apron]
  const zs = [-B - apron, -B + .105, B - .105, B + apron]
  for (let i = 1; i < xs.length; i++) {
    for (let j = 1; j < zs.length; j++) {
      const x0 = xs[i - 1], x1 = xs[i], z0 = zs[j - 1], z1 = zs[j]
      const perimeter: Vector2[] = []
      const corners = [[x1, z1], [x0, z1], [x0, z0], [x1, z0]]
      corners.forEach(([x, z], side) => {
        if (Math.abs(x) <= A || Math.abs(z) <= B) {
          perimeter.push(new Vector2(x, z))
          return
        }
        for (let k = 0; k <= 12; k++) {
          const n = radial((side + k / 12) * Math.PI / 2)
          perimeter.push(new Vector2(x + (n.x - Math.sign(x)) * (apron - .021), z + (n.z - Math.sign(z)) * (apron - .021)))
        }
      })
      const hole = POCKETS.findIndex(p => p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1)
      const openings = hole < 0 ? [] : [holes[hole]]
      const index = points.length
      for (const [a, b, c] of ShapeUtils.triangulateShape(perimeter, openings)) {
        faces.push(index + a, index + c, index + b)
      }
      points.push(...perimeter, ...openings.flat())
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points.flatMap(p => [p.x, 0, p.y]), 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(points.flatMap(() => [0, 1, 0]), 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(points.flatMap(p => [p.x * repeats / (2 * A), p.y * repeats / (2 * B)]), 2))
  geometry.setIndex(faces)
  const cloth = new Mesh(geometry, baize(nap))
  cloth.name = 'Baize · 12 foot'
  cloth.receiveShadow = true
  group.add(cloth)
  const base = new Mesh(geometry, new MeshLambertMaterial({ color: 0x25160f, side: BackSide }))
  base.name = 'Bed support'
  base.position.y = -.058
  group.add(base)
}
