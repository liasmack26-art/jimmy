// Entfernt Draco-Kompression und WebP-Texturen aus einem GLB (Quest-Lader hat keinen Draco-Decoder).
// Aufruf: node entpacke.mjs <ein.glb> <aus.glb>
// Braucht (in einem eigenen Werkzeug-Ordner per npm installiert, NODE_PATH darauf zeigen lassen):
//   @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions draco3dgltf sharp meshoptimizer
// Optional SIMPLIFY=0.5 -> Geometrie per weld+simplify ausduennen (fuer zu grosse Modelle).
// Ergebnis: nur Kern-glTF + harmlose Material-Erweiterungen, Texturen als PNG (mit Alpha) oder JPEG.
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.env.GT_DIR || process.cwd(), 'x.js'));
const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS } = require('@gltf-transform/extensions');
const { prune, dedup, weld, simplify } = require('@gltf-transform/functions');
const { MeshoptSimplifier } = require('meshoptimizer');
const draco3d = require('draco3dgltf');
const sharp = require('sharp');

const [ein, aus] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
});
const doc = await io.read(ein);
for (const tex of doc.getRoot().listTextures()) {
  const mt = tex.getMimeType();
  if (mt === 'image/webp' || mt === 'image/avif' || mt === 'image/ktx2') {
    const img = sharp(Buffer.from(tex.getImage()));
    const meta = await img.metadata();
    const png = meta.hasAlpha;
    const buf = png ? await img.png().toBuffer() : await img.jpeg({ quality: 88 }).toBuffer();
    tex.setImage(new Uint8Array(buf)).setMimeType(png ? 'image/png' : 'image/jpeg');
    if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.(webp|avif|ktx2)$/i, png ? '.png' : '.jpg'));
  }
}
for (const ext of doc.getRoot().listExtensionsUsed()) {
  if (['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'EXT_texture_webp', 'EXT_texture_avif',
       'KHR_texture_basisu'].includes(ext.extensionName)) ext.dispose();
}
const ratio = parseFloat(process.env.SIMPLIFY || '0');
if (ratio > 0 && ratio < 1) {
  // Geometrie ausduennen (ohne Kompressions-Erweiterung), nur wenn das Modell sonst zu gross ist
  await MeshoptSimplifier.ready;
  await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.002 }));
}
await doc.transform(dedup(), prune());
await io.write(aus, doc);
console.log('ok', aus);
