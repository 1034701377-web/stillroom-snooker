import { ShaderMaterial, type Texture } from 'three'
import { glassHeight } from '../room/paint.ts'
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
          vec2 bump = (sampleRGB.rg - .5) * .21;
          n = normalize(n + vec3(bump.x, .56 * bump.y, bump.y));
        #endif
        float up = max(n.y, 0.);
        vec3 key = vec3(world.x * .52, ${glassHeight}, 0.) - world;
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
          vec3 plane = world + r * ((${glassHeight} - world.y) / max(.025, r.y));
          vec2 d = abs(plane.xz) - vec2(1.42, .381);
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
            float reflection = ceiling * (.023 * exp(-.54*edge*edge));
            rgb = vec3(.013,.011,.0105) * (.37 + .83 * lambert + .37 * up);
            rgb += white * ((.003 + .019 * rim) * wall + reflection);
          #endif
          rgb *= light * (.82 + .18 * pool);
        #endif
        gl_FragColor = vec4(rgb, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}
