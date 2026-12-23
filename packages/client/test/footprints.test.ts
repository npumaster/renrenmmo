import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { emptyMap, MOVE_SPEED, Terrain } from '@mmo/shared';
import runGaits from '../src/runGaits.json';
import { StridePose } from '../src/stridePose';
import { FootContacts, Footprints, footprintSurface } from '../src/footprints';
import type { Stamp } from '../src/footprints';
import { groundShader, sole } from '../src/assets/landscape/ground.generated';
import manifest from '../src/assets/landscape/ground-manifest.json';
import { terrainLayers } from '../src/terrain';
import { addGroundCover, reservedGround } from '../src/groundCover';
import { Scenery } from '../src/scenery';

describe('地表和足印的资源与动画', () => {
  it('底图、线性数据贴图和着色器与素材库导入清单一致', () => {
    for (const [file, hash] of Object.entries({ ...manifest.files, ...manifest.base })) {
      const data = readFileSync(new URL('../src/assets/landscape/' + file, import.meta.url));
      expect(createHash('sha256').update(data).digest('hex'), file).toBe(hash);
    }
    expect(groundShader.surface).toContain('uSlabs');
  });

  it.each(['male', 'male_regular', 'male_teen', 'female', 'female_regular', 'female_teen'])(
    '%s 六种跑步片段都能交替落脚，按脚掌朝向放置', async body => {
      const loader = new GLTFLoader().register(parser => {
        parser.loadTextureImage = async () => new THREE.Texture();
        return { name: 'test-texture' };
      });
      const file = new URL('../public/models/characters-v2/human_' + body + '.glb', import.meta.url);
      const { scene, animations } = await loader.parseAsync(Uint8Array.from(readFileSync(file)).buffer, '');
      const mixer = new THREE.AnimationMixer(scene);
      const jogs = animations.filter(a => a.name.startsWith('Jog_'));
      expect(jogs).toHaveLength(6);
      const scale = body.endsWith('teen') ? .86 : 1;
      const rates = runGaits[body.startsWith('female') ? 'female' : 'male'][scale === 1 ? 'adult' : 'teen'];
      for (const clip of jogs) {
        const contacts = new FootContacts(scene, scale);
        const steps = vi.fn<Stamp>();
        const action = mixer.clipAction(clip).play();
        // 横移、倒退时仍然面朝 +Z。
        scene.position.set(0, 0, 0);
        for (let i = 0; i < 90; i++) {
          mixer.update(1/30);
          if (clip.name.includes('Left') || clip.name.includes('Right')) scene.position.x += .15;
          else scene.position.z += clip.name.includes('Bwd') ? -.15 : .15;
          contacts.sample(i*1000/30, scene, 'run', true, steps);
        }
        const sides = steps.mock.calls.map(args => args[3]);
        expect(sides.length, clip.name).toBeGreaterThanOrEqual(5);
        expect(sides.length, clip.name).toBeLessThanOrEqual(7);
        expect(sides.every((v, i) => i === 0 || v !== sides[i-1]), clip.name).toBe(true);
        for (const [x, z, yaw, , boots] of steps.mock.calls) {
          expect(Number.isFinite(x + z + yaw) && boots).toBe(true);
          if (clip.name === 'Jog_Bwd_Loop') expect(Math.cos(yaw)).toBeGreaterThan(0);
        }
        action.stop();
      }
      // 用游戏发布的 GLB 量脚掌相对地面的净滑移，左右脚分别统计，不能让相反偏差抵消。
      const toe = new THREE.Vector3();
      const feet = ['ball_l', 'ball_r'].map(name => scene.getObjectByName(name)!);
      const stride = StridePose.fromModel(scene)!;
      for (const [name, rate, bearing] of [
        ['Jog_Fwd_Loop', rates.forward, 0], ['Jog_Bwd_Loop', rates.backward, 180],
        ['Jog_Left_Loop', rates.side, 90], ['Jog_Right_Loop', rates.side, -90],
      ] as const) {
        const clip = THREE.AnimationClip.findByName(jogs, name);
        if (!clip) throw new Error(`缺少跑步动作 ${name}`);
        for (const degrees of [-45, 0, 45]) {
          const angle = THREE.MathUtils.degToRad(bearing + degrees);
          const dx = Math.sin(angle), dz = Math.cos(angle);
          const action = mixer.clipAction(clip).setEffectiveTimeScale(rate).play();
          const samples = feet.map(() => ({ start: new THREE.Vector3(), end: new THREE.Vector3(), frames: 0, drift: 0, count: 0 }));
          for (let i = 0; i < 240; i++) {
            stride.restore();
            mixer.update(1/120);
            stride.apply(THREE.MathUtils.degToRad(degrees));
            scene.position.set(dx * i * MOVE_SPEED / 120, 0, dz * i * MOVE_SPEED / 120);
            feet.forEach((foot, index) => {
              const s = samples[index];
              foot.getWorldPosition(toe);
              if (toe.y <= .069 * scale) {
                s.end.set(toe.x, 0, toe.z);
                if (s.frames++ === 0) s.start.copy(s.end);
              } else {
                if (s.frames >= 10 && i > s.frames) {
                  s.count++;
                  s.drift += s.end.distanceTo(s.start);
                }
                s.frames = 0;
              }
            });
          }
          for (const s of samples) {
            expect(s.count, name).toBeGreaterThan(0);
            expect(s.drift / s.count, name + ' 偏转 ' + degrees).toBeLessThan(.05);
          }
          stride.restore();
          action.stop();
        }
      }
    });

  function jumpingFeet() {
    const root = new THREE.Group();
    for (const side of ['l', 'r']) {
      const ankle = new THREE.Bone(), toe = new THREE.Bone();
      ankle.name = 'foot_' + side; toe.name = 'ball_' + side;
      ankle.position.set(side === 'l' ? .09 : -.09, .08, -.08);
      toe.position.set(0,-.06,.14);
      ankle.add(toe); root.add(ankle);
    }
    const steps = vi.fn<Stamp>(), contacts = new FootContacts(root, 1);
    root.rotation.y = Math.PI / 2;
    return { root, contacts, steps };
  }

  it.each([0, 150])('等位置走完再印一次，保留落地姿势与终点，插值延迟 %i 毫秒', delay => {
    const { root, contacts, steps } = jumpingFeet();
    const target = { at: 800 + delay, x: 6, z: 0 };
    for (let t = 0; t < 800; t += 50) {
      root.position.x = Math.max(0, t-delay) * 6/800;
      root.position.y = t > 100 && t < 650 ? 1 : 0;
      contacts.sample(t, root, 'jump', false, steps);
    }
    expect(steps).not.toHaveBeenCalled();
    contacts.finishJump(root, target);
    // 落地后转身续跑，新姿势不能改变落地时的脚尖方向。
    root.rotation.y = 0;
    for (let t = 800; t < target.at; t += 50) {
      root.position.x = (t-delay) * 6/800;
      contacts.sample(t, root, 'run', false, steps);
    }
    expect(steps).not.toHaveBeenCalled();
    root.position.x = 6.24;
    contacts.sample(target.at + 40, root, 'run', false, steps);
    contacts.sample(target.at + 60, root, 'still', false, steps);
    expect(steps).toHaveBeenCalledTimes(2);
    expect(steps.mock.calls.map(a => a[3])).toEqual([1, -1]);
    for (const [x, z, yaw, , boots] of steps.mock.calls) {
      expect(x).toBeCloseTo(6.01);
      expect(Math.abs(z)).toBeCloseTo(.09);
      expect(yaw).toBeCloseTo(Math.PI/2);
      expect(boots).toBe(false);
    }
  });

  it('视野外没见到起跳、重新放置、断帧和传送都不补印', () => {
    for (const reason of ['unseen', 'reset', 'gap', 'teleport', 'stale']) {
      const { root, contacts, steps } = jumpingFeet();
      root.position.y = 1;
      if (reason !== 'unseen') contacts.sample(500, root, 'jump', true, steps);
      root.position.y = 0;
      contacts.sample(700, root, 'jump', true, steps);
      const target = { at: 950, x: reason === 'teleport' ? 16 : 0, z: 0 };
      contacts.finishJump(root, target);
      contacts.sample(800, root, 'still', true, steps);
      if (reason === 'reset') contacts.reset();
      if (reason === 'stale') {
        root.position.x = 1;
        for (let t = 950; t <= 1250; t += 100) contacts.sample(t, root, 'still', true, steps);
      }
      root.position.x = target.x;
      contacts.sample(reason === 'gap' ? 1150 : reason === 'stale' ? 1300 : 950, root, 'still', true, steps);
      expect(steps, reason).not.toHaveBeenCalled();
    }
  });
});

describe('地图分区与渲染预算', () => {
  it('按真实遮罩区分铺装、湿岸和草地，房内和不可走的格子没有脚印', () => {
    const map = { ...emptyMap(32), obstacles: [{ kind: 'stall' as const, x: 11, z: 2, w: 2, d: 2, h: 2 }] };
    map.terrain.set([Terrain.Water, Terrain.Bridge, Terrain.Stone, Terrain.Bank, Terrain.Road, Terrain.Forest], 2*32+1);
    map.terrain[16*32+16] = Terrain.Road;
    map.blocked[2*32+7] = 1;
    const { layers } = terrainLayers(map);
    const sample = (x: number, z = 2) => footprintSurface(map, layers, reservedGround(map), x, z);
    expect(sample(4)?.ms).toBe(6000);
    expect(sample(5)?.ms).toBe(4000);
    expect(sample(6)?.ms).toBe(3000);
    expect(sample(16, 16)).toBeNull();
    for (const x of [-1, 1, 2, 3, 7, 12, 32]) expect(sample(x)).toBeNull();
  });

  it('路肩、林下和水岸按种子复现，不进入道路、水面和预留格', () => {
    const map = emptyMap(64, 111);
    for (let z = 0; z < 64; z++) {
      map.terrain[z*64+4] = Terrain.Road;
      map.terrain[z*64+12] = Terrain.Bank;
      map.terrain[z*64+13] = Terrain.Water;
      map.terrain.fill(Terrain.Forest, z*64+18, z*64+39);
      map.blocked[z*64+21] = 1;
    }
    const reserved = new Set(Array.from({length:64}, (_, z) => z*64+3));
    const sample = () => {
      const scenery = new Scenery();
      const emit = vi.spyOn(scenery, 'addNature');
      addGroundCover(scenery, map, reserved, terrainLayers(map).cover);
      return emit.mock.calls;
    };
    const entries = sample();
    expect(entries).toEqual(sample());
    expect(new Set(entries.map(a => a[0]))).toEqual(new Set(['plant', 'gravel']));
    for (const [, , [x, , z]] of entries) {
      const i = Math.floor(z)*64 + Math.floor(x);
      expect(reserved.has(i) || map.blocked[i] || [7, 6].includes(map.terrain[i])).toBeFalsy();
    }
  });

  it('WebGL 只在首次入场用零实例准备鞋底，不产生脚印，也不在清空后重复准备', () => {
    const map = emptyMap(64);
    const tracks = new Footprints(map, terrainLayers(map).layers, new Set(), new THREE.Texture(), true);
    const camera = new THREE.OrthographicCamera();
    const self = { root: new THREE.Group(), sampleFeet() {} };
    tracks.onStep = vi.fn();
    tracks.update(0, camera, null, []);
    expect(tracks.mesh.visible).toBe(false);
    tracks.update(16, camera, self, []);
    expect(tracks.mesh.visible).toBe(true);
    expect(tracks.mesh.count).toBe(0);
    expect(tracks.mesh.instanceMatrix.updateRanges).toEqual([]);
    tracks.update(32, camera, self, []);
    expect(tracks.mesh.visible).toBe(false);
    tracks.clear();
    tracks.update(48, camera, self, []);
    expect(tracks.mesh.visible).toBe(false);
    expect(tracks.onStep).not.toHaveBeenCalled();
    tracks.dispose();
  });

  it('足印静止时不上传，淡出只改透明度，失效后补位时更新矩阵', () => {
    const map = emptyMap(64);
    const tracks = new Footprints(map, terrainLayers(map).layers, new Set(), new THREE.Texture());
    const matrix = tracks.mesh.instanceMatrix;
    const stamp = tracks.mesh.geometry.getAttribute('stamp') as THREE.InstancedBufferAttribute;
    const camera = new THREE.OrthographicCamera();
    const actor = { root: new THREE.Group(), sampleFeet(now: number, emit: Stamp) {
      if (now === 0 || now === 1000) emit(now === 0 ? 20 : 22, 20, 0, 1, false, 1);
    } };
    tracks.update(0, camera, actor, []);
    expect(matrix.updateRanges).toEqual([{ start: 0, count: 16 }]);
    expect(stamp.updateRanges).toEqual([{ start: 0, count: 3 }]);
    matrix.clearUpdateRanges(); stamp.clearUpdateRanges();
    tracks.update(50, camera, actor, []);
    expect([matrix.updateRanges, stamp.updateRanges]).toEqual([[], []]);
    tracks.update(1000, camera, actor, []);
    expect(matrix.updateRanges).toEqual([{ start: 16, count: 16 }]);
    matrix.clearUpdateRanges(); stamp.clearUpdateRanges();
    tracks.update(2400, camera, actor, []);
    expect(matrix.updateRanges).toEqual([]);
    expect(stamp.updateRanges).toEqual([{ start: 0, count: 6 }]);
    tracks.update(3001, camera, actor, []);
    expect(tracks.mesh.count).toBe(1);
    expect(matrix.getComponent(0, 12)).toBe(22);
    expect(matrix.updateRanges).toEqual([{ start: 0, count: 16 }]);
    tracks.dispose();
  });

  it.each([THREE.WebGLCoordinateSystem, THREE.WebGPUCoordinateSystem] as const)(
    '近裁剪面以外的角色不占远端足印名额，坐标系 %i', system => {
      const map = emptyMap(32);
      const tracks = new Footprints(map, terrainLayers(map).layers, new Set(), new THREE.Texture());
      const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 1, 10);
      camera.coordinateSystem = system;
      camera.updateProjectionMatrix();
      const self = { root: new THREE.Group(), sampleFeet: vi.fn() };
      const actor = { root: new THREE.Group(), sampleFeet: vi.fn() };
      actor.root.position.z = -.5;
      tracks.update(0, camera, self, [actor]);
      expect(actor.sampleFeet).not.toHaveBeenCalled();
      actor.root.position.z = -1.5;
      tracks.update(20, camera, self, [actor]);
      expect(actor.sampleFeet).toHaveBeenCalledOnce();
      tracks.dispose();
    });

  it('近处优先，切档和时间跳变后及时回收，缺图时静默停用', () => {
    const map = emptyMap(64);
    const data = terrainLayers(map);
    const camera = new THREE.OrthographicCamera(-13, 13, 13, -13, .1, 100);
    camera.position.set(20, 20, 20); camera.lookAt(20,0,20); camera.updateMatrixWorld();
    const actor = (x: number) => {
      const root = new THREE.Group();
      root.position.set(x, 0, 20);
      return { root, sampleFeet: vi.fn((_now: number, emit: Stamp) => emit(x, 20, 0, 1, false, 1)) };
    };
    const me = actor(20), others = Array.from({length: 16}, (_, i) => actor(36-i));
    const tracks = new Footprints(map, data.layers, new Set(), new THREE.Texture());
    tracks.update(0, camera, me, others);
    expect(tracks.mesh.count).toBe(9);
    expect(others[7].sampleFeet).not.toHaveBeenCalled();
    expect(others[8].sampleFeet).toHaveBeenCalledOnce();
    for (let t = 20; t <= 600; t += 20) tracks.update(t, camera, me, others);
    expect(tracks.mesh.count).toBe(160);
    tracks.setQuality(false, false);
    tracks.update(620, camera, me, others);
    expect(tracks.mesh.count).toBe(64);
    expect(others[12].sampleFeet).toHaveBeenCalledTimes(31);
    expect(others[13].sampleFeet).toHaveBeenCalledTimes(32);
    tracks.setQuality(true, false);
    tracks.update(650, camera, me, others);
    expect(tracks.mesh.count).toBe(24);
    expect(others[15].sampleFeet).toHaveBeenCalledTimes(32);
    me.sampleFeet.mockImplementation(() => {});
    tracks.update(2800, camera, me, others);
    const alpha = tracks.mesh.geometry.getAttribute('stamp').getZ(0);
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThan(sole.grass.opacity);
    tracks.update(4000, camera, me, others);
    expect(tracks.mesh.visible).toBe(false);
    const missing = new Footprints(map, data.layers, new Set());
    missing.update(20, camera, actor(20), others);
    expect(missing.mesh.visible).toBe(false);
    tracks.dispose(); missing.dispose();
  });
});
