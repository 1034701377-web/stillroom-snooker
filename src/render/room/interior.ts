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
    box(x, lampY, .026, .085, .21, .045, 0x1c1714)
    turn(x, lampY, .096, .079, .079, .256, 0x261f1b, .16, 0, 24)
    for (const t of [-1, 1]) {
      turn(x, lampY + t * .129, .096, .073, .073, .006, 0xffb567, -1, 0, 24)
    }
  }
  if (plan.name === 'window') {
    // Deep black reveal, recessed glass, and the cool leading edges of
    // tilted aluminium slats. Only the sill catches the full sky.
    box(0, 1.82, .012, 3.26, 1.91, .022, 0x324658, -1)
    for (const s of [-1, 1]) {
      box(s * 1.649, 1.82, .083, .075, 1.96, .165, dark)
      box(0, 1.82 + s * .97, .081, 3.372, .064, .162, dark)
    }
    box(0, .834, .123, 3.43, .054, .246, 0x30373e, polished, .008)
    box(0, .863, .143, 3.23, .005, .192, 0x435968, -1)
    for (let i = 0; i < 36; i++) {
      const y = .903 + i * .052
      add(new THREE.BoxGeometry(3.226, .006, .073).rotateX(.61), 0, y, .072, 0x1c232b, -1)
      box(0, y - .02, .103, 3.226, .004, .004, 0x384a59, -1)
    }
    for (const x of [-1.28, 0, 1.28]) box(x, 1.82, .109, .017, 1.89, .007, 0x111519, -1)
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
    box(0, 1.066, .191, 3.2, .059, .382, 0x513323, polished, .009)
    box(0, .986, .115, 3.12, .114, .23, dark)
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
          float diffuse = .253 + .306 * max(0., dot(normal, K)) + .167 * normal.y;
          colour *= diffuse + tint * light * (.47+.62*max(0.,dot(normal,L)));
          float shine = pow(max(0.,dot(normal,normalize(K+V))), 36.);
          float glint = pow(max(0.,dot(normal,normalize(L+V))), 12.);
          colour += finish.w * (vec3(1.,.87,.68) * shine*.28 + tint * light * glint*.7);
          colour *= .68+.32*smoothstep(0.,.42,position.y);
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
        rgb += grain * .016;
        // Above the ceiling line the cornice recedes into the scene background.
        float above = smoothstep(3.48, 4.17, view.y + point.y);
        float start = mix(.77, 2.68, smoothstep(.05, 1.68, view.z + point.z));
        rgb = mix(rgb, vec3(15.,18.,17.) / 255., above * smoothstep(start,3.49,point.y));
        gl_FragColor = sRGBTransferEOTF(vec4(rgb,1.));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  return new THREE.Mesh(geometry, material)
}
