import * as THREE from 'three';
import { mulberry32 } from '@mmo/shared';
import { periodicNoise, repeatingTexture } from './scenePaint';

export type RockShape = 'rock' | 'slab' | 'pebble';

type Ring = readonly [height: number, radius: number, drift: number];

const PROFILES: Record<RockShape, readonly Ring[]> = {
  rock: [[-0.50, 0.64, -0.05], [-0.37, 0.94, -0.03], [-0.10, 1, 0], [0.04, 0.92, -0.04],
    [0.29, 0.79, 0.06], [0.43, 0.55, 0.11], [0.48, 0.28, 0.14]],
  slab: [[-0.50, 0.61, 0.02], [-0.39, 0.95, -0.08], [-0.08, 1, -0.05], [-0.022, 0.82, 0.04],
    [0.045, 0.98, 0.09], [0.36, 0.84, 0.16], [0.46, 0.69, 0.20]],
  pebble: [[-0.50, 0.50, 0], [-0.30, 0.87, -0.04], [-0.06, 1, 0], [0.29, 0.70, 0.05], [0.47, 0.32, 0.07]],
};

/** 大石头近处保留断层和被磨圆的棱，远处用同一轮廓上的主要断面。 */
export function rockMesh(shape: RockShape, low: boolean): THREE.BufferGeometry {
  const pebble = shape === 'pebble';
  const profile = PROFILES[shape];
  const rings = low ? [profile[0], profile[2], profile[profile.length - 2], profile[profile.length - 1]] : profile;
  const random = mulberry32(shape === 'rock' ? 0x952db025 : shape === 'slab' ? 0x5729e90d : 0x90da2af1);
  const sides = pebble ? 7 : 9;
  const outline = Array.from({ length: sides }, (_, i) => {
    const angle = ((i + (random() - 0.5) * 0.50) * Math.PI * 2) / sides;
    const radius = 0.42 + random() * 0.063;
    const round = (n: number) => Math.sign(n) * Math.pow(Math.abs(n), pebble ? 1 : 0.76);
    return {
      x: round(Math.cos(angle)) * radius,
      z: round(Math.sin(angle)) * radius,
      chip: (random() - 0.5) * 0.16,
    };
  });
  const positions: number[] = [];
  const index: number[] = [];
  const clamp = THREE.MathUtils.clamp;
  for (const [height, radius, drift] of rings) {
    for (const { x, z, chip } of outline) {
      const top = (height + 0.5) * ((shape === 'slab' ? -0.26 : 0.19) * x + z * 0.13 + chip);
      positions.push(
        clamp(x * radius + drift * 0.34, -0.5, 0.5),
        clamp(height + top, -0.5, 0.5),
        clamp(z * radius - drift * 0.21, -0.5, 0.5),
      );
    }
  }
  const topStart = (rings.length - 1) * sides;
  const bottom = positions.length / 3;
  positions.push(0, -0.5, 0, pebble ? 0 : 0.045, shape === 'slab' ? 0.468 : 0.492, -0.03);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    for (let row = 0; row < rings.length - 1; row++) {
      const a = row * sides + i;
      const b = row * sides + next;
      index.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const sideVertices = index.length;
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    index.push(bottom, i, next, bottom + 1, topStart + next, topStart + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();

  const mesh = low || pebble ? geometry : roundedFractures(geometry, sideVertices);
  const points = mesh.getAttribute('position');
  const colors = new Float32Array(points.count * 3);
  for (let i = 0; i < points.count; i++) {
    const y = points.getY(i);
    const grain = Math.sin(points.getX(i) * 12 + points.getZ(i) * 7 + y * 4) * 0.054;
    const light = 0.69 + THREE.MathUtils.smoothstep(y, -0.5, 0.40) * 0.34 + grain;
    colors.set([light, light * 1.012, light * 0.974], i * 3);
  }
  mesh.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return mesh;
}

function roundedFractures(geometry: THREE.BufferGeometry, sideVertices: number): THREE.BufferGeometry {
  const mesh = geometry.toNonIndexed();
  geometry.dispose();
  const p = mesh.getAttribute('position');
  const n = mesh.getAttribute('normal');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const face = new THREE.Vector3();
  const triangle = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  for (let i = 0; i < p.count;) {
    // 岩壁同一块断面上的两个三角形共用偏移，避免光线暴露三角网格的对角线。
    const end = i + (i < sideVertices ? 6 : 3);
    face.set(0, 0, 0);
    for (let j = i; j < end; j += 3) {
      a.fromBufferAttribute(p, j);
      b.fromBufferAttribute(p, j + 1).sub(a);
      c.fromBufferAttribute(p, j + 2).sub(a);
      face.add(triangle.crossVectors(b, c));
    }
    face.normalize();
    for (let j = i; j < end; j++) {
      vertex.fromBufferAttribute(n, j).lerp(face, j < sideVertices ? 0.34 : 0.26).normalize();
      n.setXYZ(j, vertex.x, vertex.y, vertex.z);
    }
    i = end;
  }
  return mesh;
}

/** 一张可平铺的纹理打包石皮色调、凹凸、苔痕和裂缝。 */
export function rockSurface(): THREE.DataTexture {
  const side = 256;
  const random = mulberry32(0xda270129);
  const broad = periodicNoise(8, 7, random);
  const bends = periodicNoise(7, 6, random);
  const grains = periodicNoise(82, 97, random);
  const flakes = periodicNoise(30, 45, random);
  const patches = periodicNoise(21, 18, random);
  const pixels = new Uint8Array(side * side * 4);
  const smooth = THREE.MathUtils.smoothstep;
  const byte = (n: number) => Math.round(255 * THREE.MathUtils.clamp(n, 0, 1));
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const u = (x + 0.5) / side;
      const v = (y + 0.5) / side;
      const drift = bends(u, v);
      const layers = v * 5 + u * 2 + (drift - 0.5) * 0.72 + Math.sin(u * Math.PI * 4) * 0.17;
      const seam = Math.abs(layers - Math.round(layers));
      const exposure = smooth(broad(u, v), 0.19, 0.54);
      const ledge = (1 - smooth(seam, 0.009, 0.049)) * exposure;
      const rim = smooth(seam, 0.026, 0.053) * (1 - smooth(seam, 0.053, 0.105)) * exposure;
      const grit = grains(u, v) - 0.5;
      const mineral = flakes(u, v);
      const fleck = smooth(mineral * 0.68 + (grit + 0.5) * 0.32, 0.62, 0.83);
      const lichen = smooth(patches(u, v) * 0.53 + drift * 0.47, 0.38, 0.77);
      const tone = 0.49 + (drift - 0.5) * 0.25 + grit * 0.13 + fleck * 0.23 + rim * 0.21;
      const surface = 0.48 + (mineral - 0.5) * 0.22 + grit * 0.14 - ledge * 0.30 + rim * 0.08;
      pixels.set([byte(tone), byte(surface), byte(lichen), byte(ledge)], (y * side + x) * 4);
    }
  }
  return repeatingTexture(pixels, side);
}
