import assert from 'node:assert/strict'
import test from 'node:test'
import { DoubleSide, Group, MeshBasicMaterial, Raycaster, Vector3 } from 'three'
import { POCKETS } from '../src/game/table.ts'
import { frameApron } from '../src/render/table/frame.ts'
import { Surface } from '../src/render/table/stock.ts'

test('the moulding clears the back of every pocket from slate to net', () => {
  const wood = new Surface()
  frameApron(wood)
  const mesh = wood.add(new Group(), 'Apron', new MeshBasicMaterial({ side: DoubleSide }))
  const ray = new Raycaster()
  for (const p of POCKETS) {
    const centre = Math.atan2(p.nz, p.nx)
    for (const y of [-.049, -.056, -.062, -.085, -.124]) {
      for (let i = -8; i <= 8; i++) {
        const angle = centre + i * Math.PI / 32
        ray.set(new Vector3(p.x, y, p.z), new Vector3(Math.cos(angle), 0, Math.sin(angle)))
        const [hit] = ray.intersectObject(mesh)
        assert.ok(hit && hit.distance >= p.r - 1e-6, `pocket ${p.x}, ${p.z} depth ${-y} at ${angle}`)
      }
    }
  }
})
