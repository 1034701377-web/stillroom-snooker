import { glassHeight } from '../room/paint.ts'

// Height above the cloth, accounting for the recess in the fixture.
export const diffuserY = glassHeight - .027

// One quadrature rule for the pigment, its mirror image and the shadow
// cast on the bed. Each column is the unit ray to one panel of glass.
export const sampleLamp = /* glsl */ `
  void sampleLamp(vec3 toLamp, out mat3 directions, out vec3 weights) {
    for (int j = 0; j < 3; j++) {
      vec3 L = toLamp + vec3(float(j - 1) * .965, 0., 0.);
      float inv = inversesqrt(dot(L, L));
      directions[j] = L * inv;
      weights[j] = L.y * inv * inv * inv;
    }
    weights *= vec3(.75, 1.08, .75);
  }
  void clothWeights(mat3 rays, inout vec3 weights) {
    weights *= vec3(rays[0].y, rays[1].y, rays[2].y);
    weights /= max(dot(weights, vec3(1.)), .0001);
  }
`
