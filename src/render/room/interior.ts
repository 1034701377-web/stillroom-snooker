import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { height, paintWall, type Wall } from './paint.ts'

const walnut = 0x442d21, dark = 0x201610, gilt = 0xb18752, bronze = 0x79502d
const brass = .72, polished = .23, hide = .14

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
  const transform = new THREE.Matrix4()
  const p = new THREE.Vector3()
  function add(g: THREE.BufferGeometry, x: number, y: number, z: number, colour: number, finish = 0) {
    const { position, normal } = g.attributes
    const base = positions.length / 3
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i)
      p.set(p.x + x, p.y + y, p.z + z).applyMatrix4(transform)
      positions.push(p.x, p.y, p.z)
      p.fromBufferAttribute(normal, i).transformDirection(transform)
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
  function rim(x: number, y: number, z: number, w: number, h: number, t: number,
    colour: number, finish = polished) {
    for (const s of [-1, 1]) {
      box(x + s * (w + t) / 2, y, z, t, h, .026, colour, finish)
      box(x, y + s * (h + t) / 2, z, w + 2 * t, t, .026, colour, finish)
    }
  }

  function sconce(x: number) {
    const y = 1.94
    const horizontal = Math.PI / 2
    box(x, y - .043, .036, .115, .46, .064, dark, polished, .027)
    box(x, y - .043, .069, .095, .424, .017, bronze, brass, .014)
    turn(x, y - .206, .145, .024, .024, .215, gilt, brass, horizontal)
    turn(x, y - .245, .242, .026, .014, .117, gilt, brass)
    turn(x, y, .242, .076, .076, .321, 0xffe8b8, -1, 0, 24)
    for (const s of [-1, 1]) {
      turn(x, y + s * .17, .242, .087, .087, .024, bronze, brass, 0, 24)
      turn(x, y + s * .184, .242, .069, .069, .013, gilt, brass)
      turn(x, y + s * .145, .242, .078, .078, .022, 0xffca76, -1)
    }
    for (const angle of [0, Math.PI]) {
      turn(x + .077 * Math.cos(angle), y, .245, .004, .004, .334, bronze, brass, 0, 6)
    }
  }

  function cueStand(x: number) {
    box(x, 1.17, .09, 1.07, 1.79, .045, 0x221910)
    rim(x, 1.17, .122, 1.02, 1.75, .049, walnut)
    rim(x, 1.17, .134, .99, 1.72, .009, bronze, brass)
    for (const y of [.386, 1.576]) {
      box(x, y, .174, .996, .055, .158, 0x503023, polished, .012)
      box(x, y, .255, .956, .009, .006, gilt, brass)
    }
    for (let i = 0; i < 8; i++) {
      const u = x + (i - 3.5) * .114
      const z = .207
      turn(u, .634, z, .012, .017, .454, i % 3 ? 0x301c10 : 0x1a120b, polished, 0, 8)
      turn(u, .443, z, .0175, .0175, .017, gilt, brass)
      turn(u, .857, z, .013, .013, .029, bronze, brass)
      turn(u, 1.38, z, .0055, .012, 1.02, i % 2 ? 0x9f8054 : 0xb0946c, polished, 0, 8)
      turn(u, 1.889, z, .006, .006, .021, 0x597972, 0, 0, 8)
    }
  }

  function curtains() {
    const w = 4.08
    rim(0, 1.85, .047, w, 2.39, .07, dark)
    box(0, .653, .102, w + .26, .065, .204, walnut)
    for (let i = -4; i <= 4; i++) {
      const post = i % 2 === 0
      box(i * w / 8, 1.85, .053, post ? .059 : .024, 2.39, post ? .104 : .059, 0x161716)
    }
    for (const y of [1.53, 2.475, 2.91]) box(0, y, .044, w, .035, .07, 0x151715)
    box(0, 3.105, .166, 4.75, .117, .334, dark, polished, .015)
    box(0, 3.069, .337, 4.69, .013, .011, bronze, brass)
    for (const s of [-1, 1]) {
      const cloth = new THREE.PlaneGeometry(1, 1, 44, 16)
      const a = cloth.attributes.position
      for (let i = 0; i < a.count; i++) {
        const u = a.getX(i), t = a.getY(i) + .5
        const tuck = Math.exp(-((t - .35) ** 2) * 24)
        const width = .71 - tuck * .29
        const fold = Math.cos(u * 31.42 + .63 * Math.sin(t * 4.6))
        a.setXYZ(i, s * (2.326 - width / 2) + u * width, .038 + t * 3.026 + .014 * fold,
          .208 + (.093 - .063 * tuck) * fold + .05 * (1 - t))
      }
      cloth.computeVertexNormals()
      add(cloth, 0, 0, 0, 0x21312e, .06)
      box(s * 2.115, 1.095, .298, .456, .049, .018, 0x776142, polished, .008)
    }
  }

  function doors() {
    box(0, 1.245, .097, 2.28, 2.49, .067, dark)
    rim(0, 1.22, .117, 2.245, 2.50, .112, walnut)
    box(0, 2.61, .111, 2.596, .069, .21, walnut)
    for (const s of [-1, 1]) {
      box(s * .557, 1.216, .143, 1.095, 2.422, .032, 0x483022)
      for (const [y, h] of [[.525, .765], [1.702, 1.22]]) {
        box(s * .557, y, .161, .808, h, .019, 0x312015)
        rim(s * .557, y, .183, .812, h, .033, 0x553827)
      }
      box(s * .116, 1.086, .192, .068, .405, .044, bronze, brass, .017)
      for (const y of [.992, 1.184]) turn(s * .116, y, .238, .017, .017, .1, gilt, brass, Math.PI / 2)
      turn(s * .116, 1.089, .288, .014, .014, .234, gilt, brass)
    }
  }

  // Rolled arms, a diamond-buttoned leather back, separate seat cushions and turned feet.
  function seat(x: number, width: number, angle: number) {
    transform.makeRotationY(angle).setPosition(x, 0, .12 + .49 * Math.abs(angle))
    const leather = 0x53291e
    const inside = width - .4
    for (const s of [-1, 1]) {
      const side = s * (width / 2 - .114)
      for (const z of [.093, .713]) turn(side, .084, z, .057, .031, .168, dark, polished)
      box(side, .387, .411, .208, .5, .828, 0x462119, hide, .057)
      turn(side, .671, .401, .135, .135, .848, leather, hide, Math.PI / 2, 28)
      turn(side, .671, .833, .117, .126, .023, 0x613426, hide, Math.PI / 2, 20)
      turn(side, .671, .85, .102, .115, .014, 0x462417, hide, Math.PI / 2, 20)
    }
    box(0, .229, .419, width - .158, .17, .802, 0x442116, hide, .043)
    box(0, .592, .112, width, .684, .229, 0x47231a, hide, .064)
    box(0, .858, .163, width, .153, .218, leather, hide, .075)
    const count = Math.round(inside / .202)
    const back = new THREE.PlaneGeometry(inside, .39, count * 8, 24)
    const a = back.attributes.position
    for (let i = 0; i < a.count; i++) {
      const u = (a.getX(i) / inside + .5) * count
      const v = (a.getY(i) / .39 + .5) * 3
      const d = Math.abs(Math.sin((u + v) * Math.PI / 2) * Math.sin((u - v) * Math.PI / 2))
      a.setZ(i, .044 * d ** .43 - .044 * a.getY(i))
    }
    back.computeVertexNormals()
    add(back, 0, .641, .245, leather, hide)
    const cushions = Math.round(inside / .699)
    for (let i = 0; i < cushions; i++) {
      const u = ((i + .5) / cushions - .5) * inside
      box(u, .398, .544, inside / cushions - .007, .168, .592, 0x633326, hide, .052)
      box(u, .438, .839, inside / cushions - .095, .008, .007, 0x381e19)
    }
    transform.identity()
  }

  function sideTable(x: number) {
    const z = .608
    turn(x, .033, z, .149, .18, .051, dark, polished)
    turn(x, .286, z, .023, .048, .476, bronze, brass)
    turn(x, .52, z, .117, .023, .094, walnut, polished)
    turn(x, .576, z, .295, .297, .052, 0x573726, polished, 0, 30)
    turn(x, .578, z, .299, .299, .012, gilt, brass, 0, 30)
    box(x, .623, z, .17, .037, .23, 0x39261b)
    box(x, .626, z + .003, .165, .022, .231, 0x947655)
  }

  add(new THREE.PlaneGeometry(plan.half * 2, height), 0, height / 2, 0, 0xffffff, -2)
  for (const [y, h, d, colour] of [
    [.089, .178, .057, dark], [.17, .028, .073, walnut], [1.006, .075, .046, walnut],
    [1.066, .046, .081, dark], [1.092, .013, .087, bronze], [1.118, .034, .099, walnut],
    [3.202, .048, .052, dark], [3.28, .108, .086, 0x16201f], [3.37, .088, .132, 0x111918],
  ]) {
    if (plan.name === 'window' && y > .6 && y < 3) {
      for (const s of [-1, 1]) box(s * (plan.half + 2.05) / 2, y, d / 2, plan.half - 2.05, h, d, colour)
    } else box(0, y, d / 2, 2 * plan.half, h, d, colour, colour === bronze ? brass : polished)
  }
  for (const s of [-1, 1]) sconce(s * plan.lamp)
  for (const [x, y, w, h] of plan.pictures) {
    rim(x, y, .036, w - .008, h - .008, .016, gilt, brass)
    rim(x, y, .029, w + .024, h + .024, .044, dark)
    rim(x, y, .051, w + .082, h + .082, .018, bronze, brass)
  }
  switch (plan.name) {
    case 'gallery':
      cueStand(-3.08)
      seat(0, 2.61, 0)
      sideTable(-1.73)
      sideTable(1.73)
      break
    case 'window':
      curtains()
      for (const s of [-1, 1]) seat(s * 3.82, 1.06, -s * .32)
      break
    case 'entry':
      doors()
      break
    case 'salon':
      for (const s of [-1, 1]) seat(s * 1.09, 1.06, -s * .23)
      sideTable(0)
      break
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
      varying vec3 point, view, face;
      void main() {
        vec3 eye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);
        // A high oblique view can see the near wall. Only cut away solid props
        // when the eye actually crosses their depth, or leaves the room.
        float clearance = eye.y < 1. ? 1.16 : (eye.y < 3.55 ? .37 : 0.);
        bool cut = eye.z < 0. || (finish.w > -1.5 && eye.z < clearance);
        gl_Position = cut ? vec4(2.,2.,2.,1.) :
          projectionMatrix * modelViewMatrix * vec4(position, 1.);
        painted = vec3(position.xy / dimensions.xy + vec2(.5,0.), finish.w);
        colour = finish.rgb;
        point = position;
        view = eye - position;
        face = normal;
        if (finish.w >= 0.) {
          vec3 V = normalize(view);
          vec3 K = normalize(vec3(-position.x, 2.34-position.y, 3.7));
          vec3 L = vec3(sign(position.x)*dimensions.z, 1.94, .24) - position;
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
      varying vec3 point, view, face;
      void main() {
        vec2 p = point.xy + point.z * vec2(.34,.75);
        float grain = texture2D(patina, p * .66).r - .5;
        vec3 rgb = painted.z < -1.5 ? texture2D(backdrop, painted.xy).rgb * .88 : colour;
        if (painted.z > -.1 && painted.z < .2) {
          // Broad, broken highlights from the overhead softbox on the leather.
          vec3 R = reflect(-normalize(view), normalize(face));
          vec3 axis = normalize(vec3(-point.x, 2.24-point.y, 3.83-point.z));
          float highlight = pow(max(0.,dot(R,axis)), 29.);
          float sky = smoothstep(.42,1.,R.y);
          rgb += vec3(1.,.79,.61) * (highlight * .103 + .03*sky) * (1.+grain*.37);
        } else if (painted.z > .2 && painted.z < .3) {
          rgb *= .93 + texture2D(patina, p * vec2(.099,1.)).r * .14;
        } else if (painted.z < -.8 && painted.z > -1.5) {
          rgb *= 1. - vec3(.046,.144,.271) * abs(face.x);
        }
        rgb += grain * .032;
        // Above the ceiling line the cornice recedes into the scene background.
        float above = smoothstep(3.48, 4.17, view.y + point.y);
        float start = mix(.77, 2.68, smoothstep(.05, 1.68, view.z + point.z));
        rgb = mix(rgb, vec3(15.,18.,17.) / 255., above * smoothstep(start,3.49,point.y));
        gl_FragColor = sRGBTransferEOTF(vec4(rgb,1.));
        #include <colorspace_fragment>
      }`,
  })
  return new THREE.Mesh(geometry, material)
}
