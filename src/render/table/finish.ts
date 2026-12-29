import { ShaderMaterial, type Texture } from 'three'
import { diffuserY, lamp } from '../light.ts'
import { clothColor } from './bed.ts'

// The table is fixed in world space. Project the same rectangular diffuser
// used by the balls onto each curved surface, with a different lobe for
// wool, waxed leather and lacquer. No point-light hotspot on the near rail.
export function finish(surface: 'walnut' | 'leather' | 'wool', grain: Texture) {
  return new ShaderMaterial({
    uniforms: { grain: { value: grain }, tint: { value: clothColor } },
    defines: { [surface.toUpperCase()]: 1 },
    vertexColors: true,
    polygonOffset: surface === 'walnut',
    polygonOffsetFactor: .65,
    vertexShader: /* glsl */ `
      varying vec3 world, surfaceNormal;
      varying vec2 st;
      varying float light;
      void main() {
        world = position;
        surfaceNormal = normal;
        st = uv;
        light = color.r;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 world, surfaceNormal;
      varying vec2 st;
      varying float light;
      uniform sampler2D grain;
      uniform vec3 tint;
      void main() {
        vec3 sampleRGB = texture2D(grain, st).rgb;
        vec3 eye = normalize(cameraPosition - world);
        vec3 n = normalize(surfaceNormal);
        #ifdef LEATHER
          vec2 bump = (sampleRGB.rg - .5) * .36;
          n = normalize(n + vec3(bump.x, .56 * bump.y, bump.y));
        #endif
        float up = max(n.y, 0.);
        vec3 key = vec3(world.x * .52, ${diffuserY}, 0.) - world;
        float lambert = max(0., dot(n, normalize(key)));
        float pool = 1. - .44 * smoothstep(.22, 1.92, abs(world.x));
        float grazing = 1. - max(0., dot(n, eye));
        vec3 rgb;
        #ifdef WOOL
          float fibre = clamp(1. + .95 * (sampleRGB.r - .735), .62, 1.31);
          rgb = tint * light * fibre * (.29 + pool * (1.23 * lambert + .145 * up)) +
            vec3(.002, .003, .0018) * light;
          rgb *= .85 + .15 * grazing;
        #else
          vec3 r = reflect(-eye, n);
          vec3 plane = world + r * ((${diffuserY} - world.y) / max(.025, r.y));
          vec2 d = abs(plane.xz) - vec2(${lamp.halfLength}, ${lamp.halfWidth});
          float edge = length(max(d, vec2(0.)));
          float ceiling = smoothstep(.025, .47, r.y);
          float rim = pow(grazing, 4.);
          vec3 white = vec3(1., .919, .808);
          float wall = .21 + .79 * smoothstep(-.04, .56, r.y);
          #ifdef WALNUT
            float reflection = ceiling * (.115 * exp(-.93*edge*edge) + .148 * (1.-smoothstep(0.,.27,edge)));
            float figure = smoothstep(.012, .105, sampleRGB.r);
            vec3 varnish = mix(vec3(.92,.77,.57), vec3(.97,.87,.72), figure);
            rgb = sampleRGB * (.25 + 1.15 * lambert + .47 * up) * vec3(1.08,.9,.79);
            rgb += varnish * wall * (.003 + .031 * rim) * (.75 + .25 * figure);
            rgb += white * (.46 + rim) * reflection * (.74 + .26 * figure);
          #else
            float reflection = ceiling * (.031 * exp(-.54*edge*edge));
            rgb = vec3(.016,.012,.010) * (.42 + .82 * lambert + .34 * up);
            rgb *= 1. - min(.34, length(bump) * 3.);
            rgb += white * ((.003 + .027 * rim) * wall + reflection);
            // A shallow groove in the leather and waxed thread. Average
            // the stitches into a faint line before they get sub-pixel.
            float x = st.x * 13.;
            float across = abs(st.y - 2.685);
            float px = max(.0005, fwidth(st.y));
            float groove = 1. - smoothstep(.009, .024 + .5 * px, across);
            float thread = clamp((.0068 - across) / px + .5, 0., min(1., .0136 / px));
            float len = max(.01, fwidth(x));
            float dash = clamp((.365 - abs(fract(x) - .5)) / len + .5, 0., 1.);
            float stitch = thread * mix(dash, .73, smoothstep(.4, 1., len));
            rgb *= 1. - .58 * groove * min(1., .034 / px);
            rgb += vec3(.077, .051, .031) * stitch;
          #endif
          rgb *= light * (.82 + .18 * pool);
          #ifdef LEATHER
            // Soft return off the cloth at the seam with the lower binding.
            rgb += vec3(.0052,.0037,.0032) * (1. - smoothstep(0., .023, world.y))
              * (1. - smoothstep(.1, .36, light));
          #endif
        #endif
        gl_FragColor = vec4(rgb, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}

/** Recessed, tapered pocket. Filter the two tilted sets of cords before
 * the overhead view reduces a whole diamond to a couple of pixels. */
export function pocketLining() {
  return new ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 bag;
      void main() {
        bag = vec2(uv.x, -position.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 bag;
      void main() {
        vec2 threads = vec2(bag.x * 15.) + vec2(1.,-1.) * (bag.y - .018) * 34.;
        vec2 edge = max(fwidth(threads), vec2(.001));
        vec2 dist = abs(fract(threads + .5) - .5);
        vec2 cord = clamp((vec2(.064) - dist) / edge + .5, vec2(0.), vec2(1.));
        cord = mix(cord, vec2(.128), smoothstep(vec2(.48), vec2(.99), edge));
        float weave = max(cord.x, cord.y) + .26 * min(cord.x, cord.y);
        float light = (1. - smoothstep(.025, .104, bag.y)) * smoothstep(.017, .035, bag.y);
        vec3 rgb = vec3(.0055, .004, .0031) * (1. - smoothstep(0., .055, bag.y));
        rgb += vec3(.022,.016,.011) * light * weave;
        gl_FragColor = vec4(rgb, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}
