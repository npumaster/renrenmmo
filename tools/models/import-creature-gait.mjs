import fs from 'node:fs';
import path from 'node:path';
import { materialBatch, materialRoot } from './material-store.mjs';

const viewer = path.resolve(process.env.MATERIAL_VIEWER || path.dirname(materialRoot()));
const name = 'creatureGait.ts';
const source = fs.readFileSync(path.join(viewer, 'src/lib', name));
const batch = materialBatch(materialRoot(), [viewer]);
const out = batch.output(new URL('../../packages/client/src/', import.meta.url));
if (process.argv.includes('--check')) {
  if (!fs.readFileSync(out.file(name)).equals(source)) throw Error('怪物步态不同步：' + out.file(name));
} else out.write(name, source);
batch.commit();
