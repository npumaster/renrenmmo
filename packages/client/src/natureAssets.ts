import * as THREE from 'three';
import { SceneModelLoader } from './sceneModelLoader';
import meadowFlowers from './meadowFlowers.json';

export const NATURE_TREES = [
  'CommonTree_3', 'CommonTree_4', 'CommonTree_5',
  'Pine_4', 'Pine_5', 'GiantPine_4',
  'Birch_3', 'Birch_4', 'Birch_5',
  'DeadTree_3', 'DeadTree_4', 'DeadTree_5',
  'CherryBlossom_4', 'TwistedTree_2', 'TallThick_2',
] as const;

export const NATURE_ROCKS = [
  'Rock_Big_1', 'Rock_Big_2',
  'Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3', 'Rock_Medium_4',
  'Pebble_Round_1', 'Pebble_Round_2', 'Pebble_Round_3',
  'Pebble_Square_1', 'Pebble_Square_2', 'Pebble_Square_3',
] as const;

export const NATURE_PLANTS = [
  'Bush_Common', 'Bush_Common_Flowers', 'Bush_Large', 'Bush_Large_Flowers', 'Bush_Long_1',
  'Fern_1', 'Fern_2',
  'Mushroom_Common', 'Mushroom_Laetiporus', 'Mushroom_Oyster', 'Mushroom_RedCap',
  ...meadowFlowers,
  'Plant_1', 'Plant_2', 'Plant_3', 'Plant_4', 'Plant_5', 'Plant_6', 'Plant_7',
  'Grass_Common_Short', 'Grass_Common_Tall', 'Grass_Wide_Short', 'Grass_Wispy_Short',
] as const;

export interface NaturePart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  castsShadow: boolean;
}

export interface NatureVariant {
  parts: NaturePart[];
}

export interface NatureAssets {
  trees: ReadonlyMap<string, NatureVariant>;
  rocks: ReadonlyMap<string, NatureVariant>;
  plants: ReadonlyMap<string, NatureVariant>;
}

type NormalizeMode = 'height' | 'box';

function preparedMaterial(source: THREE.Material): THREE.Material {
  if (!(source instanceof THREE.MeshStandardMaterial)) return source;
  source.roughness = Math.max(source.roughness, 0.72);
  source.metalness = 0;
  if (source.alphaTest > 0 || /leav|grass|flower|fern|bush|plant/i.test(source.name)) {
    source.alphaTest = Math.max(0.22, source.alphaTest);
    source.transparent = false;
    source.depthWrite = true;
    source.side = THREE.DoubleSide;
  }
  source.needsUpdate = true;
  return source;
}

/** 把每个源模型归一到地面原点，运行时只需给高度或障碍物包围盒。 */
function variant(root: THREE.Object3D, mode: NormalizeMode): NatureVariant {
  root.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(root);
  const size = bounds.getSize(new THREE.Vector3());
  if (size.x <= 0 || size.y <= 0 || size.z <= 0) throw new Error(`${root.name} 没有有效包围盒`);
  const center = bounds.getCenter(new THREE.Vector3());
  const sx = mode === 'box' ? 1 / size.x : 1 / size.y;
  const sy = 1 / size.y;
  const sz = mode === 'box' ? 1 / size.z : 1 / size.y;
  const normalize = new THREE.Matrix4().makeScale(sx, sy, sz).multiply(
    new THREE.Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z),
  );
  const parts: NaturePart[] = [];
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !(object.geometry instanceof THREE.BufferGeometry)) return;
    const materials = (Array.isArray(object.material) ? object.material : [object.material]).map(preparedMaterial);
    parts.push({
      geometry: object.geometry.clone().applyMatrix4(normalize.clone().multiply(object.matrixWorld)),
      material: Array.isArray(object.material) ? materials : materials[0],
      castsShadow: mode === 'box' || materials.some((material) => /bark|trunk|wood/i.test(material.name)),
    });
  });
  if (parts.length === 0) throw new Error(`${root.name} 没有网格`);
  return { parts };
}

async function loadPack(file: string, names: readonly string[], mode: NormalizeMode): Promise<Map<string, NatureVariant>> {
  const { scene } = await new SceneModelLoader().loadAsync(`${import.meta.env.BASE_URL}models/nature/${file}.glb`);
  const result = new Map<string, NatureVariant>();
  for (const name of names) {
    const root = scene.getObjectByName(name);
    try {
      if (!root) throw new Error(`${file}.glb 缺少 ${name}`);
      result.set(name, variant(root, mode));
    } catch (error) {
      console.warn(`无法使用自然模型 ${name}，已跳过该造型。`, error);
    }
  }
  return result;
}

/** 独立加载各类素材，单个资源包失败不影响其他类别的精细模型。 */
export async function loadNatureAssets(): Promise<NatureAssets | null> {
  const optional = (file: string, names: readonly string[], mode: NormalizeMode) =>
    loadPack(file, names, mode).catch(error => {
      console.warn(`自然模型包 ${file} 加载失败，已使用备用场景。`, error);
      return new Map<string, NatureVariant>();
    });
  const [trees, rocks, plants] = await Promise.all([
    optional('trees', NATURE_TREES, 'height'),
    optional('rocks', NATURE_ROCKS, 'box'),
    optional('plants', NATURE_PLANTS, 'height'),
  ]);
  return trees.size || rocks.size || plants.size ? { trees, rocks, plants } : null;
}
