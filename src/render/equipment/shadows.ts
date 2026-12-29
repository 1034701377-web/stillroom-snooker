import * as THREE from 'three'
import { diffuserY, lamp, sampleLamp } from '../light.ts'
import { HALF_LENGTH, HALF_WIDTH } from '../../game/table.ts'
import { aperture } from './aperture.ts'

// Keep transparent shadows on the cloth when a ball runs into a pocket.
const bed = /* glsl */ `
  varying vec2 cloth;
  ${aperture}
  void clipToBed() {
    vec2 a = abs(cloth);
    if (a.x > ${HALF_LENGTH} || a.y > ${HALF_WIDTH}) discard;
    if (a.y > ${HALF_WIDTH - 0.06} && pocketDepth(a) > 0.) discard;
  }
`

export function ballShadows(spheres: THREE.InstancedMesh) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 cloth;
      varying vec2 local;
      flat out mat3 directions;
      flat out vec3 weights;
      varying float height;
      ${sampleLamp}
      void main() {
        vec4 centre = instanceMatrix[3];
        float r = length(instanceMatrix[0].xyz);
        height = centre.y / r;
        local = position.xz * min(1., .68 + .16 * max(0., height - 1.));
        cloth = centre.xz + local * r;
        sampleLamp(vec3(0., ${diffuserY}, 0.) - centre.xyz, directions, weights);
        clothWeights(directions, weights);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(cloth.x, 0.00028, cloth.y, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${bed}
      varying vec2 local;
      flat in mat3 directions;
      flat in vec3 weights;
      varying float height;
      void main() {
        clipToBed();
        // Separate narrow contact and broad cast shadows for jumping balls.
        float lift = max(height - 1.0, 0.0);
        float r2 = dot(local, local);
        float r = sqrt(r2);
        float core = .91 * exp(-6.9 * r2 - 3.8 * lift);
        float ambient = .52 * (1. - smoothstep(.19, 1.14, r)) * exp(-1.7 * lift);
        // Squared distance in ball radii from the centre to each ray
        // leaving this patch of bed. The blur grows as the ball lifts.
        vec3 along = max(vec3(-local.x, height, -local.y) * directions, 0.);
        vec3 gap = r2 + height * height - along * along;
        float blur = .56 + .4 * lift;
        float occluded = dot(weights, 1. - smoothstep(vec3(1. - blur), vec3(1. + blur), gap));
        float diffuse = .63 * occluded / (1. + lift * .35);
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

export function cueShadow(heights: THREE.Vector2, length: number, taper: [number, number][]) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { heights: { value: heights } },
    vertexShader: /* glsl */ `
      attribute float radius;
      uniform vec2 heights;
      varying vec2 cloth;
      varying vec2 local;
      ${sampleLamp}
      void main() {
        float t = position.z;
        vec4 world = modelMatrix * vec4(0., 0., t, 1.);
        float h = clamp(mix(heights.x, heights.y, t), 0., .35);
        float gap = ${diffuserY} - h;
        mat3 rays;
        vec3 weights;
        sampleLamp(vec3(-world.x, gap, -world.z), rays, weights);
        clothWeights(rays, weights);
        // Project the shaft from the luminous centre seen at this point.
        // The three panels are neighbours in a single continuous diffuser.
        mat3 slope = mat3(rays[0] / rays[0].y, rays[1] / rays[1].y, rays[2] / rays[2].y);
        vec2 mean = (slope * weights).xz;
        vec2 axis = modelMatrix[2].xz - (heights.y - heights.x) * mean;
        vec2 side = vec2(axis.y, -axis.x) * inversesqrt(max(1.e-8, dot(axis, axis)));
        // Only the spread perpendicular to the projected shaft softens
        // its edge. Include the width of the glass within each panel.
        float centre = dot(mean, side);
        vec3 spread = vec3(side.x, 0., side.y) * slope - centre;
        float variance = dot(weights, spread * spread) + ${lamp.halfWidth ** 2 / 3} / (gap * gap);
        float projected = radius * sqrt(1. + centre * centre) * ${diffuserY} / gap;
        float blur = sqrt(1.25 * projected * projected + 2. * h * h * variance);
        float shade = .76 * projected / blur;
        shade *= smoothstep(0., .015, t) * (1. - smoothstep(.965, 1., t));
        shade *= 1. - smoothstep(.12, .35, h);
        local = vec2(3. * position.x, shade);
        cloth = world.xz - h * mean + side * (local.x * blur);
        world.xz = cloth;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      ${bed}
      varying vec2 local;
      void main() {
        clipToBed();
        float shade = local.y * exp(-local.x * local.x);
        gl_FragColor = vec4(0.005, 0.022, 0.015, shade);
      }
    `
  })
  const geometry = new THREE.PlaneGeometry(2, 1, 1, 48).rotateX(-Math.PI / 2).translate(0, 0, .5)
  const pos = geometry.getAttribute('position')
  const radii = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    const at = pos.getZ(i) * length * 1000
    let j = 1
    while (j < taper.length - 1 && taper[j][1] < at) j++
    const [r0, start] = taper[j - 1], [r1, end] = taper[j]
    const mix = THREE.MathUtils.clamp((at - start) / (end - start), 0, 1)
    radii[i] = .001 * THREE.MathUtils.lerp(r0, r1, mix)
  }
  geometry.setAttribute('radius', new THREE.BufferAttribute(radii, 1))
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Cue shadow'
  mesh.frustumCulled = false
  return mesh
}
