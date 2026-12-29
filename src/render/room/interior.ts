import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { height, lampY, paintWall, type Wall } from './paint.ts'

const dark = 0x211e1c, polished = .23, fabric = .08

// Fine surface irregularities fade through mipmaps as the camera pulls back.
function grain() {
  let seed = 238
  const pixels = new Uint8Array(256 * 256)
  for (let i = 0; i < pixels.length; i++) pixels[i] = (seed = Math.imul(1664525, seed) + 1013904223) >>> 24
  const map = new THREE.DataTexture(pixels, 256, 256, THREE.RedFormat)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipMapLinearFilter
  map.generateMipmaps = map.needsUpdate = true
  return map
}
const patina = grain()

// Each wall and all its furniture share one static mesh. The painted backdrop uses
// the same coordinates as the carpentry. Nothing in the room casts dynamic shadows.
export function interior(plan: Wall) {
  const positions: number[] = [], normals: number[] = [], finishes: number[] = [], triangles: number[] = []
  const p = new THREE.Vector3()
  function add(g: THREE.BufferGeometry, x: number, y: number, z: number, colour: number, finish = 0) {
    const { position, normal } = g.attributes
    const base = positions.length / 3
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i)
      p.set(p.x + x, p.y + y, p.z + z)
      positions.push(p.x, p.y, p.z)
      p.fromBufferAttribute(normal, i)
      normals.push(p.x, p.y, p.z)
      finishes.push((colour >> 16) / 255, ((colour >> 8) & 255) / 255, (colour & 255) / 255, finish)
    }
    if (g.index) {
      for (const i of g.index.array) triangles.push(base + i)
    } else {
      for (let i = 0; i < position.count; i++) triangles.push(base + i)
    }
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number,
    colour: number, finish = polished, rounding = 0) {
    const g = rounding ? new RoundedBoxGeometry(w, h, d, 1, rounding)
      : new THREE.BoxGeometry(w, h, d, Math.ceil(w * 2.5), Math.ceil(h * 2.5), 1)
    add(g, x, y, z, colour, finish)
  }
  function turn(x: number, y: number, z: number, r: number, b: number, h: number,
    colour: number, finish: number, ...options: [] | [rotation: number, sides: number]) {
    const [rotation = 0, sides = 14] = options
    const g = new THREE.CylinderGeometry(r, b, h, sides)
    if (rotation) g.rotateX(rotation)
    add(g, x, y, z, colour, finish)
  }
  const width = plan.half * 2
  box(0, .064, .016, width, .128, .032, dark, polished, .004)
  box(0, height - .144, .052, width, .12, .104, 0x28211f)
  box(0, height - .218, .028, width, .027, .056, 0x523c2c)
  if (plan.name !== 'bar') {
    const run = 2 * (plan.lamp + .65)
    box(0, .47, .025, run, .83, .05, 0x30241e)
    box(0, .88, .052, run, .057, .105, 0x47332b, polished, .007)
    box(0, .84, .055, run, .009, .089, 0x795735)
    for (let x = -.5 * run + .22; x < run / 2; x += .68) box(x, .47, .058, .029, .73, .024, dark)
  }
  for (const s of [-1, 1]) {
    const x = s * plan.lamp
    box(x, lampY, .026, .115, .354, .04, 0x271f1b, polished, .006)
    turn(x, lampY, .086, .022, .022, .105, 0x967050, .35, Math.PI / 2, 14)
    turn(x, lampY, .13, .063, .063, .238, 0x3a302b, .24, 0, 28)
    for (const t of [-1, 1]) {
      turn(x, lampY + t * .142, .13, .058, .058, .047, 0xe0a166, -1, 0, 28)
      turn(x, lampY + t * .165, .13, .064, .064, .009, 0x825938, .28, 0, 28)
      turn(x, lampY + t * .109, .13, .064, .064, .011, 0x9a784b, .28, 0, 28)
    }
    // Recessed, vertically fluted oak returns at the corners.
    const span = plan.half - plan.lamp - .65
    const centre = plan.half - span * .5
    box(s * centre, 1.71, .035, span, 3.26, .068, 0x161314)
    for (let u = .05; u < span; u += .078) {
      box(s * (plan.half - u), 1.71, .078, .048, 3.26, .055, 0x3a2921)
    }
    box(s * (centre - span / 2), 1.71, .09, .022, 3.26, .061, 0x593f2f)
  }
  if (plan.name === 'window') {
    // A recessed night window. Leave one narrow slit below the last slat.
    const w = 3.62, base = .958
    const count = 35, h = .052 * count + .024
    const mid = base + h / 2
    box(0, mid, .012, w, h, .022, 0x252933, -1)
    for (const s of [-1, 1]) {
      box(s * (w / 2 + .041), mid, .083, .082, h + .128, .165, dark)
      box(0, mid + s * (h / 2 + .032), .081, w, .064, .162, dark)
    }
    box(0, base - .029, .123, w + .20, .054, .246, 0x303034, polished, .008)
    box(0, base + .015, .026, w, .03, .004, 0x625a63, -1)
    for (let i = 0; i < count; i++) {
      const y = base + .052 + i * .052
      add(new THREE.BoxGeometry(w, .006, .073).rotateX(.61), 0, y, .072, 0x1a1a20, -1)
      box(0, y - .02, .103, w, .004, .004, 0x322f37, -1)
    }
    for (const x of [-.4, 0, .4]) box(x * w, mid, .109, .017, h, .007, 0x111519, -1)
  }
  if (plan.name === 'end') {
    // Two sets of three ash cues resting in brass clips, their tips just
    // above the upper rail. Leave the centre of the sight line quiet.
    for (const s of [-1, 1]) {
      const x = .87 * s
      box(x, 1.45, .06, .52, 1.92, .09, 0x271f1c)
      box(x, 1.45, .113, .445, 1.85, .024, 0x151417)
      for (const y of [.57, 1.84]) box(x, y, .146, .47, .043, .13, 0x6d523b, polished, .004)
      for (const d of [-.135, 0, .135]) {
        turn(x + d, .874, .18, .011, .016, .57, 0x191719, .3)
        turn(x + d, 1.592, .18, .005, .011, .87, d ? 0xa78864 : 0x80614a, .17)
        turn(x + d, 1.16, .18, .012, .012, .021, 0x946d3f, .32)
        turn(x + d, 1.85, .18, .013, .013, .03, 0x825838, .34)
      }
    }
  }
  if (plan.name === 'bench') {
    box(0, .121, .46, 2.84, .21, .71, dark)
    box(0, .26, .48, 3.08, .17, .86, 0x2b2a29, fabric, .041)
    for (const s of [-1, 1]) box(s * 1.445, .445, .477, .198, .52, .867, 0x373636, fabric, .05)
    for (const x of [-.898, 0, .898]) {
      box(x, .405, .552, .892, .156, .723, 0x434140, fabric, .056)
      add(new RoundedBoxGeometry(.89, .616, .22, 2, .061).rotateX(-.123), x, .634, .222, 0x393838, fabric)
    }
  }
  if (plan.name === 'bar') {
    for (const s of [-1, 1]) {
      box(s * 1.298, 1.774, .038, .046, 1.12, .077, 0x1d1917)
      box(s * 1.274, 1.774, .032, .009, 1.039, .061, 0x916d43)
      box(0, 1.774 + s * .539, .038, 2.57, .046, .077, 0x1d1917)
      box(0, 1.774 + s * .516, .032, 2.55, .008, .061, 0x916d43)
    }
    box(0, 2.423, .078, .93, .033, .153, 0x60503d, polished, .008)
    box(0, 2.405, .103, .875, .005, .073, 0xae8153, -1)
    box(0, .504, .078, width, 1.008, .15, 0x2f211c)
    for (let x = -3.92; x < 4; x += .56) box(x, .507, .163, .031, .94, .024, dark)
    box(0, .96, .167, width, .103, .204, dark)
    box(0, 1.044, .209, width, .069, .418, 0x492f23, polished, .009)
    box(0, 1.006, .19, width, .012, .39, 0x84613c)
    // A water carafe and two tumblers at the end of the counter.
    box(-1.68, 1.085, .215, .56, .013, .296, 0x211b19, .28, .005)
    const flask = -1.813
    turn(flask, 1.181, .23, .06, .064, .18, 0x262124, .45, 0, 24)
    turn(flask, 1.297, .23, .023, .06, .052, 0x302927, .45, 0, 24)
    turn(flask, 1.353, .23, .025, .023, .06, 0x2a2624, .34, 0, 24)
    turn(flask, 1.383, .23, .027, .027, .009, 0x876e52, .34, 0, 24)
    for (const [x, z] of [[-1.62, .19], [-1.508, .265]]) {
      turn(x, 1.142, z, .043, .039, .10, 0x362e27, .34, 0, 18)
      turn(x, 1.192, z, .044, .043, .004, 0x917a58, .36, 0, 18)
      turn(x, 1.097, z, .041, .04, .01, 0x514333, .35, 0, 18)
    }
    for (const x of [-.84, 0, .84]) {
      turn(x, .73, .53, .181, .191, .079, 0x423630, fabric, 0, 32)
      turn(x, .682, .53, .187, .17, .026, dark, .24, 0, 32)
      for (const s of [-1, 1]) {
        for (const t of [-1, 1]) box(x + s * .111, .34, .53 + t * .111, .029, .68, .029, dark)
        box(x + s * .111, .26, .53, .018, .023, .223, 0x332922)
        box(x, .26, .53 + s * .111, .223, .023, .018, 0x634932)
      }
    }
  }

  // Furniture is opaque. Submit the backdrop last so the depth test
  // can skip wall shading behind the windows, panelling and benches.
  add(new THREE.PlaneGeometry(width, height), 0, height / 2, 0, 0, -2)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('finish', new THREE.Float32BufferAttribute(finishes, 4))
  geometry.setIndex(triangles)
  const map = new THREE.CanvasTexture(paintWall(plan))
  map.anisotropy = 4
  const material = new THREE.ShaderMaterial({
    uniforms: {
      backdrop: { value: map },
      patina: { value: patina },
      dimensions: { value: new THREE.Vector3(plan.half * 2, height, plan.lamp) },
    },
    vertexShader: `
      attribute vec4 finish;
      uniform vec3 dimensions;
      varying vec3 colour;
      varying vec3 painted;
      varying vec3 point, view;
      void main() {
        vec3 eye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);
        // A high oblique view can see the near wall. Only cut away solid props
        // when the eye actually crosses their depth, or leaves the room.
        float clearance = eye.y < 1. ? .94 : (eye.y < 3.55 ? .39 : 0.);
        bool cut = eye.z < 0. || (finish.w > -1.5 && eye.z < clearance);
        gl_Position = cut ? vec4(2.,2.,2.,1.) :
          projectionMatrix * modelViewMatrix * vec4(position, 1.);
        painted = vec3(position.xy / dimensions.xy + vec2(.5,0.), finish.w);
        colour = finish.rgb;
        point = position;
        view = eye - position;
        if (finish.w >= 0.) {
          vec3 V = normalize(view);
          vec3 K = normalize(vec3(-position.x, 2.34-position.y, 3.7));
          vec3 L = vec3(sign(position.x)*dimensions.z, ${lampY}, .24) - position;
          float light = 1. / (1. + 2.65 * dot(L,L));
          L = normalize(L);
          vec3 tint = vec3(1., .73, .4);
          float diffuse = .41 + .317 * max(0., dot(normal, K)) + .167 * normal.y;
          colour *= diffuse + tint * light * (.47+.62*max(0.,dot(normal,L)));
          float shine = pow(max(0.,dot(normal,normalize(K+V))), 36.);
          float glint = pow(max(0.,dot(normal,normalize(L+V))), 12.);
          colour += finish.w * (vec3(1.,.87,.68) * shine*.28 + tint * light * glint*.7);
          colour *= .76+.24*smoothstep(0.,.42,position.y);
          colour *= 1.-.68*smoothstep(2.65,3.45,position.y);
        }
      }`,
    fragmentShader: `
      uniform sampler2D backdrop;
      uniform sampler2D patina;
      varying vec3 colour;
      varying vec3 painted;
      varying vec3 point, view;
      void main() {
        vec2 p = point.xy + point.z * vec2(.34,.75);
        float grain = texture2D(patina, p * .66).r - .5;
        vec3 rgb = painted.z < -1.5 ? texture2D(backdrop, painted.xy).rgb : colour;
        if (painted.z > -.1 && painted.z < .2) {
          float weave = texture2D(patina, point.xy * vec2(1.1, 2.4) + point.z).r;
          rgb *= .89 + .21 * weave;
        } else if (painted.z > .2 && painted.z < .3) {
          rgb *= .93 + texture2D(patina, p * vec2(.099,1.)).r * .14;
        }
        if (painted.z < -1.5) rgb *= vec3(1.03, 1.012, .994);
        rgb *= 1. - .39 * smoothstep(2.25, 3.5, point.y)
                 - .20 * smoothstep(.28, .50, abs(painted.x - .5));
        // Keep the sconce openings luminous as the room falls away.
        rgb *= mix(.816, 1., smoothstep(.48, .95, max(max(rgb.r,rgb.g),rgb.b)));
        rgb += grain * .009;
        // Above the ceiling line the cornice recedes into the scene background.
        float above = smoothstep(3.48, 4.17, view.y + point.y);
        float start = mix(.77, 2.68, smoothstep(.05, 1.68, view.z + point.z));
        rgb = mix(rgb, vec3(36.,27.,23.) / 255., above * smoothstep(start,3.49,point.y));
        gl_FragColor = sRGBTransferEOTF(vec4(rgb,1.));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  return new THREE.Mesh(geometry, material)
}
