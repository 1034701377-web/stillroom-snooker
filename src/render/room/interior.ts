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
    colour: number, finish: number, rotation = 0, sides = 14) {
    const g = new THREE.CylinderGeometry(r, b, h, sides)
    if (rotation) g.rotateX(rotation)
    add(g, x, y, z, colour, finish)
  }
  add(new THREE.PlaneGeometry(2 * plan.half, height), 0, height / 2, 0, 0, -2)
  box(0, .064, .016, plan.half * 2, .128, .032, dark, polished, .004)
  for (const s of [-1, 1]) {
    const x = s * plan.lamp
    box(x, lampY, .026, .12, .23, .045, 0x1c1714)
    turn(x, lampY, .126, .108, .108, .29, 0x36281f, .085, 0, 24)
    for (const t of [-1, 1]) {
      turn(x, lampY + t * .146, .126, .098, .098, .007, 0xe5ab68, -1, 0, 24)
    }
  }
  if (plan.name === 'window' || plan.name === 'bar') {
    // A recessed night window. Leave one narrow slit below the last slat.
    const bar = plan.name === 'bar'
    const w = bar ? 2.69 : 3.226, base = bar ? 1.177 : .863
    const count = bar ? 25 : 36, h = .052 * count + .024
    const mid = base + h / 2
    box(0, mid, .012, w, h, .022, 0x24303b, -1)
    for (const s of [-1, 1]) {
      box(s * (w / 2 + .041), mid, .083, .082, h + .128, .165, dark)
      box(0, mid + s * (h / 2 + .032), .081, w, .064, .162, dark)
    }
    if (!bar) box(0, base - .029, .123, w + .20, .054, .246, 0x30373e, polished, .008)
    box(0, base + .015, .026, w, .03, .004, 0x4b6473, -1)
    for (let i = 0; i < count; i++) {
      const y = base + .052 + i * .052
      add(new THREE.BoxGeometry(w, .006, .073).rotateX(.61), 0, y, .072, 0x1c2229, -1)
      box(0, y - .02, .103, w, .004, .004, 0x323e47, -1)
    }
    for (const x of [-.4, 0, .4]) box(x * w, mid, .109, .017, h, .007, 0x111519, -1)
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
    box(0, .514, .034, plan.half * 2, 1.028, .066, 0x38261e)
    for (let x = -3.85; x < 4; x += .7) box(x, .54, .08, .06, .95, .034, dark)
    box(0, .993, .115, plan.half * 2, .114, .23, dark)
    box(0, 1.073, .191, plan.half * 2, .07, .382, 0x462e21, polished, .009)
    box(0, 1.038, .175, plan.half * 2, .014, .35, 0x71513a)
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
        rgb += grain * .012;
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
