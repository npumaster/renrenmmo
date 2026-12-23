import { loadMapFont, mapFont } from './mapFonts';
import { paintAtlas } from './atlas';
import { dayPeriod, IRON_ISLE, bridgeCenter, merchantPosition, warehousePosition, villagePositions } from '@mmo/shared';
import type { GameMap, Point } from '@mmo/shared';
import { uiText } from './ui';

const RADIUS = 32;
const SIDE = 256;
const TERRAIN_SCALE = 1;
const UPDATE_MS = 100;
const DESCRIPTION = '查看世界地图。小地图中的青色圆环是安全区，金色方块是商人，青绿色标记是仓库，亮色三角是任务目标';

// 在页面画布上设置字体或绘字会让浏览器同步处理本帧的标签和 HUD 样式。
// 桥名固定，换图和字库就绪时各绘制一次，走动时只移动位图。
const BRIDGE_BASELINE = 24;
function bridgeLabel(name: string): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = name.length * 20 + 12;
  canvas.height = 36;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = mapFont('hud', 20);
  ctx.textAlign = 'center';
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#362717';
  ctx.strokeText(name, canvas.width / 2, BRIDGE_BASELINE);
  ctx.fillStyle = '#ffedb7';
  ctx.fillText(name, canvas.width / 2, BRIDGE_BASELINE);
  return canvas;
}

export interface QuestMarker extends Point {
  home?: boolean;
}
/** 地图标记留一点边距，避免标记的一半被圆框裁掉。 */
export function minimapMarker(x: number, z: number, point: Point): Point | null {
  const dx = point.x - x;
  const dz = point.z - z;
  return Math.hypot(dx, dz) <= RADIUS - 3 ? { x: dx / RADIUS, z: dz / RADIUS } : null;
}

/** 正北朝上的局部地形图，底图只在进入世界时生成一次。 */
export class Minimap {
  readonly element = document.createElement('button');
  private readonly period = uiText('minimap-period', '');
  private lastMinute = -1;
  private readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d');
  private terrain: HTMLCanvasElement | ImageBitmap | null = null;
  private bridges: (Point & { name: string })[] = [];
  private readonly bridgeLabels = new Map<string, HTMLCanvasElement | null>();
  private merchants: Point[] = [];
  private warehouses: Point[] = [];
  private questMarkers: readonly QuestMarker[] = [];
  private treasureHint: (Point & { until: number }) | null = null;
  private carriers: import('@mmo/shared').CarrierMarker[] = [];
  setCarriers(markers: import('@mmo/shared').CarrierMarker[]): void { this.carriers = markers; this.lastX = -Infinity; }
  private lastPaint = -Infinity;
  private lastX = -Infinity;
  private lastZ = -Infinity;
  private lastYaw = -Infinity;

  constructor() {
    this.element.type = 'button';
    this.element.className = 'minimap';
    this.element.title = '点击查看世界地图（M 键）';
    this.element.setAttribute('aria-label', DESCRIPTION);
    this.period.hidden = true;
    this.canvas.width = SIDE;
    this.canvas.height = SIDE;
    this.canvas.setAttribute('aria-hidden', 'true');
    this.element.append(this.canvas, uiText('minimap-north', '北'), this.period);
  }

  setMap(map: GameMap, atlas?: HTMLCanvasElement | ImageBitmap | null): void {
    this.carriers = [];
    this.terrain = atlas ?? terrainImage(map);
    this.bridges = map.bridges.flatMap(b => b.name ? [{ ...bridgeCenter(b), name: b.span?.endsWith('Side') ? '侧桥' : b.name }] : []);
    if (map.expansion?.riverSpans) this.bridges.push(IRON_ISLE);
    const bridges = this.bridges;
    const paintLabels = () => {
      if (this.bridges !== bridges) return;
      this.bridgeLabels.clear();
      for (const { name } of bridges) {
        if (!this.bridgeLabels.has(name)) this.bridgeLabels.set(name, bridgeLabel(name));
      }
      this.lastX = -Infinity;
    };
    paintLabels();
    loadMapFont('hud', paintLabels);
    this.merchants = villagePositions(map.size).map(({ faction }) => merchantPosition(map.size, faction));
    this.warehouses = villagePositions(map.size).map(({ faction }) => warehousePosition(map.size, faction));
    this.lastPaint = this.lastX = this.lastZ = this.lastYaw = -Infinity;
  }

  setQuestMarkers(markers: readonly QuestMarker[]): void {
    this.questMarkers = markers;
    this.lastX = -Infinity;
  }

  setTreasureHint(point: Point, until: number): void {
    this.treasureHint = { ...point, until };
    this.lastX = -Infinity;
  }

  update(now: number, x: number, z: number, yaw: number, phase?: number): void {
    // 人物站定时也要换时段。只改边框外的时段牌，避免重画地图和遮盖标记。
    if (phase !== undefined && Math.floor(phase / 60000) !== this.lastMinute) {
      this.lastMinute = Math.floor(phase / 60000);
      const { name, end } = dayPeriod(phase);
      this.period.hidden = false;
      this.period.textContent = this.period.dataset.period = name;
      const time = name + '还剩约 ' + (end - this.lastMinute) + ' 分钟';
      this.element.title = time + '。点击查看世界地图（M 键）';
      this.element.setAttribute('aria-label', time + '。' + DESCRIPTION);
    }
    const { ctx, terrain } = this;
    if (!ctx || !terrain || now - this.lastPaint < UPDATE_MS) return;
    if (x === this.lastX && z === this.lastZ && yaw === this.lastYaw &&
      !(this.treasureHint && this.treasureHint.until <= now)) return;
    this.lastPaint = now;
    this.lastX = x;
    this.lastZ = z;
    this.lastYaw = yaw;

    const half = SIDE / 2;
    const scale = half / RADIUS;
    const side = (terrain.width / TERRAIN_SCALE) * scale;
    ctx.fillStyle = '#182520';
    ctx.fillRect(0, 0, SIDE, SIDE);
    ctx.drawImage(terrain, half - x * scale, half - z * scale, side, side);

    for (const bridge of this.bridges) {
      const marker = minimapMarker(x, z, bridge);
      if (!marker || Math.hypot(marker.x, marker.z) > .76) continue;
      const px = half + marker.x * half, pz = half + marker.z * half - 19;
      const label = this.bridgeLabels.get(bridge.name);
      if (label) ctx.drawImage(label, Math.round(px - label.width / 2), Math.round(pz - BRIDGE_BASELINE));
    }
    for (const merchant of this.merchants) {
      const marker = minimapMarker(x, z, merchant);
      if (!marker) continue;
      ctx.save();
      ctx.translate(half + marker.x * half, half + marker.z * half);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#f5c96d';
      ctx.strokeStyle = '#271a0a';
      ctx.lineWidth = 2;
      ctx.fillRect(-5, -5, 10, 10);
      ctx.strokeRect(-5, -5, 10, 10);
      ctx.restore();
    }
    for (const warehouse of this.warehouses) {
      const marker = minimapMarker(x, z, warehouse);
      if (!marker) continue;
      ctx.save();
      ctx.translate(half + marker.x * half, half + marker.z * half);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#8fd8c4';
      ctx.strokeStyle = '#173029';
      ctx.lineWidth = 2;
      ctx.fillRect(-4, -4, 8, 8);
      ctx.strokeRect(-4, -4, 8, 8);
      ctx.restore();
    }
    for (const marker of this.questMarkers) {
      const dx = marker.x - x;
      const dz = marker.z - z;
      const distance = Math.hypot(dx, dz);
      const s = half / Math.max(RADIUS, distance / 0.86);
      const mx = half + dx * s;
      const mz = half + dz * s;
      ctx.fillStyle = marker.home ? '#a9f5de' : '#ffb45d';
      ctx.strokeStyle = '#33251b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(mx, mz - 6);
      ctx.lineTo(mx + 6, mz + 4);
      ctx.lineTo(mx - 6, mz + 4);
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
    }
    for (const carrier of this.carriers) {
      const dx = carrier.x - x, dz = carrier.z - z;
      const distance = Math.hypot(dx, dz);
      const s = half / Math.max(RADIUS, distance / .9);
      ctx.save(); ctx.translate(half + dx*s, half + dz*s);
      ctx.fillStyle = carrier.faction === 'stonewatch' ? '#f4b06f' : '#7ee4ee';
      ctx.strokeStyle = '#302719'; ctx.lineWidth = 2;
      ctx.beginPath();
      if (distance > RADIUS) {
        ctx.rotate(Math.atan2(dz,dx)); ctx.moveTo(9,0); ctx.lineTo(-6,6); ctx.lineTo(-6,-6);
      } else { ctx.moveTo(0,-7); ctx.lineTo(7,0); ctx.lineTo(0,7); ctx.lineTo(-7,0); }
      ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    }
    if (this.treasureHint) {
      if (this.treasureHint.until <= now) this.treasureHint = null;
      else {
        const dx = this.treasureHint.x - x, dz = this.treasureHint.z - z;
        const scale = half / Math.max(RADIUS, Math.hypot(dx, dz) / .86);
        const mx = half + dx * scale, mz = half + dz * scale;
        ctx.fillStyle = '#ffd768'; ctx.strokeStyle = '#34200a'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(mx, mz - 8); ctx.lineTo(mx + 7, mz);
        ctx.lineTo(mx, mz + 8); ctx.lineTo(mx - 7, mz); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }

    // 人物模型朝 +Z，正北地图上 +Z 指向下方。
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(Math.PI - yaw);
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 5);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fillStyle = '#fff2b4';
    ctx.strokeStyle = '#2b2617';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }
}

function terrainImage(map: GameMap): HTMLCanvasElement | null {
  const terrain = document.createElement('canvas');
  terrain.width = terrain.height = map.size * TERRAIN_SCALE;
  const ctx = terrain.getContext('2d');
  if (!ctx) return null;
  ctx.scale(TERRAIN_SCALE, TERRAIN_SCALE);
  paintAtlas(ctx, map);
  return terrain;
}
