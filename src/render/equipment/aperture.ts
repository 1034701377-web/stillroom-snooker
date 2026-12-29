import { HALF_LENGTH, POCKETS, type Pocket } from '../../game/table.ts'

// Mirror the six holes into one quarter of the bed. The mouth is the
// intersection of a circle and the half-plane beyond the slate's edge.
const rim = (p: Pocket) => `vec4(${p.x.toFixed(7)}, ${p.z.toFixed(7)}, ${p.r}, ${p.shelf})`
const axis = (p: Pocket) => `vec2(${p.nx.toFixed(8)}, ${p.nz.toFixed(8)})`
const middle = POCKETS[4], corner = POCKETS[5]

export const aperture = /* glsl */ `
  float pocketDepth(vec2 xz) {
    vec2 a = abs(xz);
    bool side = a.x < ${HALF_LENGTH / 2};
    vec4 hole = side ? ${rim(middle)} : ${rim(corner)};
    vec2 facing = side ? ${axis(middle)} : ${axis(corner)};
    vec2 d = a - hole.xy;
    return min(hole.z - length(d), hole.w + dot(d, facing));
  }
`
