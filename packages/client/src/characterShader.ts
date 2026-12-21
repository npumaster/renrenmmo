import { ShaderChunk, type MeshStandardMaterial } from 'three';

// 每个关节矩阵需要四次 texelFetch。权重为零的通道无需读取，仍按原顺序计算位置、法线和切线。
// 四个通道独立判断，不假设素材的权重已排序。
const skinBase = ShaderChunk.skinbase_vertex.replace(
  /getBoneMatrix\( skinIndex\.([xyzw]) \)/g,
  'skinWeight.$1 != 0.0 ? getBoneMatrix( skinIndex.$1 ) : mat4( 0.0 )',
);

// 标准材质先取粗糙度，再取金属度和遮蔽。只复用同一张纹理的采样，保留各通道原有的强度和光照。
const metalness = ShaderChunk.metalnessmap_fragment.replace('texture2D( metalnessMap, vMetalnessMapUv )', 'texelRoughness');
const occlusion = ShaderChunk.aomap_fragment.replace('texture2D( aoMap, vAoMapUv )', 'texelRoughness');

function sharedChannels(material: MeshStandardMaterial): number {
  const map = material.roughnessMap;
  if (!map) return 0;
  return (map === material.metalnessMap ? 1 : 0) | (map === material.aoMap ? 2 : 0);
}

/** 只装到人物和衣物的材质副本上。换高清贴图会让同一材质重新选择着色器。 */
export function optimizeCharacterShader(material: MeshStandardMaterial): void {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '-character-' + sharedChannels(material);
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace('#include <skinbase_vertex>', skinBase);
    const shared = sharedChannels(material);
    if (!shared || !shader.fragmentShader.includes('#include <roughnessmap_fragment>')) return;
    if (shared & 1) shader.fragmentShader = shader.fragmentShader.replace('#include <metalnessmap_fragment>', metalness);
    if (shared & 2) shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', occlusion);
  };
}
