import {
  BackSide, BufferGeometry, Color, LinearSRGBColorSpace, DataTexture, LinearFilter, Float32BufferAttribute, Mesh,
  MeshLambertMaterial, MeshStandardMaterial, ShapeUtils, Vector2
} from 'three'
import type { Group } from 'three'
import { BAULK, D_RADIUS, HALF_LENGTH as A, HALF_WIDTH as B, POCKETS, SPOTS } from '../../game/table.ts'
import { offset, radial, TAU } from './stock.ts'
import type { Profile, Stock, wool } from './stock.ts'

export const clothColor = new Color().setRGB(.008, .070, .015, LinearSRGBColorSpace)
export const keyHeight = 2.72

// Bake the broad pool and the narrow return under the rubber independently.
// RGB stores linear irradiance, alpha the visible fraction of the diffuser.
function lightmap() {
  const w = 768, h = 384
  const texels = new Uint8Array(w * h * 4)
  const corner = POCKETS[2], side = POCKETS[1]
  for (let j = 0, k = 0; j < h; j++) {
    const z = Math.abs((j + .5) / h * 2 - 1)
    for (let i = 0; i < w; i++) {
      const x = Math.abs((i + .5) / w * 4 - 2)
      const rail = Math.max(0, Math.min(A - x, B - z))
      const lip = Math.max(0, Math.min(Math.hypot(x - corner.x, z + corner.z) - corner.r,
        Math.hypot(x, z + side.z) - side.r))
      const shade = (1 - .72 * Math.exp(-rail * 61)) * (1 - .85 * Math.exp(-lip * 53))
      // A horizontal emitter and receiver each contribute a cosine.
      // h² cos²(theta) / distance² is 1 at the blue and .49 at either end.
      const cos2 = keyHeight ** 2 / (keyHeight ** 2 + x * x + z * z)
      // Compensate the ACES toe in this exposure range so the rendered
      // linear luminance still halves before the overhang shadow begins.
      const pool = (cos2 * cos2) ** .78 * shade * (1 - .14 * Math.exp(-15 * rail) - .15 * Math.exp(-18 * lip))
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
  const material = new MeshStandardMaterial({ color: clothColor, ...nap })
  const illumination = lightmap()
  material.onBeforeCompile = shader => {
    shader.uniforms.bedLight = { value: illumination }
    shader.fragmentShader = 'uniform sampler2D bedLight;\n' + shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
      vec2 p = vMapUv * vec2(${2 * A / 30}, ${2 * B / 30});
      vec2 b = p - vec2(${BAULK}, 0.);
      float radius = length(b);
      vec2 d = vec2(abs(b.x), abs(radius - ${D_RADIUS}));
      vec2 px = max(fwidth(vec2(b.x, radius)), vec2(.0004));
      float pile = texture2D(map, vMapUv).r;
      float tuft = pile - .78;
      float width = .00107;
      px = sqrt(px * px + vec2(.00000144));
      vec2 lines = clamp((vec2(width) - d) / px + .5, vec2(0.), min(vec2(1.), 2. * width / px));
      float chalk = max(lines.x, lines.y * (1. - smoothstep(-px.x, px.x, b.x)));
      float deposit = clamp(.41 + .28 * tuft, .38, .44);
      vec3 dye = mix(diffuseColor.rgb, vec3(.36, .48, .31), chalk * deposit);

      float axis = min(abs(p.x), min(abs(p.x - ${SPOTS[6].x}), abs(p.x - ${SPOTS[7].x})));
      float spot = min(length(vec2(axis, p.y)), length(vec2(b.x, min(abs(p.y), abs(abs(p.y) - ${D_RADIUS})))));
      float feather = max(.0004, .6 * fwidth(spot));
      dye = mix(vec3(.006, .026, .016), dye, smoothstep(.0058 - feather, .0058 + feather, spot));

      vec4 pool = texture2D(bedLight, p * vec2(.25, .5) + .5);
      diffuseColor.rgb = dye * (1. + .46 * tuft);
    `).replace('#include <opaque_fragment>', `
      // Undo the punctual light's cos³ on the flat bed before applying the
      // baked pool. Retain local slope variation and attenuate room spill.
      float invCos = sqrt(1. + dot(p,p) / ${keyHeight ** 2});
      vec3 lit = reflectedLight.directDiffuse * invCos * invCos * invCos + reflectedLight.indirectDiffuse;
      outgoingLight = lit * pool.rgb + .30 * totalSpecular * pool.a;
      #include <opaque_fragment>
    `)
  }
  return material
}

export function bed(group: Group, materials: Stock, nap: ReturnType<typeof wool>) {
  const count = 48
  const holes = POCKETS.map(p => {
    const opening: Vector2[] = []
    for (let i = 0; i < count; i++) {
      const a = offset(p, radial(i * TAU / count), p.r)
      opening.push(new Vector2(a.x, a.z))
    }
    const lip: Profile = [[-.005, -.012, .08], [-.004, -.005, .19], [-.002, -.001, .38], [0, 0, .53]]
    const well: Profile = [[-p.r, -.16, .08], [-.016, -.15, .11], [-.005, -.09, .23], [-.005, -.012, .51]]
    for (const [profile, surface] of [[lip, materials.cloth], [well, materials.lining]] as const) {
      surface.grid(count, profile.length - 1, (i, j) => {
        const [d, y, light] = profile[j]
        const q = offset(p, radial(i * TAU / count), p.r + d)
        return [q.x, y, q.z, i / count, y * 5, light]
      })
    }
    return opening
  })
  // Triangulate each pocket locally. Slivers running between opposing jaws
  // can fall below raster precision when the player's eye is near the bed.
  const points: Vector2[] = [], faces: number[] = []
  const xs = [-A - .096, -A + .10, -.105, .105, A - .10, A + .096]
  const zs = [-B - .096, -B + .105, B - .105, B + .096]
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
          perimeter.push(new Vector2(x + (n.x - Math.sign(x)) * .075, z + (n.z - Math.sign(z)) * .075))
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
  geometry.setAttribute('uv', new Float32BufferAttribute(points.flatMap(p => [p.x * 15 / A, p.y * 15 / B]), 2))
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
