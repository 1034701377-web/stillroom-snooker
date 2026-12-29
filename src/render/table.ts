import { Group, ShaderChunk, MeshLambertMaterial, MeshStandardMaterial, MeshPhysicalMaterial, type Vector3 } from 'three'
import { glassHeight } from './room/paint.ts'
import { bed, clothColor } from './table/bed.ts'
import { frame } from './table/frame.ts'
import { pocket } from './table/pockets.ts'
import { rails } from './table/rails.ts'
import { brushed, hide, stock, walnut, wool } from './table/stock.ts'

export function createTable() {
  const group = new Group()
  group.name = 'Tournament table'
  const parts = stock()
  const nap = wool()
  bed(group, parts, nap)
  const ends = rails(parts)
  ends.forEach(({ to }, i) => pocket(parts, to, ends[(i + 1) % ends.length].from))
  const aboveLegs = frame(group, parts)

  const cushions = parts.cloth.add(group, 'Cushions', new MeshStandardMaterial({
    ...nap, color: clothColor, vertexColors: true
  }))
  cushions.material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 world = cameraPosition - vViewPosition * mat3(viewMatrix);
      float end = smoothstep(.18, 1.78, abs(world.x));
      outgoingLight = totalDiffuse * mix(.87, .56, end) + .16 * totalSpecular
                    + diffuseColor.rgb * .23;
      #include <opaque_fragment>
    `)
  }
  parts.lining.add(group, 'Pocket wells', new MeshLambertMaterial({
    color: 0x09080a, vertexColors: true
  }))
  const timber = parts.walnut.add(group, 'French polish', new MeshPhysicalMaterial({
    ...walnut(), roughness: .56, clearcoat: .43, clearcoatRoughness: .155, vertexColors: true,
    // Keep steep, subpixel faces on the leg blocks behind the cloth under MSAA.
    polygonOffset: true, polygonOffsetFactor: .65
  }))
  parts.maple.add(group, 'Stringing', new MeshStandardMaterial({
    color: 0x624e3e, roughness: .56, vertexColors: true
  }))
  const metal = parts.brass.add(group, 'Brushed brass', new MeshStandardMaterial({
    map: brushed(), color: 0xcf9e61, metalness: .77, roughness: .265, vertexColors: true
  }))
  const leather = parts.leather.add(group, 'Pocket leathers', new MeshStandardMaterial({
    normalMap: hide(), color: 0x171518, roughness: .52, vertexColors: true
  }))
  // Correct the central probe's parallax on the rail. In the overhead view
  // the diffuser is inside the cushion rectangle, not directly above the wood.
  for (const mesh of [timber, leather]) {
    mesh.material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>',
        ShaderChunk.envmap_physical_pars_fragment.replace('vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );', `
          vec3 world = cameraPosition - vViewPosition * mat3(viewMatrix);
          vec3 plane = world + reflectVec * ((${glassHeight} - world.y) / max(.1, reflectVec.y));
          float upper = smoothstep(.1, .44, reflectVec.y);
          vec3 lookup = mix(reflectVec, normalize(plane), upper);
          vec4 envMapColor = textureCubeUV(envMap, envMapRotation * lookup, roughness);
          envMapColor.rgb *= mix(.24, .76, upper) * (1. - .82 * smoothstep(.235, .44, roughness));
        `))
    }
  }
  // Project the bounds of all eight legs up to the bed. If every
  // projection fits under solid cloth, skip their indices in both batches.
  function setEye(eye: Vector3) {
    const t = .84 / (.84 + eye.y)
    const x = Math.abs(eye.x), z = Math.abs(eye.z)
    const hidden = 1.73 + (x - 1.73) * t < 1.74 && .84 + (z - .84) * t < .98 &&
      .39 - (x + .39) * t > .06
    timber.geometry.setDrawRange(0, hidden ? aboveLegs.walnut : Infinity)
    metal.geometry.setDrawRange(0, hidden ? aboveLegs.brass : Infinity)
  }
  return { group, setEye }
}
