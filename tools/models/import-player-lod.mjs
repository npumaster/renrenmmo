import fs from 'node:fs';
import path from 'node:path';
import { materialBatch, materialRoot } from './material-store.mjs';

const viewer = path.resolve(process.env.MATERIAL_VIEWER || path.dirname(materialRoot()));
const batch = materialBatch(materialRoot(), [viewer]);
const output = batch.output(new URL('../../packages/client/src/', import.meta.url));
for (const file of ['playerLod.ts', 'playerLodSimplify.ts', 'playerLodWorker.ts']) {
  const source = fs.readFileSync(path.join(viewer, 'src/lib', file));
  if (process.argv.includes('--check')) {
    if (!fs.readFileSync(output.file(file)).equals(source)) throw Error('人物远景规则不同步 ' + file);
  } else output.write(file, source);
}
batch.commit();
