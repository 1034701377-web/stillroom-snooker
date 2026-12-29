import * as THREE from 'three'
import { HALF_LENGTH, HALF_WIDTH } from '../../game/table.ts'
import { glassHeight, height } from '../room/paint.ts'

// The PMREM is captured at the bed origin. Sample the point where the
// reflected world ray leaves the room box, with the lamp and cloth inside.
const room = /* glsl */ `
  float strip(float x, float radius, float blur) {
    return clamp((radius + blur - abs(x)) / (2.0 * blur), 0.0, min(radius / blur, 1.0));
  }

  // Project the real diffuser onto a convex mirror. Keep the projection
  // homogeneous across the horizon so the filter never divides by a grazing ray.
  struct Footprint {
    float pixel;
    float spread;
    float railBlur;
    vec2 panel;
    vec2 blur;
  };

  // Derivatives must be evaluated across a complete 2x2 pixel quad,
  // including the helper fragments just outside the ball's silhouette.
  Footprint footprint(vec3 p, vec3 ray, vec3 closest) {
    float h = ${glassHeight - .027} - p.y;
    vec2 q = p.xz * ray.y + ray.xz * h;
    vec2 halfPixel = .49 * fwidth(q);
    return Footprint(
      max(length(dFdx(closest)), length(dFdy(closest))),
      .008 + .46 * max(length(dFdx(ray)), length(dFdy(ray))),
      clamp(.54 * fwidth(ray.y), .011, .36), q,
      sqrt(halfPixel * halfPixel + vec2(.00032, .00025)));
  }

  vec3 panelReflection(vec3 ray, Footprint fp) {
    if (ray.y <= .0) return vec3(.0);
    float k = ray.y;
    vec2 q = fp.panel, blur = fp.blur;
    float bank = strip(q.x, 1.414 * k, blur.x);
    float glass = bank * strip(q.y, .378 * k, blur.y);
    vec2 panel = abs(q) / max(.035, k);
    // Core of the opal glass, its penumbra and the two polished lips are
    // resolved separately. Only the last few louvres interrupt each end.
    float core = strip(q.y, .151 * k, blur.y + .081) * strip(q.x, 1.212 * k, blur.x + .163);
    float falloff = 1. - smoothstep(.0, .373 * k + blur.y, abs(q.y));
    float edge = strip(abs(q.y) - .507 * k, .015 * k, blur.y) * bank;
    float ends = strip(abs(q.x) - 1.504 * k, .013 * k, blur.x) * strip(q.y, .45 * k, blur.y);
    float pitch = .126 * k;
    float slot = abs(fract((panel.x - .80) / .126 + .5) - .5) * pitch;
    float fins = strip(slot, .009 * k, min(.5 * pitch + .0001, blur.x))
                * smoothstep(.71, .81, panel.x) * (1. - smoothstep(.08, .20, blur.x));
    float opal = glass * (.52 + 4.1 * falloff) + 106. * core;
    opal *= (1. - .57 * fins) * (1. - .36 * smoothstep(.38, 1.35, panel.x));
    float polar = smoothstep(.019, .60, abs(ray.z));
    float seam = 1. - smoothstep(.12, .43, panel.y);
    float glint = strip(abs(q.y) - .326 * k, .016 * k, blur.y) * strip(slot, .023 * k, blur.x);
    float frame = 15. * edge * (.033 + polar * (.37 + .63 * smoothstep(.28, .94, panel.x)))
                + 1.55 * ends * seam + 13. * glint * smoothstep(.72, .82, panel.x)
                  * (1. - smoothstep(1.3, 1.48, panel.x));
    // A broader, weaker lobe in the resin softens the shoulder beyond
    // the glass. Unlike the clear surface it cannot resolve the louvres.
    vec2 d = vec2(max(0., panel.x - .75) * .91, panel.y * 1.57);
    float halo = exp2(-2.9 * dot(d,d));
    // Integrating a tiny HDR source before filmic compression otherwise
    // produces a row of equally white blocks on a distant pack.
    float resolved = 1. / (1. + 126. * fp.pixel * fp.pixel);
    return vec3(1., .979, .968) * smoothstep(.0, .19, k)
           * (resolved * (opal + frame) + 1.60 * halo);
  }

  // Second reflection, evaluated only at the first sphere along the ray.
  // Its much smaller image can resolve the diffuser, but not its individual
  // louvres. Propagate the cone through both curved surfaces analytically.
  vec3 reflectedBall(vec3 p, vec3 ray, float distanceInRadii, float spread,
                     vec4 other, vec3 pigment) {
    vec3 hit = p + ray * (distanceInRadii * other.w);
    vec3 normal = normalize(hit - other.xyz);
    vec3 bounce = reflect(ray, normal);
    float h = ${glassHeight - .027} - hit.y;
    vec2 q = hit.xz * bounce.y + bounce.xz * h;
    float cone = spread * (1. + 2. * distanceInRadii) / max(.38, -dot(ray, normal));
    float blur = .048 + cone * h;
    float k = max(0., bounce.y);
    float lamp = strip(q.x, 1.27 * k, blur + .11) * strip(q.y, .208 * k, blur);
    vec3 light = normalize(vec3(-.46 * hit.x, h, -hit.z));
    float diffuse = max(0., dot(normal, light));
    return pigment * (.056 + .84 * diffuse) + vec3(3.18, 3.08, 3.) * lamp;
  }

  vec3 roomReflection(vec3 p, vec3 ray, Footprint fp) {
    vec3 bounds = mix(vec3(-5.2, -.84, -4.2), vec3(5.2, ${height - .84 - .075}, 4.2), step(vec3(0.), ray));
    vec3 travel = abs(bounds - p) / max(abs(ray), vec3(.00001));
    vec3 wall = p + ray * min(travel.x, min(travel.y, travel.z));
    vec3 lookup = normalize(wall);
    vec3 ambience = vec3(.04,.035,.03);
    #ifdef ENVMAP_TYPE_CUBE_UV
      // Sample the same interior as the rails, including the illuminated
      // slats and both ends of each sconce. Filter for the projected ball.
      float roughness = clamp(.027 + 1.20 * fp.pixel, .039, .39);
      vec3 club = textureCubeUV(envMap, envMapRotation * lookup, roughness).rgb;
      float walls = 1. - smoothstep(.398, .59, abs(lookup.y));
      ambience += club * (3.0 * walls);
    #endif
    ambience += panelReflection(ray, fp);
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
    float blurAngle = fp.railBlur;
    float rubber = (1. - smoothstep(-blurAngle, blurAngle, angle)) * smoothstep(.04,.10,opening);
    float trim = 1. - smoothstep(.0, .027 + blurAngle, abs(angle));
    vec3 railImage = vec3(.011,.03,.015) + vec3(.18,.11,.07) * trim;
    ambience = mix(ambience, railImage, rubber);
    // A little darkening in the reflected patch directly below the ball.
    float shadow = 1. - smoothstep(.006, .074, length(bed - p.xz));
    vec3 baize = vec3(.039, .111, .047) * (.95 - .52 * shadow);
    return mix(ambience, baize, fabric);
  }
`

const gloss = /* glsl */ `
  vec3 eye = -dir;
  vec3 reflection = roomReflection(p, ray, fp);

  // Trace a reflected cone to the other balls. A neighbour smaller than a
  // pixel contributes its projected area, including when it rolls away.
  float blocked = 0.0;
  float nearest = 1e4;
  float coverage = 0.0;
  vec3 neighbour = vec3(0.0);
  int neighbourIndex = -1;
  for (int i = 0; i < ballCount; ++i) {
    if (i == ballIndex) continue;
    vec4 other = ballCentres[i];
    vec3 delta = (other.xyz - p) / other.w;
    float d2 = max(dot(delta, delta), 1.0);
    if (d2 < 144.) {
      float invD = inversesqrt(d2);
      blocked += max(dot(n, delta), 0.) * invD * invD * invD * (1. - smoothstep(36., 144., d2));
    }
    float along = dot(ray, delta);
    if (along <= 0. || along > nearest + 1.) continue;
    float blur = along * fp.spread;
    float miss2 = max(0., d2 - along * along);
    if (blur > 8. || miss2 >= (1. + blur) * (1. + blur)) continue;
    float hit = along - sqrt(max(0., 1. - miss2));
    if (hit >= nearest) continue;
    nearest = hit;
    float size = min(1., 1. / (blur * blur));
    coverage = size * (1. - smoothstep(max(0., 1. - blur), 1. + blur, sqrt(miss2)));
    neighbourIndex = i;
  }
  if (neighbourIndex >= 0) {
    neighbour = reflectedBall(p, ray, nearest, fp.spread, ballCentres[neighbourIndex], ballColours[neighbourIndex]);
  }

  float height = p.y / ball.w;
  float contact = .038 + .962 * smoothstep(.0, .69, height);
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
  float sky = smoothstep(.299, .97, n.y);
  float backlit = smoothstep(.08, 1.16, dot(n.xz, p.xz));
  // The unlit side sees the baize, not the ceiling. Preserve the cool,
  // dim underside even as the warm direct light moves around the sphere.
  // The lower hemisphere sees the cloth, then the warm wooden perimeter.
  // Let that transition follow the surface normal even in deep shadow.
  float horizon = smoothstep(-.86, .37, n.y);
  vec3 fill = mix(vec3(.029,.044,.021), vec3(.106,.084,.052), horizon);
  fill = mix(fill, vec3(.136,.11,.084), sky);
  float facing = (1. - .755 * backlit * (1. - sky)) * (1.25 - .184 * backlit);
  vec3 body = diffuseColor.rgb * (vec3(1.,.951,.882) * (1.96 * facing * direct) + fill);
  body += mix(vec3(.0068,.0087,.0045), vec3(.0055,.0046,.0031), sky);
  float peak = max3(body);
  if (peak > 1.) body *= (2.64 - 1.64 * exp((1. - peak) / 1.64)) / peak;
  vec3 lacquer = .007 * min(reflection, vec3(1.8)) + .00046;
  vec3 outgoingLight = (body * (1. - fresnel) + lacquer * (1. - coverage)) * ao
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
        vec3 n = normalize(closest - dir * sqrt(max(0., 1. - rr)));
        vec3 p = ball.xyz + n * ball.w;
        vec3 ray = reflect(dir, n);
        Footprint fp = footprint(p, ray, closest);
        vec4 diffuseColor = vec4(ballColours[ballIndex], 1.);
        if (ballIndex == 0 && cueDots) {
          vec3 axis = worldToBall * n;
          axis.xz = mat2(.8660254, .5, -.5, .8660254) * axis.xz;
          float mark = 1. - max3(abs(axis));
          float edge = max(.0003, .52 * fwidth(mark));
          float dots = 1. - smoothstep(.005 - edge, .005 + edge, mark);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.46, .001, .007), dots);
        }
        #ifdef ALPHA_TO_COVERAGE
          if (alpha < .01) discard;
        #else
          if (rr > 1.) discard;
          alpha = 1.;
        #endif
        float depth = -(mat3(viewMatrix) * (p - cameraPosition)).z;
        gl_FragDepth = depthTerms.x + depthTerms.y / depth;
        ${gloss}
        gl_FragColor = vec4(outgoingLight, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  }
  return material
}
