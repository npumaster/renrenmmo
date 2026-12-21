import { seamIndices } from './skinSeams';

/** 同一体型的皮肤分区共用顶点。后台只需要三角形编号与膝盖处的高度。 */
export interface BodySource {
  layers: { name: string; indices: Uint16Array }[];
  calf?: { heights: Float64Array; knee: number };
}

export function bodyKey(hidden: ReadonlySet<string>): string {
  return [...hidden].sort().join('/');
}

/** 保留源文件的绘制顺序，沿用图鉴的接缝和裤脚规则。 */
export function bodyIndices(source: BodySource, hidden: ReadonlySet<string>): Uint16Array {
  let size = 0;
  const exposed: number[] = [], covered: number[] = [];
  for (const { name, indices } of source.layers) {
    if (!hidden.has(name)) size += indices.length;
    if (hidden.size && name !== 'Skin') {
      const group = hidden.has(name) ? covered : exposed;
      for (const i of indices) group.push(i);
    }
  }
  const calf = source.calf;
  const seam = exposed.length ? seamIndices(exposed, covered,
    calf && hidden.has('Pants') && !hidden.has('Boots')
      ? { position: { getY: i => calf.heights[i] }, knee: calf.knee } : undefined) : [];
  const result = new Uint16Array(size + seam.length);
  let offset = 0;
  for (const { name, indices } of source.layers) {
    if (hidden.has(name)) continue;
    result.set(indices, offset);
    offset += indices.length;
    if (name === 'Skin') {
      result.set(seam, offset);
      offset += seam.length;
    }
  }
  return result;
}

export interface BodyJob {
  source: BodySource;
  covers: (readonly string[])[];
}

/** 按装备槽枚举可达组合。全露出的基础身体在首次装配时已经就绪。 */
export function prepareBodyIndices({ source, covers }: BodyJob): Map<string, Uint16Array> {
  const result = new Map<string, Uint16Array>();
  for (let mask = 1; mask < 1 << covers.length; mask++) {
    const hidden = new Set(covers.flatMap((names, slot) => mask & (1 << slot) ? names : []));
    result.set(bodyKey(hidden), bodyIndices(source, hidden));
  }
  return result;
}
