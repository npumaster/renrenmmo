import * as THREE from 'three';
import { PACKED_OCCLUSION } from './surfaceDetails';
import { deinterleaveGeometry, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface Decoration {
  root: THREE.Object3D;
  x: number;
  z: number;
  area: string;
}

// 三个装饰包共用这四套贴图。只合并配套的颜色、切线法线和 ORM，木牌与书页保留独立材质。
const TRIMS = ['Furniture', 'Metal', 'Props', 'Cloth'];

function trimKey(m: THREE.Material | THREE.Material[]): string | undefined {
  if (!(m instanceof THREE.MeshStandardMaterial)) return;
  const { map, normalMap, roughnessMap } = m;
  if (!map || !normalMap || !roughnessMap || roughnessMap !== m.metalnessMap ||
      m.normalMapType !== THREE.TangentSpaceNormalMap || m.transparent || m.alphaTest ||
      (m.aoMap && (m.aoMap !== roughnessMap || m.aoMapIntensity !== PACKED_OCCLUSION)) ||
      roughnessMap.colorSpace !== THREE.NoColorSpace || roughnessMap.channel !== 0 ||
      m.color.getHex() !== 0xffffff || m.roughness !== 1 || m.side !== THREE.DoubleSide) return;
  return TRIMS.find(name => {
    const prefix = 'T_Trim_' + name;
    return map.name === prefix + '_BaseColor' && normalMap.name === prefix + '_Normal' &&
      roughnessMap.name === prefix + '_ORM';
  });
}

function materialGroup(mesh: THREE.Mesh): string {
  const m = mesh.material;
  if (Array.isArray(m)) return mesh.uuid;
  if (trimKey(m)) return 'trim';
  // 铁匠和集市的木牌使用相同的布面色图和家具 ORM，没有法线图。
  if (m instanceof THREE.MeshStandardMaterial && m.name === 'MI_WoodenSign' && !m.normalMap &&
      m.map?.name === 'T_Trim_Cloth_BaseColor' && m.roughnessMap?.name === 'T_Trim_Furniture_ORM' &&
      m.roughnessMap === m.metalnessMap) return 'sign';
  return m.uuid;
}

/** 只挑一个带顶点色的摊位部件和一个木牌。无顶点色的常规材质已随基础交互包出画。 */
export function marketPrograms(root: THREE.Object3D): Map<string, THREE.Mesh> {
  const models = new Map<string, THREE.Mesh>();
  root.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return;
    const key = materialGroup(child);
    if (key === 'sign' || (key === 'trim' && child.geometry.hasAttribute('color'))) models.set(key, child);
  });
  return models;
}

/** 每套贴图用三个采样器，最多 12 个，给环境反射和阴影留出 WebGL 2 纹理单元。 */
function trimMaterial(used: THREE.MeshStandardMaterial[]): THREE.MeshStandardMaterial {
  // 村庄使用四层，野外通常只用两层。复用第一层填满未用的采样器，让两地的
  // 着色程序一致。propLayer 只引用实际存在的层，纹理、采样次数与合批范围不变。
  const layers = TRIMS.map((_, i) => used[i] ?? used[0]);
  const material = layers[0].clone();
  // 合批已读取每层的 ORM。禁用默认 aoMap 采样，否则所有层会再乘一次第一层的遮蔽。
  material.aoMap = null;
  material.vertexColors = true;
  material.customProgramCacheKey = () => 'scene-props-' + layers.length;
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float propLayer; varying float vPropLayer;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPropLayer = propLayer;');
    let uniforms = 'varying float vPropLayer;\n';
    // 先求导再选贴图，保证三角形边缘的 mip 层级正确。使用独立采样器，避免移动端动态索引。
    let sample = `
      vec2 propDx = dFdx(vMapUv), propDy = dFdy(vMapUv);
      vec3 propNormal, propORM;
    `;
    layers.forEach((layer, i) => {
      const maps = ['map', 'normalMap', 'roughnessMap'] as const;
      const [color, normal, orm] = maps.map(key => {
        if (!i) return key;
        const name = key + i;
        shader.uniforms[name] = { value: layer[key] };
        uniforms += 'uniform sampler2D ' + name + ';\n';
        return name;
      });
      const condition = i === layers.length - 1 ? '' : `if (vPropLayer < ${i + .5})`;
      sample += `${i ? 'else ' : ''}${condition} {
        diffuseColor *= textureGrad(${color}, vMapUv, propDx, propDy);
        propNormal = textureGrad(${normal}, vMapUv, propDx, propDy).xyz;
        propORM = textureGrad(${orm}, vMapUv, propDx, propDy).rgb;
      }`;
    });
    shader.fragmentShader = uniforms + shader.fragmentShader
      .replace('#include <map_fragment>', sample)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * propORM.g;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * propORM.b;')
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= mix(1.0, propORM.r, ${PACKED_OCCLUSION});`)
      .replace('#include <normal_fragment_maps>', `
        vec3 mapN = propNormal * 2.0 - 1.0;
        mapN.xy *= normalScale;
        normal = normalize(tbn * mapN);
      `);
  };
  return material;
}

function decode(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(source.index);
  // glTF 使用量化整数。先解码再烘焙世界矩阵，避免坐标被截断。
  for (const [name, attribute] of Object.entries(source.attributes)) {
    // 装饰包的顶点色均为归一化的 8 位 RGBA，保留原精度和体积。
    if (name === 'color') {
      geometry.setAttribute(name, attribute);
      continue;
    }
    const values = new Float32Array(attribute.count * attribute.itemSize);
    for (let i = 0; i < attribute.count; i++)
      for (let c = 0; c < attribute.itemSize; c++)
        values[i * attribute.itemSize + c] = attribute.getComponent(i, c);
    geometry.setAttribute(name, new THREE.BufferAttribute(values, attribute.itemSize));
  }
  // 将交错存储的颜色转为独立属性，与下面补白的颜色格式一致。
  deinterleaveGeometry(geometry);
  return geometry;
}

function bake(mesh: THREE.Mesh, decoded: Map<THREE.BufferGeometry, THREE.BufferGeometry>, layer?: number): THREE.BufferGeometry {
  // 同一件摆设常在多个营地重复出现。只解码一次，世界变换始终写入独立副本。
  let source = decoded.get(mesh.geometry);
  if (!source) {
    source = decode(mesh.geometry);
    decoded.set(mesh.geometry, source);
  }
  const geometry = source.clone();
  if (layer !== undefined) {
    const count = geometry.attributes.position.count;
    geometry.setAttribute('propLayer', new THREE.BufferAttribute(new Uint8Array(count).fill(layer), 1));
    // 原来不使用顶点色的部件乘白色，不能染上相邻部件的颜色。
    if (!geometry.hasAttribute('color'))
      geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(count * 4).fill(255), 4, true));
  }
  return geometry.applyMatrix4(mesh.matrixWorld);
}

function instancesOf(meshes: THREE.Mesh[]): THREE.InstancedMesh {
  const first = meshes[0];
  const instances = new THREE.InstancedMesh(first.geometry, first.material, meshes.length);
  meshes.forEach((mesh, i) => instances.setMatrixAt(i, mesh.matrixWorld));
  instances.computeBoundingSphere();
  instances.receiveShadow = true;
  return instances;
}

/** 每个部件和每次合并之间允许让出主线程。调用方持有产物，全部完成后再换下原模型。 */
export function* buildPropBatches(decorations: readonly Decoration[]): Generator<THREE.Mesh | undefined> {
  const groups = new Map<string, THREE.Mesh[]>();
  const decoded = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  for (const d of decorations) {
    d.root.updateMatrixWorld(true);
    d.root.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      const key = d.area + ':' + materialGroup(o);
      const group = groups.get(key);
      if (group) group.push(o);
      else groups.set(key, [o]);
    });
    yield;
  }
  for (const meshes of groups.values()) {
    const first = meshes[0];
    if (meshes.every(m => m.geometry === first.geometry && m.material === first.material)) {
      yield instancesOf(meshes);
      continue;
    }
    const layers = new Map<string, THREE.MeshStandardMaterial>();
    const parts: THREE.BufferGeometry[] = [];
    for (const mesh of meshes) {
      const key = trimKey(mesh.material);
      let layer: number | undefined;
      if (key && mesh.material instanceof THREE.MeshStandardMaterial) {
        if (!layers.has(key)) layers.set(key, mesh.material);
        layer = [...layers.keys()].indexOf(key);
      }
      parts.push(bake(mesh, decoded, layer));
      yield;
    }
    const merged = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    if (!merged) {
      // 新素材顶点格式不兼容时保留各自的原模型。
      for (const mesh of meshes) yield instancesOf([mesh]);
      continue;
    }
    yield;
    merged.computeBoundingSphere();
    const root = new THREE.Mesh(merged, layers.size ? trimMaterial([...layers.values()]) : first.material);
    root.receiveShadow = true;
    yield root;
  }
}

export function disposePropBatch(root: THREE.Mesh): void {
  root.removeFromParent();
  if (root instanceof THREE.InstancedMesh) root.dispose();
  else {
    if (root.geometry.hasAttribute('propLayer')) (root.material as THREE.Material).dispose();
    root.geometry.dispose();
  }
}
