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
    vec3 ambience = vec3(.082,.063,.047);
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 club = textureCubeUV(envMap, envMapRotation * lookup, .095).rgb;
      float walls = 1. - smoothstep(.40, .61, abs(lookup.y));
      ambience += min(club, vec3(2.3)) * (1.36 * walls);
    #endif
    float lampT = (${glassHeight} - p.y) / max(ray.y, .01);
    vec2 panel = p.xz + ray.xz * lampT;
    vec2 blur = clamp(.48 * fwidth(panel) + vec2(.065, .045), vec2(.04), vec2(1.4));
    float bank = strip(panel.x, 1.41, blur.x);
    float glass = bank * strip(panel.y, .375, blur.y);
    float core = strip(panel.x, 1.33, blur.x) * strip(panel.y, .237, blur.y);
    // Two narrow rim reflections from the brushed metal apron, with
    // derivative filtering so distant balls never wink on and off.
    float rim = strip(abs(panel.y) - .494, .014, blur.y) * bank;
    float visible = step(lampT, exitT) * step(.01, ray.y);
    float resolution = 1. - smoothstep(.45, 1.38, max(blur.x, blur.y));
    // A bright core, a softer edge and a faint return from the frame.
    // The transverse ribs disappear into one reflection at table distance.
    float rib = abs(fract((abs(panel.x) - .80) / .126 + .5) - .5);
    float fins = (1. - smoothstep(.015, .095, rib)) * smoothstep(.68, .82, abs(panel.x))
               * (1. - smoothstep(.04, .14, blur.x));
    vec3 light = vec3(1., .971, .925) * (3.6 * glass + 31. * core + 8.3 * rim) * (1. - .46 * fins)
               * mix(.45, 1., resolution);
    ambience = mix(ambience, vec3(.012), visible * glass) + visible * light;
    vec2 bed = p.xz + ray.xz * max(0., p.y) / max(-ray.y, .0001);
    vec2 border = vec2(${HALF_LENGTH}, ${HALF_WIDTH}) - abs(bed);
    float fabric = smoothstep(-.045, .025, min(border.x, border.y)) * smoothstep(0., .14, -ray.y);
    // Reflect the actual bed up to the cushion. The dark band rises in
    // the lacquer as a ball approaches a rail. Filter it in angle space
    // so the horizon stays continuous when a distant ball rolls.
    vec2 rail = vec2(${HALF_LENGTH}, ${HALF_WIDTH});
    vec2 spans = (rail - p.xz * sign(ray.xz)) / max(abs(ray.xz), vec2(.0001));
    float distanceToRail = min(spans.x, spans.y);
    vec2 jaw = abs(p.xz + ray.xz * distanceToRail);
    float opening = min(length(rail - jaw), length(vec2(0., rail.y) - jaw));
    float borderAngle = (.041 - p.y) / max(.02, distanceToRail);
    float angle = ray.y - borderAngle;
    float blurAngle = clamp(.54 * fwidth(angle), .011, .36);
    float rubber = (1. - smoothstep(-blurAngle, blurAngle, angle)) * smoothstep(.04,.10,opening);
    float trim = 1. - smoothstep(.0, .027 + blurAngle, abs(angle));
    vec3 railImage = vec3(.012,.038,.016) + vec3(.092,.063,.039) * trim;
    ambience = mix(ambience, railImage, rubber);
    vec3 baize = vec3(.032, .113, .043) * (.89 - .27 * ray.y);
    return mix(ambience, baize, fabric);
  }
`

const gloss = /* glsl */ `
  vec3 eye = -dir;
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
  float contact = .05 + .95 * smoothstep(.0, .40, height);
  float ao = contact * (1.0 - 0.88 * min(blocked, 1.0));
  float rim = 1.0 - clamp(dot(eye, n), 0.0, 1.0);
  float fresnel = 0.04 + 0.96 * pow(rim, 5.0) * smoothstep(.03, .97, height);
  // Integrate a long area emitter with three longitudinal samples. A soft
  // cosine across its short axis avoids a hard line around the equator.
  float direct = 0.;
  for (int j = -1; j <= 1; j++) {
    vec3 L = vec3(float(j) * 1.08, ${glassHeight}, 0.) - p;
    float inv = inversesqrt(dot(L,L));
    float incidence = dot(n,L) * inv;
    float cosine = .5 * (incidence + sqrt(incidence * incidence + .045));
    direct += cosine * L.y * inv * inv * inv;
  }
  vec3 fill = vec3(.109,.103,.091) * (1. + .56 * n.y);
  float under = smoothstep(-.05,.7,-n.y);
  vec3 bounce = vec3(.019,.043,.019) * under;
  vec3 body = diffuseColor.rgb * (vec3(1.,.977,.944) * 1.69 * direct + fill + bounce);
  // Resin transmits a little diffuse light close to the silhouette.
  body += (.032 * bounce + .0048 * vec3(.88,.73,.51)) * (1. - .36 * under);
  float peak = max3(body);
  if (peak > .82) body *= (1.48 - .66 * exp((.82 - peak) / .66)) / peak;
  // The wall lights pick out fine points on the curved shoulder of
  // the phenolic shell, particularly on the dark colours.
  vec3 lacquer = .006 * min(reflection, vec3(2.)) + .0007;
  float horizon = 1. - smoothstep(.015,.13,abs(ray.y - .062));
  lacquer += vec3(.0035,.0023,.0014) * horizon * smoothstep(.04,.20,height);
  vec3 outgoingLight = (body * (1.0 - fresnel) + lacquer * (1.0 - coverage)) * ao
                + fresnel * mix(reflection, neighbour, coverage) * contact;
`

export function ballMaterial(centres: THREE.Vector4[], colours: THREE.Color[], count: { value: number },
  dots: { value: boolean }, multisample: boolean) {
  // The proxy encloses the exact tangent cone. Solve the sphere in world
  // space for every covered sample, including its real depth and orientation.
  // Using a standard material supplies the same filtered environment as the rails.
  const material = new THREE.MeshStandardMaterial({ alphaToCoverage: multisample })
  material.onBeforeCompile = shader => {
    shader.uniforms.ballCentres = { value: centres }
    shader.uniforms.ballColours = { value: colours }
    shader.uniforms.ballCount = count
    shader.uniforms.cueDots = dots
    shader.vertexShader = /* glsl */ `
      flat out int ballIndex;
      flat out mat3 worldToBall;
      flat out vec2 depthTerms;
      varying vec3 eyeRay;
      void main() {
        ballIndex = gl_InstanceID;
        vec3 centre = instanceMatrix[3].xyz;
        float r = length(instanceMatrix[0].xyz);
        worldToBall = transpose(mat3(instanceMatrix)) / r;
        vec3 offset = centre - cameraPosition;
        vec3 n = normalize(offset);
        vec3 axis = abs(n.y) > .96 ? vec3(0.,0.,1.) : vec3(0.,1.,0.);
        vec3 u = normalize(cross(n, axis)), v = cross(u, n);
        float extent = r * inversesqrt(max(.01, 1. - r*r / dot(offset, offset)));
        eyeRay = offset + (u * position.x + v * position.y) * extent * 1.09;
        depthTerms = vec2(.5 - .5 * projectionMatrix[2][2], .5 * projectionMatrix[3][2]);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * eyeRay, 1.);
      }
    `
    shader.fragmentShader = /* glsl */ `
      #include <common>
      #include <envmap_common_pars_fragment>
      #include <cube_uv_reflection_fragment>
      flat in int ballIndex;
      flat in mat3 worldToBall;
      flat in vec2 depthTerms;
      varying vec3 eyeRay;
      uniform bool cueDots;
      uniform vec4 ballCentres[${centres.length}];
      uniform vec3 ballColours[${colours.length}];
      uniform int ballCount;
      ${room}
      void main() {
        vec4 ball = ballCentres[ballIndex];
        vec3 dir = normalize(eyeRay);
        vec3 offset = (ball.xyz - cameraPosition) / ball.w;
        vec3 closest = cross(dir, cross(dir, offset));
        float rr = dot(closest, closest);
        float edgeWidth = max(.0001, fwidth(rr));
        float alpha = clamp((1. - rr) / edgeWidth + .5, 0., 1.);
        #ifdef ALPHA_TO_COVERAGE
          if (alpha < .01) discard;
        #else
          if (rr > 1.) discard;
          alpha = 1.;
        #endif
        vec3 n = normalize(closest - dir * sqrt(max(0., 1. - rr)));
        vec3 p = ball.xyz + n * ball.w;
        float depth = -(mat3(viewMatrix) * (p - cameraPosition)).z;
        gl_FragDepth = depthTerms.x + depthTerms.y / depth;
        vec4 diffuseColor = vec4(ballColours[ballIndex], 1.);
        if (ballIndex == 0 && cueDots) {
          vec3 axis = worldToBall * n;
          axis.xz = mat2(.8660254, .5, -.5, .8660254) * axis.xz;
          float mark = 1. - max3(abs(axis));
          float edge = max(.0003, .52 * fwidth(mark));
          float dots = 1. - smoothstep(.005 - edge, .005 + edge, mark);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.46, .001, .007), dots);
        }
        ${gloss}
        gl_FragColor = vec4(outgoingLight, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }
  return material
}
