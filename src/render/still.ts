import * as THREE from 'three'
import { cachePixels } from './resolution.ts'

/** A stationary table can be reused while the balls roll. Preserve depth
 * along with colour so balls still fall behind jaws and below the slate.
 * Only allocate the extra surface on slow displays, below a memory cap. */
export function stillTable(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
  fixed: THREE.Object3D[], live: THREE.Object3D[]) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const matrix = new THREE.Matrix4(), size = new THREE.Vector2()
  let target: THREE.WebGLRenderTarget | undefined
  let valid = false, release = 0
  let preparation: 'cold' | 'pending' | 'ready' | 'unavailable' = 'cold'
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    depthFunc: THREE.AlwaysDepth,
    uniforms: { colour: { value: null as THREE.Texture | null }, depth: { value: null as THREE.Texture | null } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 1., 1.); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D colour, depth;
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy);
        gl_FragDepth = texelFetch(depth, p, 0).r;
        gl_FragColor = texelFetch(colour, p, 0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }))
  mesh.name = 'Stationary room and table'
  mesh.frustumCulled = mesh.visible = false
  mesh.renderOrder = -100
  scene.add(mesh)

  function dispose() {
    clearTimeout(release)
    release = 0
    target?.dispose()
    target = undefined
    mesh.material.uniforms.colour.value = mesh.material.uniforms.depth.value = null
    valid = false
  }
  renderer.domElement.addEventListener('webglcontextlost', () => {
    dispose()
    preparation = 'cold'
  })

  function available() {
    if (!gl.getExtension('EXT_color_buffer_float')) return false
    const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array
    return samples?.includes(4)
  }

  // The offscreen pass has a different colour transfer. Compile those
  // programs in idle time, never on the first rolling frame of a break.
  function prepare() {
    if (preparation !== 'pending' || gl.isContextLost()) return
    if (!available()) {
      preparation = 'unavailable'
      return
    }
    const probe = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType })
    const main = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(probe)
      const jobs = fixed.map(o => renderer.compileAsync(o, camera, scene))
      renderer.setRenderTarget(main)
      jobs.push(renderer.compileAsync(mesh, camera, scene))
      Promise.all(jobs).then(() => {
        if (preparation === 'pending') preparation = 'ready'
      }, () => { preparation = 'unavailable' })
    } catch {
      preparation = 'unavailable'
    } finally {
      renderer.setRenderTarget(main)
      probe.dispose()
    }
  }

  // A held key can update the projection without needing an eased camera
  // frame. Check the actual matrix before choosing a cached frame budget.
  function sameView(vp: THREE.Matrix4) {
    if (matrix.elements.every((v, i) => Math.abs(v - vp.elements[i]) < 1e-9)) return true
    valid = false
    matrix.copy(vp)
    return false
  }

  function draw(rolling: boolean, slow: boolean) {
    renderer.getDrawingBufferSize(size)
    if (target && (target.width !== size.x || target.height !== size.y)) dispose()
    // The first slow frames may arrive mid-shot with a stationary eye.
    // Queue the probe once, even if the player never moves the camera.
    if (slow && preparation === 'cold') {
      preparation = 'pending'
      if (window.requestIdleCallback) window.requestIdleCallback(prepare, { timeout: 1000 })
      else window.setTimeout(prepare, 100)
    }
    if (!slow || !rolling || preparation !== 'ready' || size.x * size.y > cachePixels) {
      if (target && !release) release = window.setTimeout(dispose, 4500)
      renderer.render(scene, camera)
      return
    }
    if (!target) target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(size.x, size.y),
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter
    })
    if (release) clearTimeout(release)
    release = 0
    if (!valid) {
      const visibility = live.map(o => o.visible)
      for (const part of live) part.visible = false
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      live.forEach((part, i) => { part.visible = visibility[i] })
      mesh.material.uniforms.colour.value = target.texture
      mesh.material.uniforms.depth.value = target.depthTexture
      valid = true
    }
    mesh.visible = true
    for (const part of fixed) part.visible = false
    renderer.render(scene, camera)
    for (const part of fixed) part.visible = true
    mesh.visible = false
  }
  return { sameView, draw, get ready() { return preparation === 'ready' } }
}
