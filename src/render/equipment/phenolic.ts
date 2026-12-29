import * as THREE from 'three'
import { HALF_LENGTH, HALF_WIDTH } from '../../game/table.ts'
import { height } from '../room/paint.ts'
import { diffuserY, lamp, sampleLamp } from '../light.ts'
import { aperture } from './aperture.ts'

// The PMREM is captured at the bed origin. Project walls back to that
// probe and resolve the nearer lamp, cloth and balls in world space.
const room = /* glsl */ `
  ${aperture}
  // Integral of a compact, smooth filter over a strip. The two edges
  // overlap continuously when its entire image fits in one pixel.
  float strip(float x, float radius, float blur) {
    vec2 t = clamp(.5 + .5 * (vec2(radius, -radius) - abs(x)) / blur, 0., 1.);
    t = t * t * (3. - 2. * t);
    return t.x - t.y;
  }

  struct Footprint {
    float pixel;
    vec2 cone;
    float railBlur;
  };

  Footprint footprint(vec3 closest, vec3 n, vec3 ray, float mu) {
    vec3 dx = dFdx(closest), dy = dFdy(closest);
    float pixel = sqrt(max(dot(dx, dx), dot(dy, dy)));
    // Radial and tangential half widths of the reflected pixel, with
    // a small floor for the polish. Cap the slope at the last pixel.
    float mu2 = max(mu * mu, .52 * pixel);
    vec2 cone = sqrt(1.56 * pixel * pixel * vec2(1. / mu2, mu2) + .000144);
    float y = n.y - mu * ray.y;
    float vertical = mu2 * (1. - ray.y * ray.y) + (1. + 1. / mu2) * y * y;
    return Footprint(pixel, cone, clamp(1.25 * pixel * sqrt(max(0., vertical)), .012, .36));
  }

  // Trace the glass, fins and outer rim at their separate heights.
  vec3 panelReflection(vec3 p, vec3 ray, vec3 n, float mu, float pixel) {
    if (ray.y < .24) return vec3(0.);
    float h = ${diffuserY} - p.y;
    vec2 slope = ray.xz / ray.y;
    vec2 glass = p.xz + h * slope;
    vec2 edge = glass - ${lamp.sideDrop} * slope;
    vec2 panel = abs(glass);

    // On a convex mirror the reflected direction changes by 2/mu in
    // the radial direction but only 2*mu across it. Project this ellipse
    // onto the light plane. Unlike derivatives of a hit point this works
    // even if the next pixel misses the ball or looks below the lamp.
    float mu2 = max(mu * mu, .52 * pixel);
    vec2 g = n.xz - slope * n.y;
    vec2 oblique = 1. + slope * slope;
    vec2 variance = mu2 * oblique + (1. + 1. / mu2) * g * g;
    vec2 blur = (h / ray.y) * sqrt(1.69 * pixel * pixel * variance + .00018 * oblique);
    // Baked-in spread of the polished resin softens the edge of the
    // reflected panel independently of the camera's pixel footprint.
    vec2 soft = sqrt(blur * blur + vec2(.0961, .0361));
    float width = ${lamp.halfWidth} * (1. - .12 * smoothstep(.18, .91, panel.x));
    float core = strip(glass.y, width, soft.y) * strip(glass.x, ${lamp.halfLength * .85}, soft.x);

    // Integrate the louvres over the same pixel footprint as the panel.
    float x = abs(glass.x - ${lamp.finDepth / 2} * slope.x);
    float fin = min(.5, (${lamp.finWidth} + ${lamp.finDepth} * abs(slope.x)) / ${lamp.pitch * 2});
    vec2 t = clamp((x - ${lamp.finStart - lamp.pitch / 2} + vec2(-blur.x, blur.x)) / ${lamp.pitch}, 0., ${lamp.fins}.);
    vec2 integral = 2. * fin * floor(t) + clamp(fract(t) - .5 + fin, 0., 2. * fin);
    float covered = (integral.y - integral.x) * ${lamp.pitch / 2} / blur.x;
    float rolloff = 1. - .97 * smoothstep(.07, .84, panel.x);
    float opal = core * mix(.34, 1., core) * 237. * rolloff * (1. - .94 * covered);

    // The rounded edge catches a streak on the side facing the glass.
    float side = strip(abs(edge.y) - ${lamp.halfWidth + lamp.side}, .005, sqrt(blur.y * blur.y + .0025))
               * strip(edge.x, ${lamp.halfLength}, soft.x);
    float bevel = smoothstep(-.08, .61, ray.z * sign(edge.y));
    float lip = side * (1.21 + 14.7 * bevel) * (.28 + .79 * smoothstep(.5, 1.25, x) + .9 * covered);
    // The second, wide lobe integrates an angular neighbourhood of the
    // diffuser. It cannot resolve the grille or the sharp cut of the lip.
    vec2 d = max(panel - vec2(.69, .079), 0.) * ray.y / h;
    d.x *= .68;
    float shoulder = 1. / (1. + 50. * dot(d, d));
    float haze = 1. / (1. + 8. * dot(d, d));
    float resolved = 1. / (1. + 64. * pixel * pixel);
    return smoothstep(.24, .4, ray.y) * (vec3(1., .982, .967) * ((opal + lip) * resolved)
           + vec3(1., .959, .942) * (3.85 * shoulder * shoulder + 1.26 * haze * haze));
  }

  // Filter the unresolved image in ball radii. Adding the pixel variance
  // to both axes distributes its projected area over the covered pixels.
  float lampCoverage(float pixel) {
    vec2 diag = lampImage.xy + .34 * pixel * pixel;
    float crossTerm = lampImage.z;
    float det = max(1.e-9, diag.x * diag.y - crossTerm * crossTerm);
    vec2 d = lampOffset;
    float q = dot(diag.yx, d * d) - 2. * crossTerm * d.x * d.y;
    // Soften the peak as it crosses a pixel boundary.
    float amplitude = lampImage.w * inversesqrt(det);
    float density = amplitude * exp(-.5 * q / det);
    float response = 1. / (1. + density * (.52 + .35 * amplitude));
    return 1. - response * response;
  }

  // Integrate the positive cosine over the width of a light sample.
  // The quadratic joins the lit and unlit sides with a continuous slope.
  float irradiance(vec3 n) {
    vec3 c = n * lampDirections;
    vec3 t = max(vec3(.27) - abs(c), 0.);
    // Less light enters the pigment at grazing incidence. Apply the
    // loss to each part of the emitter before adding their returns.
    vec3 projected = max(c, 0.) + t * t / 1.08;
    vec3 grazing = 1. - projected;
    return dot(lampWeights, projected * (1. - .79 * grazing * grazing));
  }

  // Only the first visible neighbour resolves a second reflection. A
  // second curved surface expands the cone, especially at a tangent.
  vec3 reflectedBall(vec3 ray, vec3 normal, float travel, Footprint fp,
                     vec4 other, vec3 pigment) {
    vec3 hit = other.xyz + normal * other.w;
    vec3 bounce = reflect(ray, normal);
    float h = ${diffuserY} - hit.y;
    vec2 q = hit.xz * bounce.y + bounce.xz * h;
    float spread = sqrt(fp.cone.x * fp.cone.y);
    float cone = (spread * (1. + 2. * travel) + 1.25 * fp.pixel) / max(.36, -dot(ray, normal));
    float blur = .052 + cone * h;
    float k = max(0., bounce.y);
    float lamp = strip(q.x, ${lamp.halfLength} * k, blur + .11) * strip(q.y, ${lamp.halfWidth} * k, blur);
    vec3 light = normalize(vec3(-.46 * hit.x, h, -hit.z));
    float diffuse = max(0., dot(normal, light));
    return pigment * (.074 + 1.16 * diffuse) + vec3(2.25, 2.15, 2.09) * lamp;
  }

  vec3 roomReflection(vec3 p, vec3 ray, vec4 ball, Footprint fp) {
    vec2 rail = vec2(${HALF_LENGTH}, ${HALF_WIDTH});
    vec2 bed = p.xz + ray.xz * max(0., p.y) / max(-ray.y, .0001);
    vec2 border = rail - abs(bed);
    float fabric = smoothstep(-.045, .025, min(border.x, border.y)) * smoothstep(0., .14, -ray.y);
    // The shadow is anchored under the centre, including when seen in
    // the bottom of the ball. A bed hit never needs to sample the room.
    float shadow = (1. - smoothstep(.26, 1.92, length(bed - ball.xz) / ball.w))
                 * saturate(2. - ball.y / ball.w);
    vec3 baize = vec3(.036, .158, .044) * (.16 + .89 * pool) * (1. - .62 * shadow);
    // A mirror ray near a jaw sees the shaded edge or the binding.
    // Below the bed it cannot see the top face of the cloth at all.
    if (abs(bed.y) > ${HALF_WIDTH - .09} && fabric > 0.) {
      float edge = min(border.y, -pocketDepth(bed));
      baize *= .055 + .945 * smoothstep(-.022, .088, edge);
    }
    if (p.y < 0.) return vec3(.007, .005, .004);
    if (fabric >= 1.) return baize;

    vec3 ambience = vec3(.04, .035, .03);
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 bounds = mix(vec3(-5.2, -.84, -4.2), vec3(5.2, ${height - .84 - .075}, 4.2), step(vec3(0.), ray));
      vec3 travel = abs(bounds - p) / max(abs(ray), vec3(.00001));
      vec3 wall = p + ray * min(travel.x, min(travel.y, travel.z));
      vec3 lookup = normalize(wall);
      // Use the rail probe for the walls only. The light in that probe
      // was captured at the origin and has the wrong parallax elsewhere.
      float walls = 1. - smoothstep(.398, .59, abs(lookup.y));
      if (walls > 0.) {
        float roughness = min(.39, sqrt(.0016 + .205 * fp.cone.x));
        vec3 club = textureCubeUV(envMap, envMapRotation * lookup, roughness).rgb;
        ambience += club * (2.7 * walls);
      }
    #endif
    // The dark band rises as a ball approaches the rubber. Filter the
    // cushion in angle space to keep the horizon stable as it rolls.
    vec2 spans = (rail - p.xz * sign(ray.xz)) / max(abs(ray.xz), vec2(.0001));
    float distanceToRail = min(spans.x, spans.y);
    vec2 jaw = abs(p.xz + ray.xz * distanceToRail);
    float opening = min(length(rail - jaw), length(vec2(0., rail.y) - jaw));
    float borderAngle = (.041 - p.y) / max(.02, distanceToRail);
    float angle = ray.y - borderAngle;
    float blurAngle = fp.railBlur;
    float rubber = (1. - smoothstep(-blurAngle, blurAngle, angle)) * smoothstep(.04,.10,opening);
    float trim = 1. - smoothstep(.0, .027 + blurAngle, abs(angle));
    vec3 railImage = vec3(.011,.03,.015) + vec3(.14,.09,.055) * trim;
    ambience = mix(ambience, railImage, rubber);
    return mix(ambience, baize, fabric);
  }
`

const gloss = /* glsl */ `
  vec3 reflection = roomReflection(p, ray, ball, fp);

  // Reject rays outside the vertical range of all the other balls.
  // Test in metres first. Only silhouette candidates need the projection
  // into the tangent plane and an estimate of their subpixel coverage.
  float blocked = 0.;
  float coverage = 0.;
  vec3 neighbour = vec3(0.);
  if (abs(ray.y) < reachY + fp.cone.x + .63 * fp.pixel) {
    float pad = .625 * fp.pixel * ball.w;
    float nearest = 1.e4;
    // Beyond this distance even a central hit covers under 1.5% of a pixel.
    float limit = 6.8 * ball.w / fp.pixel;
    vec3 otherNormal = vec3(0.);
    int neighbourIndex = -1;
    for (int i = 0; i < ballCount; ++i) {
      if (i == ballIndex) continue;
      vec4 other = ballCentres[i];
      vec3 delta = other.xyz - p;
      float d2 = dot(delta, delta);
      float r2 = other.w * other.w;
      if (d2 < 16. * r2) {
        float inv = inversesqrt(max(d2, r2));
        blocked += max(dot(n, delta), 0.) * inv * inv * inv * r2 * (1. - smoothstep(6. * r2, 16. * r2, d2));
      }
      float along = dot(ray, delta);
      float bound = other.w + pad + along * fp.cone.x;
      if (along <= 0. || along > limit || d2 - along * along >= bound * bound) continue;

      // Project onto the silhouette normal. A circular filter would
      // fatten the long, narrow images near the rim.
      vec2 spread = pad + along * fp.cone;
      vec3 side = along * ray - delta;
      float miss2 = dot(side, side);
      float radial = dot(side, n);
      float axis = saturate(radial * radial / max(1.e-11, (1. - mu * mu) * miss2));
      float blur = sqrt(mix(spread.y * spread.y, spread.x * spread.x, axis));
      float miss = sqrt(miss2);
      vec2 widths = max(spread, vec2(other.w));
      float area = r2 / (widths.x * widths.y);
      float weight = area * (1. - smoothstep(max(0., other.w - blur), other.w + blur, miss));
      // Use the centre of the covered interval, including for a ray that
      // misses the sphere but whose footprint still overlaps its edge.
      float chord = .5 * (max(-other.w, miss - blur) + min(other.w, miss + blur));
      float facing = sqrt(max(0., r2 - chord * chord));
      float hit = max(0., along - facing);
      // A very faint foreground image cannot hide a stronger one behind.
      bool behind = hit >= nearest;
      if (behind ? weight * (1. - coverage) <= coverage : weight <= coverage * (1. - weight)) continue;
      nearest = hit;
      coverage = weight;
      if (weight >= .5) limit = hit + other.w;
      neighbourIndex = i;
      otherNormal = side * (chord / max(miss, 1.e-6)) - facing * ray;
    }
    if (neighbourIndex >= 0) {
      vec4 other = ballCentres[neighbourIndex];
      neighbour = reflectedBall(ray, otherNormal / other.w, nearest / other.w, fp, other, ballColours[neighbourIndex]);
    }
  }

  float height = max(p.y / ball.w, 0.);
  float contact = .135 + .865 * height / (height + .067);
  float glass = 1.;
  if (ball.y < ball.w) {
    // The incoming light and the mirror ray must both clear the slate.
    // Use the centre of the diffuser with a widening penumbra for the
    // pigment, but resolve the exact reflected direction for the gloss.
    float fall = 1. - smoothstep(0., ball.w, ball.y);
    float depth = max(0., -p.y);
    vec3 central = lampDirections[1];
    float edge = pocketDepth(p.xz + central.xz * (depth / central.y));
    float blur = .007 + .62 * depth;
    float open = smoothstep(-blur, blur, edge);
    float well = smoothstep(-.098, .008, ball.y);
    float lit = (.16 + .84 * open) * (.10 + .84 * smoothstep(-.028, .033, p.y));
    contact = mix(contact, well * lit, fall);
    float exitDepth = pocketDepth(p.xz + ray.xz * (depth / max(.15, ray.y)));
    float clear = smoothstep(-.006, .005, exitDepth);
    glass = mix(1., clear * well, smoothstep(0., .011, depth));
  }
  // At the jaws a low reflection sees the dark lining. The upper
  // hemisphere still picks up the wall lights and the opening above.
  if (abs(ball.z) > ${HALF_WIDTH - .15}) {
    float hood = smoothstep(-.098, .018, pocketDepth(ball.xz));
    float low = 1. - smoothstep(.016, .071, p.y);
    float behind = smoothstep(-.065, .018, pocketDepth(p.xz));
    float screened = hood * (1. - smoothstep(.041, .113, p.y + .089 * ray.y));
    reflection = mix(reflection, vec3(.009,.006,.004), .86 * screened);
    contact *= 1. - .53 * behind * low;
  }
  float ao = contact * (1. - .83 * min(blocked, 1.));
  float rim = 1. - max(mu, sqrt(.43 * fp.pixel));
  float fresnel = .044 + .956 * pow(saturate(rim), 5.);

  // A broad return from the lit cloth reaches well up the side. Its
  // strength follows the same light as the pigment, even at the rails.
  float sky = smoothstep(-.49, .83, n.y);
  float returnLight = (.52 + .75 * pool) * (.77 + .38 * smoothstep(.03, 1., height));
  vec3 bounce = vec3(.053, .073, .042) * returnLight;
  vec3 fill = mix(bounce, vec3(.093, .074, .054), sky);
  vec3 pigment = diffuseColor.rgb;
  // Shorter paths through the resin carry a lighter tint.
  vec3 tint = mix(pigment, sqrt(pigment), .23 * (1. - sky));
  vec3 body = pigment * vec3(1., .927, .798) * (2.43 * irradiance(n)) + tint * fill;
  body += mix(vec3(.0085, .0107, .0063), vec3(.0043, .0037, .0032), sky);
  float peak = max3(body);
  if (peak > 1.) body *= (2.64 - 1.64 * exp((1. - peak) / 1.64)) / peak;
  vec3 surface = body * (1. - fresnel) * ao
               + fresnel * mix(reflection, neighbour, coverage) * contact;
  float visible = contact * (1. - coverage) * glass;
  // Crossfade from resolved glass to its area over roughly 22 to 9 px of radius.
  float distant = smoothstep(.046, .116, fp.pixel);
  vec3 outgoingLight = surface;
  if (distant < 1.) outgoingLight += visible * fresnel * panelReflection(p, ray, n, mu, fp.pixel);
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
      uniform vec4 ballCentres[${centres.length}];
      uniform int ballCount;
      flat out int ballIndex;
      flat out mat3 worldToBall;
      flat out vec2 depthTerms;
      flat out mat3 lampDirections;
      flat out vec3 lampWeights;
      flat out float pool, reachY;
      flat out vec4 lampImage;
      varying vec2 lampOffset;
      ${sampleLamp}
      varying vec3 eyeRay;
      void main() {
        ballIndex = gl_InstanceID;
        vec3 centre = instanceMatrix[3].xyz;
        float r = length(instanceMatrix[0].xyz);
        worldToBall = transpose(mat3(instanceMatrix)) / r;
        reachY = 0.;
        for (int i = 0; i < ballCount; ++i) {
          if (i == ballIndex) continue;
          vec4 other = ballCentres[i];
          vec3 separation = centre - other.xyz;
          float gap = length(separation) - r;
          // Nearby balls can also cast ambient occlusion in any direction.
          if (gap < 4. * other.w) {
            reachY = 1.;
            break;
          }
          reachY = max(reachY, (abs(separation.y) + r + other.w) / gap);
        }
        // The lamp is much farther away than one radius. Share its
        // directions and projected solid angles across the entire sphere.
        vec3 toLamp = vec3(-centre.x, ${diffuserY} - centre.y, -centre.z);
        sampleLamp(toLamp, lampDirections, lampWeights);
        pool = dot(lampWeights, vec3(lampDirections[0].y, lampDirections[1].y, lampDirections[2].y));
        vec3 offset = centre - cameraPosition;
        vec3 n = normalize(offset);
        vec3 axis = abs(n.y) > .96 ? vec3(0.,0.,1.) : vec3(0.,1.,0.);
        vec3 u = normalize(cross(n, axis)), v = cross(u, n);
        // Project the half vectors onto the tangent disk. The two axes
        // need not be perpendicular, particularly looking across the D.
        mat2x3 basis = mat2x3(u, v);
        vec2 left = normalize(lampDirections[0] - n) * basis;
        vec2 mid = normalize(lampDirections[1] - n) * basis;
        vec2 right = normalize(lampDirections[2] - n) * basis;
        vec3 across = vec3(0., 0., ${lamp.halfWidth});
        vec2 back = normalize(normalize(toLamp - across) - n) * basis;
        vec2 front = normalize(normalize(toLamp + across) - n) * basis;
        // Include the shoulder around the opal core. lampImage stores
        // covariance xx, yy, xy and the projected area factor for the filter.
        vec2 a = .47 * (right - left), b = .535 * (front - back);
        vec2 disk = position.xy * 1.09;
        lampOffset = disk - mix(mid, .5 * (left + right), .44);
        lampImage = vec4((a * a + b * b) / 3., (a.x * a.y + b.x * b.y) / 3.,
                         .735 * abs(a.x * b.y - a.y * b.x));
        float extent = r * inversesqrt(max(.01, 1. - r*r / dot(offset, offset)));
        eyeRay = offset + (u * disk.x + v * disk.y) * extent;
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
      flat in mat3 lampDirections;
      flat in vec3 lampWeights;
      flat in float pool, reachY;
      flat in vec4 lampImage;
      varying vec2 lampOffset;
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
        float mu = saturate(dot(-dir, n));
        Footprint fp = footprint(closest, n, ray, mu);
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
        // Resolve an HDR image smaller than a few pixels in display
        // linear light. Its coverage must not be tone mapped a second time.
        if (distant > 0.) {
          vec3 under = gl_FragColor.rgb;
          if (distant < 1.) {
            under = surface;
            #ifdef TONE_MAPPING
              under = toneMapping(under);
            #endif
          }
          vec3 peakWhite = max(under, vec3(.974, .963, .951));
          vec3 filtered = mix(under, peakWhite, lampCoverage(fp.pixel) * visible);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, filtered, distant);
        }
        #include <colorspace_fragment>
      }
    `
  }
  return material
}
