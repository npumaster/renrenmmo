import type { InstancedBufferAttribute } from 'three';

/** 用实例下标标记 [first, end)。离屏时 WebGL 可能尚未上传上一帧，合并未提交的范围。 */
export function updateInstances(attribute: InstancedBufferAttribute, first: number, end: number): void {
  if (first >= end) return;
  let start = first * attribute.itemSize;
  let limit = end * attribute.itemSize;
  for (const range of attribute.updateRanges) {
    start = Math.min(start, range.start);
    limit = Math.max(limit, range.start + range.count);
  }
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(start, limit - start);
  attribute.needsUpdate = true;
}
