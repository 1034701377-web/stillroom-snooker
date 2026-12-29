// Dimensions in metres. The case, its image in the balls and the light
// seen by the rails share the same aperture, independent of the camera.
export const diffuserY = .949
export const lamp = {
  halfLength: 1.14, halfWidth: .237,
  end: .072, side: .033, endDrop: .057, sideDrop: .037,
  finStart: .64, pitch: .105, finWidth: .008, finDepth: .0015, fins: 5
} as const

// One quadrature rule for the pigment, its mirror image and the shadow
// cast on the bed. Each column is the unit ray to one panel of glass.
export const sampleLamp = /* glsl */ `
  void sampleLamp(vec3 toLamp, out mat3 directions, out vec3 weights) {
    for (int j = 0; j < 3; j++) {
      vec3 L = toLamp + vec3(float(j - 1) * .90, 0., 0.);
      float inv = inversesqrt(dot(L, L));
      directions[j] = L * inv;
      weights[j] = L.y * inv * inv * inv;
    }
    // Keep the centre and baulk irradiance steady under the lower lamp.
    weights *= vec3(.49, .545, .49);
  }
  void clothWeights(mat3 rays, inout vec3 weights) {
    weights *= vec3(rays[0].y, rays[1].y, rays[2].y);
    weights /= max(dot(weights, vec3(1.)), .0001);
  }
`
