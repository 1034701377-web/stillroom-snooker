import * as THREE from 'three'

// Project rays into the room in world space. The long diffuser is split into
// banks, with a bright tube and a softer return inside each opal panel.
const room = /* glsl */ `
  float strip(float x, float radius, float blur) {
    return clamp((radius + blur - abs(x)) / (2.0 * blur), 0.0, min(radius / blur, 1.0));
  }

  vec3 roomReflection(vec3 p, vec3 ray) {
    vec2 panel = p.xz + ray.xz * ((1.5 - p.y) / max(ray.y, 0.15));
    vec2 blur = min(0.45 * fwidth(panel), vec2(1.0)) + vec2(0.032, 0.037);
    float bank = strip(panel.x, 1.60, blur.x)
               - strip(abs(panel.x) - 0.53, 0.04, blur.x);
    float lamp = strip(panel.y + 0.31, 0.126, blur.y) * 13.0
               + strip(panel.y - 0.28, 0.084, blur.y) * 6.0
               + strip(panel.y, 0.63, blur.y + 0.08) * 0.60;
    vec3 ceiling = vec3(1.0, 0.985, 0.96) * lamp * max(bank, 0.0) * smoothstep(0.15, 0.32, ray.y);

    vec2 travel = (vec2(5.2, 4.2) - sign(ray.xz) * p.xz) / max(abs(ray.xz), vec2(0.001));
    vec3 wall = p + ray * min(travel.x, travel.y);
    vec2 sconce = vec2(travel.x < travel.y ? abs(wall.z) - 1.94 : abs(wall.x) - 2.7, wall.y - 1.10);
    sconce *= vec2(3.6, 2.6);
    vec3 lamps = vec3(2.6, 1.54, 0.68) * exp(-dot(sconce, sconce));
    float windowLight = strip(wall.x, 1.4, 0.3) * strip(wall.y - 1.3, 0.9, 0.22) * step(wall.z, -4.15);
    vec3 walls = vec3(0.073, 0.055, 0.047) + lamps + windowLight * vec3(0.19, 0.30, 0.43);
    vec3 felt = vec3(0.009, 0.135, 0.055) * (1.0 - 0.30 * ray.y);
    return ceiling + mix(felt, walls, smoothstep(-0.065, 0.004, ray.y));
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
    if (along <= 0.0 || along >= nearest || miss2 > 1.0 + blur) continue;
    nearest = along;
    coverage = (1.0 - smoothstep(1.0 - blur, 1.0 + blur, miss2)) * weight;
    vec3 hitNormal = (along - sqrt(max(0.0, 1.0 - miss2))) * ray - delta;
    float glint = smoothstep(0.86, 1.0, reflect(ray, hitNormal).y);
    neighbour = ballColours[i] * max(0.03, 0.46 + 0.49 * hitNormal.y) + 0.43 * glint;
  }

  float height = p.y / ball.w;
  float contact = 0.023 + 0.977 * smoothstep(0.0, 0.41, height);
  float ao = contact * (1.0 - 0.88 * min(blocked, 1.0));
  float rim = 1.0 - clamp(dot(eye, n), 0.0, 1.0);
  float fresnel = 0.047 + 0.87 * pow(rim, 5.0);
  vec3 bounce = diffuseColor.rgb * vec3(0.015, 0.084, 0.036) * max(0.0, -n.y);
  vec3 body = totalDiffuse * 0.88 + diffuseColor.rgb * 0.068 + bounce;
  // Keep headroom for the clear reflections on the ivory cue ball.
  float peak = max3(body);
  if (peak > 0.64) body *= (1.0 - 0.36 * exp((0.64 - peak) / 0.36)) / peak;
  body *= 0.69 + 0.31 * smoothstep(0.0, 1.62, height);
  vec3 lacquer = 0.32 * reflectedLight.indirectSpecular + min(reflectedLight.directSpecular * 0.07, vec3(0.24));
  outgoingLight = (body * (1.0 - fresnel) + lacquer * (1.0 - coverage)) * ao
                + fresnel * mix(reflection, neighbour, coverage) * contact;
`

export function ballMaterial(centres: THREE.Vector4[], colours: THREE.Color[], count: { value: number }) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.17 })
  material.onBeforeCompile = shader => {
    shader.uniforms.ballCentres = { value: centres }
    shader.uniforms.ballColours = { value: colours }
    shader.uniforms.ballCount = count
    shader.vertexShader = `flat out int ballIndex;
      ${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nballIndex = gl_InstanceID;')}`
    shader.fragmentShader = `
      flat in int ballIndex;
      uniform vec4 ballCentres[${centres.length}];
      uniform vec3 ballColours[${colours.length}];
      uniform int ballCount;
      ${room}
      ${shader.fragmentShader
        .replace('#include <color_fragment>', 'diffuseColor.rgb = ballColours[ballIndex];')
        .replace('#include <opaque_fragment>', `${gloss}\n#include <opaque_fragment>`)}
    `
  }
  return material
}
