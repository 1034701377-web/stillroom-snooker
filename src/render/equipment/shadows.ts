import * as THREE from 'three'
import { keyHeight } from '../table/bed.ts'
import { HALF_LENGTH, HALF_WIDTH, POCKETS, type Pocket } from '../../game/table.ts'

function overHole(p: Pocket) {
  return `{
    vec2 offset = a - vec2(${p.x.toFixed(7)}, ${p.z.toFixed(7)});
    if (dot(offset, offset) < ${p.r ** 2} &&
        dot(offset, vec2(${p.nx.toFixed(8)}, ${p.nz.toFixed(8)})) > -${p.shelf}) discard;
  }`
}

// Keep transparent shadows on the cloth when a ball runs into a pocket.
const bed = /* glsl */ `
  varying vec2 cloth;
  void clipToBed() {
    vec2 a = abs(cloth);
    if (a.x > ${HALF_LENGTH} || a.y > ${HALF_WIDTH}) discard;
    if (a.y > ${HALF_WIDTH - 0.06}) {
      ${overHole(POCKETS[5])}
      ${overHole(POCKETS[4])}
    }
  }
`

export function ballShadows(spheres: THREE.InstancedMesh) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 cloth;
      varying vec2 local;
      varying vec2 shift;
      varying float height;
      void main() {
        vec4 centre = instanceMatrix[3];
        float r = length(instanceMatrix[0].xyz);
        height = centre.y / r;
        local = position.xz;
        cloth = centre.xz + local * r;
        shift = centre.xz * height / max(${keyHeight} - centre.y, 0.5);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(cloth.x, 0.00028, cloth.y, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${bed}
      varying vec2 local;
      varying vec2 shift;
      varying float height;
      void main() {
        clipToBed();
        // Separate narrow contact and broad cast shadows for jumping balls.
        float lift = max(height - 1.0, 0.0);
        float r2 = dot(local, local);
        float r = sqrt(r2);
        float core = .91 * exp(-6.9 * r2 - 3.8 * lift);
        float ambient = .52 * (1. - smoothstep(.19, 1.14, r)) * exp(-1.7 * lift);
        vec2 penumbra = (local - shift * vec2(.81,1.36)) * vec2(.76, 1.);
        float castRadius = length(penumbra) / (1. + lift * .38);
        float diffuse = .38 * (1. - smoothstep(.36, 1.64, castRadius)) / (1. + lift * .6);
        float shade = 1. - (1. - core) * (1. - ambient) * (1. - diffuse);
        shade *= smoothstep(-0.15, 0.75, height) * (1.0 - smoothstep(14., 25., r2));
        gl_FragColor = vec4(0.0, 0.0, 0.0, shade);
      }
    `
  })
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2), material, spheres.count)
  mesh.instanceMatrix = spheres.instanceMatrix
  mesh.name = 'Contact shadows'
  return mesh
}

export function cueShadow(heights: THREE.Vector2) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { heights: { value: heights } },
    vertexShader: /* glsl */ `
      varying vec2 cloth;
      varying vec2 local;
      void main() {
        local = position.xz;
        vec4 world = modelMatrix * vec4(position, 1.0);
        cloth = world.xz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      ${bed}
      uniform vec2 heights;
      varying vec2 local;
      void main() {
        clipToBed();
        float y = mix(heights.x, heights.y, local.y);
        float r = mix(0.0046, 0.0145, local.y);
        float d = local.x / (r + 0.36 * y);
        float shade = 0.58 * exp(-d*d) * r / (r + 0.22 * y);
        shade *= smoothstep(0.0, 0.015, local.y) * (1.0 - smoothstep(0.965, 1.0, local.y));
        shade *= 1.0 - smoothstep(0.12, 0.35, y);
        gl_FragColor = vec4(0.005, 0.022, 0.015, shade);
      }
    `
  })
  const geometry = new THREE.PlaneGeometry(0.32, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Cue shadow'
  return mesh
}
