// Builds public/models/tshirt.glb from the source "T-shirt" model by Poly by Google
// (CC-BY 3.0, https://poly.pizza/m/bdOMzzh-fSl). See public/models/LICENSE.md.
//
// Usage: node scripts/build-shirt-model.mjs <source.glb> [out.glb]
//
// Pipeline: merge all primitives into one mesh (the source splits the surface
// into colored pattern patches) -> drop source materials -> center at origin,
// scale to 2 units tall, face +Z -> weld + smooth normals -> meshopt compress.
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { reorder, quantize, dedup, prune } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const [src, out = 'public/models/tshirt.glb'] = process.argv.slice(2);
if (!src) {
  console.error('Usage: node scripts/build-shirt-model.mjs <source.glb> [out.glb]');
  process.exit(1);
}

// Source model faces -Z with its front; rotate 180 deg about Y so the chest faces +Z.
const FLIP_TO_FRONT = true;
const TARGET_HEIGHT = 2;

const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]);
await MeshoptEncoder.ready;
io.registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const srcDoc = await io.read(src);
const tris = [];
for (const mesh of srcDoc.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const idx = prim.getIndices();
    const n = idx ? idx.getCount() : pos.getCount();
    const el = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      pos.getElement(idx ? idx.getScalar(i) : i, el);
      tris.push(el[0], el[1], el[2]);
    }
  }
}

const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < tris.length; i += 3) {
  for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], tris[i + a]);
    max[a] = Math.max(max[a], tris[i + a]);
  }
}
const center = min.map((m, a) => (m + max[a]) / 2);
const scale = TARGET_HEIGHT / (max[1] - min[1]);
const positions = new Float32Array(tris.length);
for (let i = 0; i < tris.length; i += 3) {
  let x = (tris[i] - center[0]) * scale;
  const y = (tris[i + 1] - center[1]) * scale;
  let z = (tris[i + 2] - center[2]) * scale;
  if (FLIP_TO_FRONT) {
    x = -x;
    z = -z;
  }
  positions[i] = x;
  positions[i + 1] = y;
  positions[i + 2] = z;
}

// Weld: merge vertices that share a position (source is unindexed flat triangles).
const WELD_GRID = 1e-4;
const keyToIndex = new Map();
const welded = [];
const indices = new Uint32Array(positions.length / 3);
for (let i = 0; i < positions.length; i += 3) {
  const key = [0, 1, 2].map((a) => Math.round(positions[i + a] / WELD_GRID)).join(',');
  let vi = keyToIndex.get(key);
  if (vi === undefined) {
    vi = welded.length / 3;
    keyToIndex.set(key, vi);
    welded.push(positions[i], positions[i + 1], positions[i + 2]);
  }
  indices[i / 3] = vi;
}

// Smooth, area-weighted vertex normals (gltf-transform's normals() is flat-shaded).
const nrm = new Float32Array(welded.length);
for (let t = 0; t < indices.length; t += 3) {
  const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
  const e1 = [0, 1, 2].map((k) => welded[b + k] - welded[a + k]);
  const e2 = [0, 1, 2].map((k) => welded[c + k] - welded[a + k]);
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  for (const v of [a, b, c]) for (let k = 0; k < 3; k++) nrm[v + k] += n[k];
}
for (let i = 0; i < nrm.length; i += 3) {
  const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1;
  nrm[i] /= l;
  nrm[i + 1] /= l;
  nrm[i + 2] /= l;
}

const doc = new Document();
const buffer = doc.createBuffer();
const position = doc.createAccessor().setType('VEC3').setArray(new Float32Array(welded)).setBuffer(buffer);
const normal = doc.createAccessor().setType('VEC3').setArray(nrm).setBuffer(buffer);
const index = doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer);
const material = doc
  .createMaterial('Fabric')
  .setBaseColorFactor([0.05, 0.05, 0.05, 1])
  .setRoughnessFactor(0.9)
  .setMetallicFactor(0)
  .setDoubleSided(true);
const prim = doc.createPrimitive().setAttribute('POSITION', position).setAttribute('NORMAL', normal).setIndices(index).setMaterial(material);
const mesh = doc.createMesh('Shirt').addPrimitive(prim);
const node = doc.createNode('Shirt').setMesh(mesh);
doc.createScene('Scene').addChild(node);

doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({
  method: EXTMeshoptCompression.EncoderMethod.QUANTIZE,
});

await doc.transform(
  dedup(),
  prune(),
  reorder({ encoder: MeshoptEncoder }),
  quantize(),
);

await io.write(out, doc);
const p = doc.getRoot().listMeshes()[0].listPrimitives()[0];
console.log(
  `wrote ${out}: ${p.getAttribute('POSITION').getCount()} verts, ${p.getIndices().getCount() / 3} tris`,
);
