import * as THREE from 'three'
import { shaftDirection } from '../../game/bridge.ts'
import { TIP_OFFSET } from '../../game/table.ts'
import type { Ball, Shot } from '../../game/types.ts'
import { cueShadow } from './shadows.ts'
import { diffuserY } from './light.ts'

const length = 1.455
const tipCurve = 0.0095

function timber() {
  const material = new THREE.MeshPhysicalMaterial({ roughness: .16, clearcoat: .96, clearcoatRoughness: .12 })
  material.onBeforeCompile = shader => {
    const varyings = 'varying vec3 wood, lampPlane, lightNormal;\n'
    shader.vertexShader = varyings + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      wood = position;
      vec3 axis = normalize(modelMatrix[1].xyz);
      vec3 light = vec3(0., ${diffuserY}, 0.) - (modelMatrix * vec4(position, 1.)).xyz;
      vec3 span = cross(axis, light);
      lampPlane = span / max(.2, length(span));
      lightNormal = cross(lampPlane, axis);
    `)
    shader.fragmentShader = varyings + shader.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `
        float t = wood.y;
        vec2 radial = normalize(wood.xz);
        // Oblique growth rings intersecting a taper give the shaft its chevrons.
        float growth = (2.9 + 1.4 * t) * (radial.y - 0.41 * radial.x)
                     + 11.8 * t + 0.33 * sin(t * 19.5) + 0.06 * sin(43.0 * t + radial.x);
        growth += 0.10 * sin(2.1 * growth - 6.0 * t) + 0.012 * sin(growth * 0.86 + t * 171.0);
        float blur = max(0.018, 0.42 * fwidth(growth));
        float late = 1.0 - smoothstep(0.035 - blur, 0.050 + blur, abs(fract(growth) - 0.5));
        late *= 1.0 - smoothstep(0.10, 0.48, blur);
        float a = atan(radial.x, -radial.y);
        float grain = sin(59.0*a + 0.9*sin(10.0*t)) * sin(23.0*a - t*21.0);
        grain *= 1.0 - smoothstep(0.014, 0.090, fwidth(a));
        vec3 rosewood = mix(vec3(.032, .0135, .0085), vec3(.012, .004, .003), .54*late);
        rosewood *= 1.0 + grain*0.14 + sin(6.283*growth) * 0.055 * (1.0 - smoothstep(0.1, 0.4, blur));

        // Four hand-spliced points with a fine maple veneer and rosewood border.
        float seam = t - 0.847 - 0.41 * min(abs(radial.x), abs(radial.y));
        float edge = clamp(0.5 * fwidth(seam), 0.0005, 0.06);
        vec3 ebony = vec3(0.016, 0.008, 0.005) * (1.0 + 0.42 * grain + 0.18 * sin(14.0*a+t*4.0));
        vec3 butt = mix(vec3(0.154, 0.031, 0.010), vec3(0.81, 0.55, 0.25), smoothstep(0.018-edge, 0.018+edge, seam));
        butt = mix(butt, ebony, smoothstep(0.025-edge, 0.025+edge, seam));
        diffuseColor.rgb = mix(rosewood, butt, smoothstep(-edge, edge, seam));
      `)
      .replace('#include <opaque_fragment>', `
        // Along the grain the clear coat scatters the reflection. Across
        // it the streak follows the plane of the shaft and the lamp.
        vec3 reflection = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
        float offset = dot(reflection, lampPlane);
        float height = dot(reflection, lightNormal);
        float width = .025 + .13 * max(height, 0.) + .46 * fwidth(offset);
        float streak = 1. / (1. + offset * offset / (width * width));
        float sheen = smoothstep(.02, .32, height) * (.07 * streak + .26 * streak * streak);
        outgoingLight += vec3(1., .94, .87) * sheen;
        #include <opaque_fragment>
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.23, smoothstep(0.0, 0.04, seam));')
  }
  return material
}

export function createCue() {
  const cue = new THREE.Group()
  const taper: [number, number][] = [
    [4.7, 23.5], [4.95, 110], [5.35, 220], [5.9, 350], [7, 600], [8.87, 857],
    [11.7, 1050], [13.1, 1200], [14.34, 1370], [14.5, 1446]
  ]
  const heights = new THREE.Vector2()
  const shadow = cueShadow(heights, length, taper)
  cue.name = 'Spliced rosewood cue'
  cue.visible = shadow.visible = false

  // Radius and distance from the chalked face in millimetres.
  function turn(name: string, material: THREE.Material, profile: [number, number][]) {
    const points = profile.map(([r, d]) => new THREE.Vector2(r / 1000, d / 1000))
    const mesh = new THREE.Mesh(new THREE.LatheGeometry(points, 48), material)
    mesh.name = name
    cue.add(mesh)
  }
  const brass = new THREE.MeshStandardMaterial({ color: 0xc59653, metalness: 0.70, roughness: 0.25 })
  const leather = new THREE.MeshStandardMaterial({ color: 0x201d21, roughness: 0.76 })
  turn('Blue chalk', new THREE.MeshStandardMaterial({ color: 0x386287, roughness: 0.88 }), [
    [0, 0], [1, 0.053], [2, 0.213], [3, 0.486], [4, 0.883], [4.42, 1.09], [4.57, 1.28], [4.61, 1.71]
  ])
  turn('Pressed leather', leather, [[4.61, 1.71], [4.65, 2.6], [4.65, 4.4]])
  // A long, nearly parallel ferrule leads into a gradual taper through
  // the bridge. Keep the leather and the contact curve independent of it.
  turn('Ivory ferrule', new THREE.MeshStandardMaterial({ color: 0xf3e5c5, roughness: .24 }), [
    [4.65, 4.4], [4.72, 4.55], [4.74, 23.3], [4.7, 23.5]
  ])
  turn('Rosewood and ebony', timber(), taper)
  turn('Joint', brass, [[11.90, 1078], [12.06, 1078.4], [12.1, 1081.6], [11.94, 1082]])
  turn('Butt inlay', brass, [[14.43, 1427], [14.55, 1427.3], [14.56, 1429], [14.45, 1429.3]])
  turn('Rubber bumper', new THREE.MeshStandardMaterial({ color: 0x181617, roughness: 0.65 }), [
    [14.5, 1446], [14.55, 1450], [14.2, 1452.5], [13.0, 1454.1], [11.2, 1455], [0, 1455]
  ])

  // Local Y runs from the tip to the butt. Anchor the scale to the shaft
  // so it follows elevation, side and pullback, even beyond the cushion.
  const power = { value: 0 }
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { power, cyan: { value: new THREE.Color(0x2eb4fc) } },
    vertexShader: `
      varying vec2 st;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        // Keep the width in world units, but interpolate the reading in
        // screen space. Half strength must occupy half the visible strip,
        // even when the near end of the cue is much closer to the eye.
        st = vec2(uv.x, uv.y * gl_Position.w);
      }`,
    fragmentShader: `
      uniform float power;
      uniform vec3 cyan;
      varying vec2 st;
      void main() {
        // Integrate a sub-pixel filament over one screen pixel. Taking the
        // derivative before abs avoids a flickering seam on the axis.
        float x = (st.x - .5) * .010;
        float px = max(.00004, fwidth(x));
        float track = clamp((.00021 - abs(x)) / px + .5, 0., min(1., .00042 / px));
        float core = clamp((max(.00032, .52 * px) - abs(x)) / px + .5, 0., 1.);
        float along = st.y * gl_FragCoord.w;
        float feather = max(.001, .55 * fwidth(along));
        float ink = 1. - smoothstep(power - feather, power + feather, along);
        float tip = smoothstep(power - .018, power, along);
        float glow = .14 * exp(-x * x / .0000014);
        vec3 activeInk = mix(cyan, vec3(.56,.89,1.), tip);
        gl_FragColor = vec4(mix(vec3(.75,.82,.87), activeInk, ink),
                            mix(.32 * track, max(core, glow), ink));
        #include <colorspace_fragment>
      }`
  }))
  strip.name = 'Stroke power'
  strip.material.forceSinglePass = true
  cue.add(strip)

  const right = new THREE.Vector3(), back = new THREE.Vector3(), down = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  const base = new THREE.Vector3(), origin = new THREE.Vector4(), axis = new THREE.Vector4()
  function updateCue(ball: Ball, shot: Shot | null, pullback: number, showPower = false, vp?: THREE.Matrix4, carry = 0) {
    cue.visible = shadow.visible = !!shot && ball.active
    if (!shot || !ball.active) return
    const { direction, elevation, side, vertical } = shot
    // The tip first clears the bed, then moves to the side of the player's
    // shoulder. Keep the moving shaft, ferrule and cast shadow in one basis.
    const pitch = elevation + (.012 - elevation) * carry
    const cos = Math.cos(pitch), sin = Math.sin(pitch)
    const shaft = shaftDirection(direction, side, elevation)
    const yaw = Math.atan2(shaft.z, shaft.x) - .034 * carry
    right.set(-Math.sin(yaw), 0, Math.cos(yaw))
    back.set(-right.z * cos, sin, right.x * cos)
    down.crossVectors(right, back)
    cue.quaternion.setFromRotationMatrix(basis.makeBasis(right, back, down))

    const k = ball.r * TIP_OFFSET / Math.max(1, Math.hypot(side, vertical))
    const lateral = side * k, lift = vertical * k
    // The rounded face touches the ball before its centreline would.
    const axial = Math.sqrt((ball.r + tipCurve) ** 2 - lateral ** 2 - lift ** 2) - tipCurve
    cue.position.set(ball.x, ball.y, ball.z)
      .addScaledVector(right, lateral).addScaledVector(down, -lift).addScaledVector(back, axial + pullback)
    if (carry) {
      const step = carry ** 8
      const slide = .03 * carry + 3.5 * step
      const sweep = .031 * carry + .76 * step
      cue.position.x -= direction.x * slide + direction.z * sweep
      cue.position.z += direction.x * sweep - direction.z * slide
      cue.position.y += .22 * carry
    }
    strip.visible = showPower
    if (showPower) {
      power.value = shot.power
      // At neutral spin the filament begins level with the white. Pull its
      // start back when the shaft moves left, clearing the ball silhouette.
      const offset = .0185
      const clearance = Math.sqrt(Math.max(0, (ball.r + .005) ** 2 - (offset + lateral) ** 2))
      const gap = axial + .023 + clearance * .38
      const start = gap - axial - pullback
      let span = .54
      if (vp) {
        // Intersect the shaft with the lower screen margin in clip space.
        // Keep the scale steady when pulling back or applying screw.
        base.copy(cue.position).addScaledVector(right, offset).addScaledVector(back, -pullback)
        origin.set(base.x, base.y, base.z, 1).applyMatrix4(vp)
        axis.set(back.x, back.y, back.z, 0).applyMatrix4(vp)
        const visible = (origin.y + .91 * origin.w) / Math.max(.01, -axis.y - .91 * axis.w)
        span = Math.max(.024, Math.min(span, visible - (gap - axial)))
      }
      strip.position.set(offset, start + span / 2, -.001)
      strip.scale.set(.010, span, 1)
    }
    shadow.position.set(cue.position.x, 0.00029, cue.position.z)
    shadow.rotation.y = Math.atan2(back.x, back.z)
    shadow.scale.z = length * cos
    heights.set(cue.position.y, cue.position.y + length * sin)
  }
  return { cue, shadow, updateCue }
}
