import * as THREE from 'three'
import { TIP_OFFSET } from '../../game/table.ts'
import type { Ball, Shot } from '../../game/types.ts'
import { cueShadow } from './shadows.ts'

const length = 1.455
const tipCurve = 0.0095

function timber() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.32 })
  material.onBeforeCompile = shader => {
    shader.vertexShader = `varying vec3 wood;
      ${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nwood = position;')}`
    shader.fragmentShader = 'varying vec3 wood;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `
        float t = wood.y;
        vec2 radial = normalize(wood.xz);
        // Oblique growth rings intersecting a taper give ash its chevrons.
        float growth = (2.9 + 1.4 * t) * (radial.y - 0.12 * radial.x)
                     + 11.8 * t + 0.18 * sin(t * 19.5) + 0.06 * sin(43.0 * t + radial.x);
        growth += 0.10 * sin(2.1 * growth - 6.0 * t) + 0.012 * sin(growth * 0.86 + t * 171.0);
        float blur = max(0.018, 0.42 * fwidth(growth));
        float late = 1.0 - smoothstep(0.035 - blur, 0.050 + blur, abs(fract(growth) - 0.5));
        late *= 1.0 - smoothstep(0.10, 0.48, blur);
        float a = atan(radial.x, -radial.y);
        float grain = sin(59.0*a + 0.9*sin(10.0*t)) * sin(23.0*a - t*21.0);
        grain *= 1.0 - smoothstep(0.014, 0.090, fwidth(a));
        vec3 ash = mix(vec3(0.75, 0.495, 0.246), vec3(0.245, 0.103, 0.032), 0.74*late);
        ash *= 1.0 + grain*0.14 + sin(6.283*growth) * 0.055 * (1.0 - smoothstep(0.1, 0.4, blur));

        // Four hand-spliced points with a fine maple veneer and rosewood border.
        float seam = t - 0.847 - 0.41 * min(abs(radial.x), abs(radial.y));
        float edge = clamp(0.5 * fwidth(seam), 0.0005, 0.06);
        vec3 ebony = vec3(0.016, 0.008, 0.005) * (1.0 + 0.42 * grain + 0.18 * sin(14.0*a+t*4.0));
        vec3 butt = mix(vec3(0.154, 0.031, 0.010), vec3(0.81, 0.55, 0.25), smoothstep(0.018-edge, 0.018+edge, seam));
        butt = mix(butt, ebony, smoothstep(0.025-edge, 0.025+edge, seam));
        diffuseColor.rgb = mix(ash, butt, smoothstep(-edge, edge, seam));
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.23, smoothstep(0.0, 0.04, seam));')
  }
  return material
}

export function createCue() {
  const cue = new THREE.Group()
  const heights = new THREE.Vector2()
  const shadow = cueShadow(heights)
  cue.name = 'Spliced ash cue'
  cue.visible = shadow.visible = false

  // Radius and distance from the chalked face in millimetres.
  function turn(name: string, material: THREE.Material, profile: [number, number][]) {
    const points = profile.map(([r, d]) => new THREE.Vector2(r / 1000, d / 1000))
    const mesh = new THREE.Mesh(new THREE.LatheGeometry(points, 48), material)
    mesh.name = name
    cue.add(mesh)
  }
  const brass = new THREE.MeshStandardMaterial({ color: 0xe5b760, metalness: 0.70, roughness: 0.25 })
  const leather = new THREE.MeshStandardMaterial({ color: 0x283040, roughness: 0.76 })
  turn('Blue chalk', new THREE.MeshStandardMaterial({ color: 0x508ecd, roughness: 0.88 }), [
    [0, 0], [1, 0.053], [2, 0.213], [3, 0.486], [4, 0.883], [4.42, 1.09], [4.57, 1.28], [4.61, 1.71]
  ])
  turn('Pressed leather', leather, [[4.61, 1.71], [4.65, 2.6], [4.65, 4.4]])
  turn('Brass ferrule', brass, [[4.65, 4.4], [4.71, 4.56], [4.72, 12.8], [4.68, 13]])
  turn('Ash and ebony', timber(), [
    [4.68, 13], [4.94, 110], [5.89, 330], [7.69, 600], [9.76, 857],
    [11.7, 1050], [13.1, 1200], [14.34, 1370], [14.5, 1446]
  ])
  turn('Joint', brass, [[11.90, 1078], [12.06, 1078.4], [12.1, 1081.6], [11.94, 1082]])
  turn('Butt inlay', brass, [[14.43, 1427], [14.55, 1427.3], [14.56, 1429], [14.45, 1429.3]])
  turn('Rubber bumper', new THREE.MeshStandardMaterial({ color: 0x181617, roughness: 0.65 }), [
    [14.5, 1446], [14.55, 1450], [14.2, 1452.5], [13.0, 1454.1], [11.2, 1455], [0, 1455]
  ])

  const right = new THREE.Vector3(), back = new THREE.Vector3(), down = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  function updateCue(ball: Ball, shot: Shot | null, pullback: number) {
    cue.visible = shadow.visible = !!shot && ball.active
    if (!shot || !ball.active) return
    const { direction, elevation, side, vertical } = shot
    const cos = Math.cos(elevation), sin = Math.sin(elevation)
    right.set(-direction.z, 0, direction.x).normalize()
    back.set(-right.z * cos, sin, right.x * cos)
    down.crossVectors(right, back)
    cue.quaternion.setFromRotationMatrix(basis.makeBasis(right, back, down))

    const k = ball.r * TIP_OFFSET / Math.max(1, Math.hypot(side, vertical))
    const lateral = side * k, lift = vertical * k
    // The rounded face touches the ball before its centreline would.
    const axial = Math.sqrt((ball.r + tipCurve) ** 2 - lateral ** 2 - lift ** 2) - tipCurve
    cue.position.set(ball.x, ball.y, ball.z)
      .addScaledVector(right, lateral).addScaledVector(down, -lift).addScaledVector(back, axial + pullback)
    shadow.position.set(cue.position.x, 0.00029, cue.position.z)
    shadow.rotation.y = Math.atan2(back.x, back.z)
    shadow.scale.z = length * cos
    heights.set(cue.position.y, cue.position.y + length * sin)
  }
  return { cue, shadow, updateCue }
}
