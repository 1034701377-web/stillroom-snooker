import * as THREE from 'three'
import { HALF_LENGTH, HALF_WIDTH } from '../../game/table.ts'
import { glassHeight, height } from '../room/paint.ts'

// The PMREM is captured at the bed origin. Sample the point where the
// reflected world ray leaves the room box, with the lamp and cloth inside.
const room = /* glsl */ `
  float strip(float x, float radius, float blur) {
    return clamp((radius + blur - abs(x)) / (2.0 * blur), 0.0, min(radius / blur, 1.0));
  }

  vec3 roomReflection(vec3 p, vec3 ray) {
    vec3 bounds = mix(vec3(-5.2, -.84, -4.2), vec3(5.2, ${height - .84 - .075}, 4.2), step(vec3(0.), ray));
    vec3 travel = abs(bounds - p) / max(abs(ray), vec3(.00001));
    float exitT = min(travel.x, min(travel.y, travel.z));
    vec3 wall = p + ray * exitT;
    vec3 lookup = normalize(wall);
    // The probe also contains the original emitter and bounce cards.
    // Keep only the room behind them, then project both at their real depths.
    vec3 ambience = vec3(.048,.031,.022);
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 club = textureCubeUV(envMap, envMapRotation * lookup, .125).rgb;
      float walls = 1. - smoothstep(.40, .61, abs(lookup.y));
      ambience += min(club, vec3(2.4)) * walls;
    #endif
    float lampT = (${glassHeight} - p.y) / max(ray.y, .01);
    vec2 panel = p.xz + ray.xz * lampT;
    vec2 blur = clamp(.48 * fwidth(panel), vec2(.012), vec2(1.4));
    float bank = strip(panel.x, 1.57, blur.x);
    float glass = bank * strip(panel.y, .53, blur.y);
    float core = bank * strip(panel.y, .335, blur.y);
    float visible = step(lampT, exitT);
    vec3 light = vec3(1., .964, .884) * (2.8 * glass + 14.5 * core);
    ambience = mix(ambience, vec3(.012), visible * glass) + visible * light;
    vec2 bed = p.xz + ray.xz * max(0., p.y) / max(-ray.y, .0001);
    vec2 border = vec2(${HALF_LENGTH}, ${HALF_WIDTH}) - abs(bed);
    float fabric = smoothstep(-.045, .025, min(border.x, border.y)) * smoothstep(0., .14, -ray.y);
    return mix(ambience, vec3(.016, .185, .061) * (1. - .32 * ray.y), fabric);
  }
`

const gloss = /* glsl */ `
  vec4 ball = ballCentres[ballIndex];
  vec3 n = inverseTransformDirection(normal, viewMatrix);
  vec3 p = ball.xyz + n * ball.w;
  vec3 eye = normalize(cameraPosition - p);
  vec3 ray = reflect(-eye, n);
  vec3 reflection = roomReflection(p, ray);
  float spread = 0.038 + 0.38 * max(length(dFdx(ray)), length(dFdy(ray)));

  // A sphere subtends a projected solid angle proportional to r²/d².
  // The same short list also supplies the first hit in the lacquer.
  float blocked = 0.0;
  float nearest = 9.0;
  float coverage = 0.0;
  vec3 neighbour = vec3(0.0);
  for (int i = 0; i < ballCount; ++i) {
    if (i == ballIndex) continue;
    vec4 other = ballCentres[i];
    vec3 delta = (other.xyz - p) / other.w;
    float d2 = dot(delta, delta);
    if (d2 >= 64.0) continue;
    float invD = inversesqrt(max(d2, 1.0));
    float weight = 1.0 - smoothstep(25.0, 64.0, d2);
    blocked += max(dot(n, delta), 0.0) * invD * invD * invD * weight;
    float along = dot(ray, delta);
    float miss2 = d2 - along * along;
    float blur = min(0.65, along * spread);
    if (along <= 0.0 || miss2 > 1.0 + blur) continue;
    float hit = along - sqrt(max(0.0, 1.0 - miss2));
    if (hit >= nearest) continue;
    nearest = hit;
    coverage = (1.0 - smoothstep(1.0 - blur, 1.0 + blur, miss2)) * weight;
    vec3 hitNormal = hit * ray - delta;
    float glint = smoothstep(0.86, 1.0, reflect(ray, hitNormal).y);
    neighbour = ballColours[i] * max(0.03, 0.46 + 0.49 * hitNormal.y) + 0.43 * glint;
  }

  float height = p.y / ball.w;
  float contact = .035 + .965 * smoothstep(.0, .31, height);
  float ao = contact * (1.0 - 0.88 * min(blocked, 1.0));
  float rim = 1.0 - clamp(dot(eye, n), 0.0, 1.0);
  float fresnel = 0.053 + 0.87 * pow(rim, 5.0);
  // Soft side fill from the two end walls and cool spill from the blinds.
  vec3 warm = vec3(1., .87, .73);
  vec3 west = normalize(vec3(-4.9, 1.12, .4) - p);
  vec3 east = normalize(vec3(4.9, 1.12, -.4) - p);
  float wrap = .5 + .21 * dot(n, west) * (1. - .35 * p.x)
                  + .21 * dot(n, east) * (1. + .35 * p.x);
  vec3 fill = warm * (.14 + .27 * wrap) + vec3(.055, .069, .09) * (.5 - .5 * n.z);
  float under = smoothstep(.22, 1., .47 - .53 * n.y);
  vec3 bounce = vec3(.043, .245, .084) * under;
  vec3 body = totalDiffuse * .94 + diffuseColor.rgb * (fill + bounce);
  body += bounce * (.024 + .055 * max3(diffuseColor.rgb));
  // Keep headroom for the clear reflections on the ivory cue ball.
  float peak = max3(body);
  if (peak > .76) body *= (1.33 - .57 * exp((.76 - peak) / .57)) / peak;
  body *= .63 + .37 * smoothstep(.0, 1.6, height);
  vec3 lacquer = 0.035 * reflectedLight.indirectSpecular;
  outgoingLight = (body * (1.0 - fresnel) + lacquer * (1.0 - coverage)) * ao
                + fresnel * mix(reflection, neighbour, coverage) * contact;
`

export function ballMaterial(centres: THREE.Vector4[], colours: THREE.Color[], count: { value: number }, dots: { value: boolean }) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.17 })
  material.onBeforeCompile = shader => {
    shader.uniforms.ballCentres = { value: centres }
    shader.uniforms.ballColours = { value: colours }
    shader.uniforms.ballCount = count
    shader.uniforms.cueDots = dots
    shader.vertexShader = `flat out int ballIndex;
      varying vec3 localNormal;
      ${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nballIndex = gl_InstanceID; localNormal = normal;')}`
    shader.fragmentShader = `
      flat in int ballIndex;
      varying vec3 localNormal;
      uniform bool cueDots;
      uniform vec4 ballCentres[${centres.length}];
      uniform vec3 ballColours[${colours.length}];
      uniform int ballCount;
      ${shader.fragmentShader
        .replace('void main() {', `${room}\nvoid main() {`)
        .replace('#include <color_fragment>', /* glsl */ `
          diffuseColor.rgb = ballColours[ballIndex];
          // The six inlays are fixed in object space, away from the cue axis at rest.
          vec3 axis = normalize(localNormal);
          axis.xz = mat2(.8660254, .5, -.5, .8660254) * axis.xz;
          axis = abs(axis);
          float mark = 1.0 - max3(axis);
          float edge = max(.0003, .52 * fwidth(mark));
          if (ballIndex == 0 && cueDots) {
            float dots = 1.0 - smoothstep(.005 - edge, .005 + edge, mark);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.46, .001, .007), dots);
          }
        `)
        .replace('#include <opaque_fragment>', `${gloss}\n#include <opaque_fragment>`)}
    `
  }
  return material
}
