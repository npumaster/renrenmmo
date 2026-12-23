import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyMap, generateMap } from '@mmo/shared';
import type { GameMap } from '@mmo/shared';
import { timberTree } from '../src/forestScene';
import { veinBed } from '../src/isleOre';
import { createLandscape } from '../src/landscape';
import { LandscapeChunks } from '../src/landscapeChunks';
import { loadNatureAssets, NATURE_PLANTS, NATURE_ROCKS, NATURE_TREES } from '../src/natureAssets';
import { clipShadowFrustum, Scenery, SceneryResources } from '../src/scenery';
import { ScenePrograms } from '../src/renderer';
import { SurfaceDetails } from '../src/surfaceDetails';
import { VillageBuildings } from '../src/villageBuildings';
import { ValleyLight } from '../src/valleyLight';

afterEach(() => vi.restoreAllMocks());

function useModelFiles(missing?: string) {
  const loader = new GLTFLoader().register(parser => {
    parser.loadTextureImage = async () => new THREE.Texture();
    return { name: 'test-texture' };
  });
  return vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async url => {
    if (missing && url.endsWith(missing)) throw new Error('模拟资源包加载失败');
    const file = new URL('../public/models/' + url.split('models/').at(-1), import.meta.url);
    return loader.parseAsync(Uint8Array.from(readFileSync(file)).buffer, '');
  });
}

describe('地图精细模型', () => {
  it('碎石用带实例色的实际网格等待空闲，区块销毁时撤销代表', () => {
    const programs = new ScenePrograms({ domElement: new EventTarget(), compile: vi.fn(), getContext: vi.fn(), info: { programs: [] } });
    const queue = vi.spyOn(programs, 'queueWhenIdle'), cancel = vi.spyOn(programs, 'cancel');
    const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
    const scenery = new Scenery(null, programs);
    for (const x of [3, 45]) scenery.add('pebble', [x, 0, 2], [1, 1, 1], 0x665533);
    scenery.build(resources);
    const mesh = scenery.group.children[0] as THREE.InstancedMesh;
    expect(mesh.instanceColor).toBeTruthy();
    expect(queue).toHaveBeenCalledExactlyOnceWith('landscape-pebble', mesh);
    scenery.dispose();
    expect(cancel).toHaveBeenCalledWith(mesh);
    programs.clear();
    resources.dispose();
  });

  it('岩石用实际实例材质预热，区块先离场则撤销', async () => {
    useModelFiles();
    const nature = await loadNatureAssets();
    const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
    const compile = vi.fn(() => new Set<THREE.Material>());
    const programs = new ScenePrograms({ domElement: new EventTarget(), compile, getContext: vi.fn(), info: { programs: [] } });
    const load = () => {
      const scenery = new Scenery(nature, programs);
      expect(scenery.addNature('rock', NATURE_ROCKS[0], [2, 0, 3], [1, 1, 1], 0)).toBe(true);
      scenery.build(resources);
      return scenery;
    };
    const scene = new THREE.Scene(), camera = new THREE.Camera();
    load().dispose();
    for (let i = 0; i < 18; i++) programs.update(scene, camera);
    expect(compile).not.toHaveBeenCalled();
    const current = load();
    for (let i = 0; i < 3; i++) programs.update(scene, camera);
    expect(compile).toHaveBeenCalledExactlyOnceWith(current.group.children[0], camera, scene);
    current.dispose();
    programs.clear();
    resources.dispose();
  });

  it('主相机移动和日月换向后，只剔除连影子都看不到的投影者，保留光源自身的裁剪', () => {
    const light = new THREE.DirectionalLight();
    Object.assign(light.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 100 });
    light.shadow.camera.updateProjectionMatrix();
    const view = new THREE.Frustum(), shadow = light.shadow.getFrustum();
    const slope = { x: 1, z: 0 };
    clipShadowFrustum(shadow, view, slope);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 50);
    const refresh = (x: number) => {
      camera.position.set(x, 20, 0);
      camera.up.set(0, 0, -1);
      camera.lookAt(x, 0, 0);
      camera.updateMatrixWorld();
      view.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      light.position.set(slope.x * 30, 30, 0);
      light.updateMatrixWorld();
      light.shadow.updateMatrices(light);
    };
    const caster = new THREE.SkinnedMesh();
    caster.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), .25);
    const draws = (x: number) => {
      caster.position.x = x;
      caster.updateMatrixWorld();
      return caster.intersectsFrustum(light.shadow.getFrustum());
    };
    refresh(0);
    expect(draws(0)).toBe(true);
    expect(view.intersectsObject(caster)).toBe(true);
    expect(draws(4)).toBe(true);
    expect(view.intersectsObject(caster)).toBe(false);
    expect(draws(-4)).toBe(false);
    expect(draws(-1.6)).toBe(true); // 阴影过滤余量
    slope.x = -1;
    refresh(0);
    expect(draws(-4)).toBe(true);
    expect(draws(4)).toBe(false);
    refresh(4);
    expect(draws(4)).toBe(true);
    refresh(50);
    expect(draws(50)).toBe(false);
    expect(view.intersectsObject(caster)).toBe(true);
    expect(caster.boundingSphere.center.toArray()).toEqual([0, 4, 0]);
  });

  it('固定区块跳过重复矩阵遍历，新增实例、移动父级或重新挂载后能刷新', () => {
    const scenery = new Scenery(), scene = new THREE.Scene(), parent = new THREE.Group();
    const mesh = new THREE.Mesh(), other = new THREE.Mesh();
    const update = vi.spyOn(mesh, 'updateMatrixWorld');
    scene.add(scenery.group);
    scenery.group.add(mesh);
    scene.updateMatrixWorld();
    scene.updateMatrixWorld();
    expect(update).toHaveBeenCalledTimes(1);
    other.position.y = 2;
    scenery.group.add(other);
    scene.updateMatrixWorld();
    expect(other.matrixWorld.elements[13]).toBe(2);
    scene.position.x = 3;
    scene.updateMatrixWorld();
    expect(mesh.matrixWorld.elements[12]).toBe(3);
    parent.add(scenery.group);
    parent.position.x = 5;
    parent.updateMatrixWorld();
    expect(other.matrixWorld.elements[12]).toBe(5);
    expect(update).toHaveBeenCalledTimes(4);
    scenery.dispose();
  });

  it('同一种子的两处大红花改种浅杏和淡紫花丛，相邻的单株位置不变', async () => {
    useModelFiles();
    vi.spyOn(THREE.TextureLoader.prototype, 'load').mockReturnValue(new THREE.Texture());
    const nature = (await loadNatureAssets())!;
    const texture = new THREE.Texture();
    const landscape = createLandscape(emptyMap(96, 42), { wood: texture, dirt: texture, stone: texture, grass: texture }, nature);
    const matrix = new THREE.Matrix4();
    const cells = new Map<string, string>();
    const flowers = new Map([...nature.plants].filter(([name]) => name.startsWith('Flower_'))
      .map(([name, model]) => [model.parts[0].geometry, name]));
    landscape.group.traverse(mesh => {
      if (!(mesh instanceof THREE.InstancedMesh)) return;
      const name = flowers.get(mesh.geometry);
      if (!name) return;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        const { x, z } = new THREE.Vector3().setFromMatrixPosition(matrix).floor();
        cells.set(`${x},${z}`, name);
      }
    });
    landscape.dispose();
    expect(cells.get('89,68')).toBe('Flower_1_Group');
    expect(cells.get('94,54')).toBe('Flower_2_Group');
    expect(cells.get('22,77')).toBe('Flower_7_Single');
  });

  it('拉远镜头和降低画质都保留同一套真实树木、岩石和花草实例', async () => {
    useModelFiles();
    vi.spyOn(THREE.TextureLoader.prototype, 'load').mockReturnValue(new THREE.Texture());
    const nature = (await loadNatureAssets())!;
    expect(nature.trees.size).toBe(NATURE_TREES.length);
    expect(nature.rocks.size).toBe(NATURE_ROCKS.length);
    expect(nature.plants.size).toBe(NATURE_PLANTS.length);
    const map: GameMap = { ...emptyMap(64, 42), obstacles: [
      { kind: 'tree', x: 30, z: 32, w: 1, d: 1, h: 5 },
      { kind: 'rock', x: 35, z: 32, w: 2, d: 2, h: 2 },
    ] };
    const texture = new THREE.Texture();
    const scene = createLandscape(map, { wood: texture, dirt: texture, stone: texture, grass: texture }, nature);
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 500);
    const sample = (distance: number, reduced: boolean) => {
      camera.position.set(32, distance * .8, 32 + distance * .6);
      camera.lookAt(32, 0, 32);
      scene.setReducedDetail(reduced);
      scene.update(camera, 1, { x: 32, z: 32 }, .016);
      const batches: THREE.InstancedMesh[] = [];
      scene.group.traverseVisible(node => { if (node instanceof THREE.InstancedMesh) batches.push(node); });
      return batches;
    };
    const near = sample(16, false);
    const far = sample(88, false);
    for (const models of [nature.trees, nature.rocks, nature.plants]) {
      const shapes = new Set([...models.values()].flatMap(model => model.parts.map(part => part.geometry)));
      expect(far.some(mesh => shapes.has(mesh.geometry))).toBe(true);
    }
    expect(near.length).toBeGreaterThan(0);
    expect(near.every(mesh => far.includes(mesh))).toBe(true);
    expect(far.every(mesh => mesh.frustumCulled && mesh.boundingSphere)).toBe(true);
    expect(sample(88, true).map(mesh => mesh.id)).toEqual(far.map(mesh => mesh.id));
    scene.dispose();
  });

  it('屏幕边缘保留能向画面内投影的物件，连投影都出屏后才整批裁剪', () => {
    const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
    const scenery = new Scenery();
    scenery.add('wood', [0, 5, 0], [1, 10, 1], 0xffffff);
    scenery.build(resources);
    const mesh = scenery.group.children[0] as THREE.InstancedMesh;
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 50);
    const lookAt = (x: number, z: number) => {
      camera.position.set(x, 20, z);
      camera.lookAt(x, 0, z);
      camera.updateMatrixWorld();
      const view = new THREE.Frustum().setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      scenery.update(view);
      return view;
    };
    expect(lookAt(5, -4).intersectsBox(mesh.boundingBox!)).toBe(false);
    expect(mesh.visible).toBe(true);
    lookAt(12, -4);
    expect(mesh.visible).toBe(false);
    lookAt(0, 0);
    expect(mesh.visible).toBe(true);
    scenery.dispose();
    resources.dispose();
  });

  it('单个资源包失败不影响其他类别，缺失的模型允许单独回退', async () => {
    useModelFiles('rocks.glb');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nature = (await loadNatureAssets())!;
    const scenery = new Scenery(nature);
    expect(scenery.addNature('tree', NATURE_TREES[0], [0, 0, 0], [1, 1, 1], 0)).toBe(true);
    expect(scenery.addNature('rock', NATURE_ROCKS[0], [1, 0, 0], [1, 1, 1], 0)).toBe(false);
    expect(nature.plants.size).toBe(NATURE_PLANTS.length);
  });

  it('远端可见房屋使用完整外观，靠近才加载室内，进出屋保留遮挡处理', async () => {
    const loads = useModelFiles();
    const house = generateMap(20261127).obstacles.find(o => o.kind === 'house')!;
    const buildings = new VillageBuildings([house]);
    const placeholder = buildings.group.children[0];
    const { x, z } = placeholder.position;
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 500);
    camera.position.set(x, 60, z + 100);
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld();
    const view = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const outside = { x, z: z + 35 };
    await loads.mock.results[0].value;
    buildings.update(camera, view, outside, .1);
    const exterior = buildings.group.getObjectByName(house.houseId)!;
    expect(placeholder.visible).toBe(false);
    expect(exterior.visible).toBe(true);
    expect(exterior.children.find(child => child.name.startsWith('details'))?.visible).toBe(true);
    expect(loads).toHaveBeenCalledTimes(1);
    buildings.update(camera, view, { x, z }, .1);
    await loads.mock.results[1].value;
    for (let i = 0; i < 8; i++) buildings.update(camera, view, { x, z }, .1);
    const roof = exterior.children.find(child => child.name.startsWith('roof'))!;
    const interior = buildings.group.children.find(child => child !== exterior && child !== placeholder)!;
    expect(roof.visible).toBe(false);
    expect(interior.visible).toBe(true);
    buildings.update(camera, view, outside, .1);
    expect(interior.visible).toBe(false);
    expect(roof.visible).toBe(true);
    expect(exterior.visible).toBe(true);
    expect(placeholder.visible).toBe(false);
    buildings.dispose();
  });

  it('后台分帧预取，可见区插队并一次完成，离场取消未挂载的区块', () => {
    let time = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => time);
    const frustum = new THREE.Frustum(), player = { x: 32, z: 32 };
    const point = new THREE.Vector3(-100, 1, 32);
    vi.spyOn(frustum, 'intersectsBox').mockImplementation(box => box.containsPoint(point));
    const events: string[] = [];
    const chunks = new LandscapeChunks(320, () => new Scenery(), undefined, function* (_chunk, x, z) {
      const key = x + ',' + z;
      try {
        events.push('开始' + key);
        time += 2;
        yield;
        events.push('完成' + key);
        time += 2;
        yield;
        events.push('挂载' + key);
      } finally {
        events.push('结束' + key);
      }
    });
    chunks.update(frustum, player);
    expect(events).toEqual(['开始0,0']);
    point.x = 288;
    chunks.update(frustum, player);
    expect(events.slice(1)).toEqual(['开始4,0', '完成4,0', '挂载4,0', '结束4,0']);
    point.x = -100;
    chunks.update(frustum, player);
    expect(events.at(-1)).toBe('完成0,0');
    chunks.dispose();
    expect(events.at(-1)).toBe('结束0,0');
    expect(events).not.toContain('挂载0,0');
  });

  it('整排离场立即隐藏，每帧只释放一个，重新入画可复用尚未释放的区块', () => {
    const frustum = new THREE.Frustum(), point = new THREE.Vector3(32, 1, 32);
    vi.spyOn(frustum, 'intersectsBox').mockImplementation(box => box.containsPoint(point));
    const loaded: Scenery[] = [], released: Scenery[] = [];
    const chunks = new LandscapeChunks(512, () => {
      const chunk = new Scenery();
      const dispose = chunk.dispose.bind(chunk);
      vi.spyOn(chunk, 'dispose').mockImplementation(() => { released.push(chunk); dispose(); });
      loaded.push(chunk);
      return chunk;
    });
    const look = (x: number) => {
      point.x = x;
      chunks.update(frustum, { x, z: 32 }, { x: 0, z: 0 });
    };
    look(32); look(96); look(160);
    const [first, middle, third] = loaded;
    look(480);
    expect(released).toEqual([first]);
    expect(middle.group.visible).toBe(false);
    expect(third.group.visible).toBe(false);
    look(96);
    expect(middle.group.visible).toBe(true);
    expect(released).toEqual([first, loaded[3]]);
    chunks.dispose();
    for (const chunk of loaded) expect(chunk.dispose).toHaveBeenCalledOnce();
  });

  it('全图区块优先加载镜头照到的远端，移出视野后释放，原核心区也动态加载', () => {
    const loaded = new Map<string, Scenery>();
    const chunks = new LandscapeChunks(512, (x, z) => {
      const scenery = new Scenery();
      loaded.set(`${x}:${z}`, scenery);
      return scenery;
    });
    const camera = new THREE.OrthographicCamera(-8, 8, 8, -8, 1, 100);
    const look = (x: number, z: number) => {
      camera.position.set(x, 80, z);
      camera.lookAt(x, 0, z);
      camera.updateMatrixWorld();
      return new THREE.Frustum().setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
    };
    const player = { x: 32, z: 32 };
    chunks.update(look(288, 32), player);
    expect([...loaded.keys()]).toEqual(['4:0']);
    const release = vi.spyOn(loaded.get('4:0')!, 'dispose');
    chunks.update(look(160, 160), player);
    expect(release).toHaveBeenCalledOnce();
    expect(loaded.has('2:2')).toBe(true);
    chunks.update(look(32, 32), player);
    expect(loaded.has('0:0')).toBe(true);
    chunks.dispose();
  });

  it('724 米地图只扫描末行末列的 20 米高度，所有裁剪包围盒有限', () => {
    const map = generateMap(20261127), frustum = new THREE.Frustum();
    const boxes: THREE.Box3[] = [];
    vi.spyOn(frustum, 'intersectsBox').mockImplementation(box => { boxes.push(box); return false; });
    const chunks = new LandscapeChunks(map.size, () => new Scenery(), map.expansion!.elevation);
    chunks.update(frustum, { x: 710, z: 710 });
    expect(boxes).toHaveLength(12 * 12);
    expect(boxes.every(box => [...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite))).toBe(true);
    const edge = boxes.at(-1)!;
    expect(edge.max.x - edge.min.x).toBeLessThan(64);
    expect(edge.max.z - edge.min.z).toBeLessThan(64);
    chunks.dispose();
  });

  it('卸载一个区块不会销毁另一区块使用的几何与材质', () => {
    const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
    const create = (x: number) => {
      const scenery = new Scenery();
      scenery.add('stone', [x, 0, 0], [1, 1, 1], 0xffffff);
      scenery.build(resources);
      expect(scenery.group.children).toHaveLength(1);
      return scenery;
    };
    const a = create(0), b = create(64);
    const part = resources.part('stone');
    const releaseGeometry = vi.spyOn(part.geometry, 'dispose');
    const releaseMaterial = vi.spyOn(part.material, 'dispose');
    a.dispose();
    expect((b.group.children[0] as THREE.InstancedMesh).geometry).toBe(part.geometry);
    expect(releaseGeometry).not.toHaveBeenCalled();
    expect(releaseMaterial).not.toHaveBeenCalled();
    b.dispose();
    resources.dispose();
    expect(releaseGeometry).toHaveBeenCalledOnce();
    expect(releaseMaterial).toHaveBeenCalledOnce();
  });
});

it('手机横屏迎着晨光看河岸，桥头路牌在画外时仍保留右边缘的过滤阴影', () => {
  const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
  const scenery = new Scenery();
  for (const x of [331, 334, 335]) scenery.add('wood', [x, 1.48, 49.2], [1.78, .38, .14], 0xffffff);
  scenery.build(resources);
  const mesh = scenery.group.children[0] as THREE.InstancedMesh;
  const camera = new THREE.PerspectiveCamera(35, 844 / 390, 1, 500);
  const focus = new THREE.Vector3(314, 0, 79);
  camera.position.setFromSphericalCoords(36, Math.PI / 4, Math.PI / 4).add(focus);
  camera.lookAt(focus);
  camera.updateMatrixWorld();
  const view = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  scenery.update(view, { x: 1.04, z: .02 });
  expect(mesh.visible).toBe(true);
  expect(mesh.count).toBe(1);
  expect(mesh.instanceMatrix.array[12]).toBe(331);
  scenery.update(view, { x: -1.04, z: .02 });
  expect(mesh.visible).toBe(false);
  scenery.dispose();
  resources.dispose();
});

it('16 米分组的实例裁剪仅上传变化区间，未上传的改动不被下一次裁剪覆盖', () => {
  const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
  const trees = new Scenery();
  for (const x of [1, 4, 7, 10, 13, 17]) trees.add('wood', [x, 1, 1], [.5, 2, .5], x * 0x0e0000, { detail: true });
  trees.build(resources);
  expect(trees.group.children).toHaveLength(2);
  const mesh = trees.group.children[0] as THREE.InstancedMesh;
  const matrix = mesh.instanceMatrix, color = mesh.instanceColor!;
  expect([matrix.usage, color.usage]).toEqual([THREE.DynamicDrawUsage, THREE.DynamicDrawUsage]);
  const matrices = matrix.array.slice(), colors = color.array.slice();
  const view = new THREE.Frustum();
  // 模拟镜头按顺序看到不同的实例集合，所有区块自身的包围盒始终可见。
  const select = (...xs: number[]) => {
    view.intersectsBox = box => box.max.x - box.min.x > 3 || xs.includes(Math.round((box.min.x + box.max.x) / 2));
    trees.update(view, { x: 0, z: 0 });
  };
  select(1, 4, 10);
  expect(mesh.count).toBe(3);
  expect(matrix.updateRanges).toEqual([{ start: 32, count: 16 }]);
  expect(color.updateRanges).toEqual([{ start: 6, count: 3 }]);
  expect(matrix.array[44]).toBe(10);
  expect(color.getX(2)).toBe(colors[9]);
  const version = matrix.version;
  select(1, 4, 10);
  expect(matrix.version).toBe(version);
  select(1, 7, 10);
  expect(matrix.updateRanges).toEqual([{ start: 16, count: 32 }]);
  expect(color.updateRanges).toEqual([{ start: 3, count: 6 }]);
  matrix.clearUpdateRanges(); color.clearUpdateRanges();
  select(1, 4, 7, 10, 13);
  expect(mesh.count).toBe(5);
  expect(matrix.array).toEqual(matrices);
  expect(color.array).toEqual(colors);
  trees.dispose(); resources.dispose();
});

it('月影与日影在树林两边轮转，单株裁剪随光源改变，矩阵原件不变', () => {
  const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
  const trees = new Scenery();
  for (const x of [0,6,12]) trees.add('wood',[x,3,1],[.5,6,.5],0x992233);
  trees.build(resources);
  const mesh = trees.group.children[0] as THREE.InstancedMesh;
  const camera = new THREE.OrthographicCamera(-.3,.3,.3,-.3,1,50);
  camera.position.set(3,20,1);
  camera.lookAt(3,0,1);
  camera.updateMatrixWorld();
  const view = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  trees.update(view, {x:-1,z:0});
  expect(mesh.visible).toBe(true);
  expect(mesh.count).toBe(1);
  expect(mesh.instanceMatrix.array[12]).toBe(0);
  trees.update(view, {x:1,z:0});
  expect(mesh.count).toBe(1);
  expect(mesh.instanceMatrix.array[12]).toBe(6);
  trees.update(view, {x:0,z:1});
  expect(mesh.visible).toBe(false);
  trees.update(view, {x:-1,z:0});
  expect(mesh.instanceMatrix.array[12]).toBe(0);
  trees.dispose(); resources.dispose();
});

it('WebGL 外窗按背面、正面分两次绘制，保留一份双面投影，切换昼夜时保留材质版本', async () => {
  const files = useModelFiles();
  const h = generateMap(20261127).obstacles.find(o => o.kind === 'house')!;
  const surfaces = new SurfaceDetails();
  surfaces.programs = new ScenePrograms({ domElement: new EventTarget(), compile: vi.fn(), getContext: vi.fn(), info: { programs: [] } });
  const buildings = new VillageBuildings([h], surfaces);
  await files.mock.results[0].value;
  const camera = new THREE.PerspectiveCamera(), scene = new THREE.Scene();
  const { x, z } = buildings.group.children[0].position;
  const frustum = new THREE.Frustum();
  vi.spyOn(frustum, 'intersectsBox').mockReturnValue(true);
  const update = (lamps: number) => buildings.update(camera, frustum, { x, z: z + 35 }, .1, lamps);
  update(0);
  scene.add(buildings.group);
  scene.updateMatrixWorld();
  const exterior = buildings.group.getObjectByName('wall_exterior')!;
  const pane = exterior.getObjectsByProperty('isMesh', true).find(m =>
    m instanceof THREE.Mesh && m.material.name === 'MI_WindowGlass') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  const refresh = vi.spyOn(pane, 'updateMatrixWorld');
  const front = pane.material, version = front.version;
  expect(front.side).toBe(THREE.FrontSide);
  expect(front.shadowSide).toBe(THREE.DoubleSide);
  const renderBufferDirect = vi.fn();
  const draw = () => Reflect.apply(front.onBeforeRender, front, [{ renderBufferDirect }, scene, camera, pane.geometry, pane, null]);
  draw();
  const back = renderBufferDirect.mock.calls[0][3];
  const release = vi.spyOn(back, 'dispose');
  expect(back.side).toBe(THREE.BackSide);
  expect(back.opacity).toBe(front.opacity);
  expect(back.emissiveIntensity).toBe(0);
  update(1);
  scene.updateMatrixWorld();
  draw();
  expect(renderBufferDirect).toHaveBeenLastCalledWith(camera, scene, pane.geometry, back, pane, null);
  expect(back.opacity).toBe(front.opacity);
  expect(back.emissiveIntensity).toBeGreaterThan(1);
  expect(back.emissiveIntensity).toBe(front.emissiveIntensity);
  expect(front.version).toBe(version);
  expect(refresh).not.toHaveBeenCalled();
  buildings.dispose();
  surfaces.dispose();
  expect(release).toHaveBeenCalledOnce();
});

it('夜里进出房屋时只点亮外窗，室内墙面仍然能淡出，天亮恢复玻璃', async () => {
  const loads = useModelFiles();
  const h = generateMap(20261127).obstacles.find(o => o.kind === 'house')!;
  const buildings = new VillageBuildings([h]);
  await loads.mock.results[0].value;
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 500);
  const {x,z} = buildings.group.children[0].position;
  const view = new THREE.Frustum();
  vi.spyOn(view,'intersectsBox').mockReturnValue(true);
  const out = {x,z:z+35};
  camera.position.set(x,16,z+12);
  buildings.update(camera,view,out,.1,1);
  const house = buildings.group.getObjectByName(h.houseId)!;
  const shell = house.getObjectByName('wall_exterior')!;
  const panes = (group: THREE.Object3D) => {
    const found = new Set<THREE.MeshStandardMaterial>();
    group.traverse(o => {
      if (o instanceof THREE.Mesh) for (const m of [o.material].flat())
        if (m.name === 'MI_WindowGlass') found.add(m);
    });
    return [...found];
  };
  const glass = panes(shell);
  expect(glass.length).toBeGreaterThan(0);
  expect(glass.every(m => m.opacity > .8 && m.emissiveIntensity > 1)).toBe(true);
  buildings.update(camera,view,{x,z},.1,1);
  expect(shell.visible).toBe(false);
  expect(panes(house).some(m => !glass.includes(m) && m.opacity < .1)).toBe(true);
  buildings.update(camera,view,out,.1,0);
  expect(shell.visible).toBe(true);
  expect(glass.every(m => m.opacity < .1 && m.emissiveIntensity === 0)).toBe(true);
  await loads.mock.results[1].value;
  buildings.dispose();
});

it('视野外的采场木料没有投影时跳过绘制，太阳转向或转动镜头时立即恢复', () => {
  vi.spyOn(THREE.TextureLoader.prototype,'load').mockReturnValue(new THREE.Texture());
  const texture = new THREE.Texture();
  const field = createLandscape(emptyMap(64, 42), {wood:texture,dirt:texture,stone:texture,grass:texture});
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,40);
  const light = new ValleyLight();
  const pile = new THREE.Group();
  const objects = new Map([[pile,new THREE.Box3(new THREE.Vector3(8,0,9.7),new THREE.Vector3(8.5,2,10.3))]]);
  const look = (x:number,sunX:number) => {
    camera.position.set(x,20,10);
    camera.lookAt(x,0,10);
    light.slope={x:sunX,z:0};
    field.update(camera,1,{x,z:10},.016,light,objects);
    return pile.visible;
  };
  expect(look(10,1)).toBe(false);
  expect(look(10,-1)).toBe(true);
  expect(look(10,1)).toBe(false);
  expect(look(8,1)).toBe(true);
  field.dispose();
});

it('伐木只调整本株的树皮，原树根贴地、斧刃触及树干，砍倒后露出树桩', async () => {
  useModelFiles();
  const trees = (await loadNatureAssets())!.trees;
  for (const name of ['Birch_4','Pine_4']) {
    const crown = new THREE.Group();
    const original = trees.get(name)!.parts.map(p => new THREE.Mesh(p.geometry,p.material));
    crown.add(...original);
    const bark = original.findIndex(m => [m.material].flat().some(layer => /bark/i.test(layer.name)));
    expect(bark).toBeGreaterThanOrEqual(0);
    const positions = original[bark].geometry.getAttribute('position').array.slice();
    for (const treeHeight of [3.6, 5, 8.2]) for (const [x,z] of [[1,0],[0,1],[-1,0],[0,-1]]) {
      const site = { x:37, z:27, treeHeight, at:{ x:37+x*1.13, z:27+z*1.13 } };
      const tree = timberTree(site,crown,new THREE.Group());
      tree.root.position.set(site.x,0,site.z);
      tree.update(0,false,true);
      tree.root.updateMatrixWorld(true);
      const [stump] = tree.root.children;
      expect(stump.visible).toBe(false);
      const fitted = tree.pivot.children[0].children as THREE.Mesh[];
      for (const [i,mesh] of fitted.entries()) {
        expect(mesh.geometry===original[i].geometry).toBe(i!==bark);
        expect(mesh.material).toBe(original[i].material);
      }
      const box = new THREE.Box3().setFromObject(tree.root,true);
      expect(box.min.y).toBeCloseTo(0,3);
      expect(box.max.y).toBeCloseTo(treeHeight,2);
      const ray = new THREE.Raycaster(new THREE.Vector3(site.at.x,tree.point.y,site.at.z),new THREE.Vector3(-x,0,-z));
      const [hit] = ray.intersectObject(fitted[bark]);
      expect(hit.point.distanceTo(new THREE.Vector3().copy(tree.point))).toBeLessThan(.02);
      tree.update(1,true);
      expect(stump.visible).toBe(true);
      expect(tree.pivot.visible).toBe(false);
      const dispose = vi.spyOn(fitted[bark].geometry,'dispose');
      tree.dispose();
      expect(dispose).toHaveBeenCalledOnce();
    }
    expect(original[bark].geometry.getAttribute('position').array).toEqual(positions);
  }
});

it('两岸矿床从操作点后移，河岛岩盘与所有阻挡保持原坐标', () => {
  const map = generateMap(20261127);
  const mines = map.sites!.objects.filter(o=>o.mine);
  expect(mines).toHaveLength(25);
  for (const site of mines) {
    const rock = map.obstacles.find(o => o.kind==='rock' && o.x+o.w/2===site.x && o.z+o.d/2===site.z);
    expect(rock?.h).toBe(site.rockHeight);
    const bed = veinBed(site);
    if (site.mine==='rich' || site.mine==='normal') {
      const offset = Math.hypot(site.x-site.at.x,site.z-site.at.z);
      expect(Math.hypot(bed.x-site.at.x,bed.z-site.at.z)).toBeCloseTo(offset+.32);
      expect(bed.height).toBeLessThanOrEqual(offset<1.1 ? 1.45 : 2.3);
      expect(bed.scale).toBe(.71);
    } else {
      expect(bed).toEqual({x:site.x,z:site.z,scale:1,height:site.rockHeight});
    }
  }
});
