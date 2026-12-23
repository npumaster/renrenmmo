import * as THREE from 'three';
interface FireSite { id:string; kind:string; x:number; z:number }
interface House { x: number; z: number; w: number; d: number; door: string }
type Lamp = { x: number; z: number; y: number; flame?: THREE.Sprite; body?: THREE.Object3D };

/** 以门洞的实际起始格为准。奇数宽的屋子，门洞中心和墙体中心相差半米。 */
export function doorway(house: House) {
  const { x,z,w,d,door } = house;
  return {
    x: door === 'west' ? x-.18 : door === 'east' ? x+w+.18 : x+Math.floor(w/2),
    z: door === 'north' ? z-.18 : door === 'south' ? z+d+.18 : z+Math.floor(d/2),
    y: 1.48,
  };
}

/** 使用授权贴图的轻量公告板特效，场景道具仍全部来自真实模型。 */
export class CampEffects {
  private readonly root = new THREE.Group();
  private readonly fires: { object: FireSite; sprites: THREE.Sprite[] }[] = [];
  private readonly sparks: THREE.Sprite[] = [];
  private readonly lamps: Lamp[] = [];
  private readonly lanterns = new Set<string>();
  private glow?: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly flame: () => THREE.Sprite;
  private readonly light = new THREE.PointLight(0xffb252, 0, 7, 2);
  private readonly textures: THREE.Texture[] = [];
  private disposed = false;
  private elapsed = 0;
  private burstLeft = 0;
  private burstAt = new THREE.Vector3();
  constructor(scene: THREE.Scene, objects: readonly FireSite[],
    url=(file:string)=>`${import.meta.env.BASE_URL}effects/${file}`, houses: readonly House[] = []) {
    scene.add(this.root);
    // Three.js 按可见光源数量生成着色程序。始终共用这一盏灯，进出照明范围、
    // 昼夜过渡和自动降档都只改变强度，避免让整片场景在同一帧重编译。
    this.root.add(this.light);
    const loader = new THREE.TextureLoader();
    const load = (file: string) => {
      const map = loader.load(
        url(file),
        (texture) => {
          if (this.disposed) texture.dispose();
        },
        undefined,
        () => {
          /* 贴图失败不阻断场景交互。 */
        },
      );
      // Kenney 粒子灰度表示能量强度，按线性遮罩采样，避免日光下火苗消失。
      map.colorSpace = THREE.NoColorSpace;
      this.textures.push(map);
      return map;
    };
    const flame = load('flame_01.png'),
      spark = load('spark_04.png');
    const sprite = (map: THREE.Texture, color: number) => {
      const result = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map,
          color,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      result.material.color.multiplyScalar(2.5);
      result.visible = false;
      this.root.add(result);
      return result;
    };
    this.flame = () => sprite(flame, 0xffb352);
    for (const house of houses) this.lamps.push(doorway(house));
    // 一次绘制门前的光斑。只朝门外投射，不能透过房顶或覆盖角色。
    if (houses.length) {
      const material = new THREE.ShaderMaterial({
        uniforms:{ strength:{ value:0 } }, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
        vertexShader:`varying vec2 vLocal;
          void main() {
            vLocal = uv;
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
          }`,
        fragmentShader:`varying vec2 vLocal; uniform float strength;
          void main() {
            float depth = 1.-vLocal.y;
            float radius = length(vec2((vLocal.x-.5)*2.,depth));
            float spread = 1.-smoothstep(.13,.4,abs(vLocal.x-.5)-.14*depth);
            float power = (1.-smoothstep(.0,1.,radius))*spread*smoothstep(0.,.08,depth);
            gl_FragColor = vec4(1.,.51,.14,power*strength);
          }`,
      });
      const glow = this.glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(5,3.4).rotateX(-Math.PI/2), material, houses.length);
      const transform = new THREE.Object3D();
      houses.forEach((h, i) => {
        const yaw = h.door==='east' ? Math.PI/2 : h.door==='west' ? -Math.PI/2 : h.door==='north' ? Math.PI : 0;
        const {x,z} = this.lamps[i];
        transform.rotation.y = yaw;
        transform.position.set(x+1.48*Math.sin(yaw),.045,z+1.48*Math.cos(yaw));
        transform.updateMatrix();
        glow.setMatrixAt(i, transform.matrix);
      });
      glow.visible = false;
      this.root.add(glow);
    }
    for (const object of objects)
      if (object.kind === 'campfire' || object.kind === 'hearth')
        this.fires.push({ object, sprites: Array.from({ length: 3 }, () => sprite(flame, 0xffa435)) });
    for (let i = 0; i < 8; i++) this.sparks.push(sprite(spark, 0xffcf73));
  }
  /** 1.8 米铁匠摊的左木柱位于中心西 .50、北 .23 米，灯架背板在灯中心北 .22 米。 */
  addLantern(site: FireSite, body: THREE.Object3D) {
    if (this.lanterns.has(site.id)) return;
    this.lanterns.add(site.id);
    const x=site.x-.50, z=site.z-.01;
    const flame = this.flame();
    body.position.set(x,.9,z);
    body.visible=false;
    flame.position.set(x,1,z+.14);
    this.lamps.push({x,y:1.1,z:z+.31,body,flame});
    this.root.add(body);
  }

  forge(object: FireSite): void {
    this.burstAt.set(object.x, 1.05, object.z);
    this.burstLeft = 0.65;
  }
  update(x: number, z: number, dt: number, reduced: boolean, burning?: ReadonlySet<string>, night = 0): void {
    this.elapsed += dt;
    this.burstLeft = Math.max(0, this.burstLeft - dt);
    let closest: FireSite | undefined,
      distance = 12;
    for (const { object, sprites } of this.fires) {
      if (object.kind === 'hearth' && !burning?.has(object.id)) {
        for (const sprite of sprites) sprite.visible=false;
        continue;
      }
      const d = Math.hypot(object.x - x, object.z - z);
      if (d < distance) {
        distance = d;
        closest = object;
      }
      sprites.forEach((s, i) => {
        s.visible = d < (reduced ? 16 : 28) && (!reduced || i === 0);
        if (!s.visible) return;
        const phase = this.elapsed * (2.1 + i * 0.17) + i * 2;
        s.position.set(object.x + Math.sin(phase) * .085, .64 + i * .06, object.z + Math.cos(phase) * .085);
        s.scale.set(.92 + Math.sin(phase * 1.7) * .095, 1.16 + Math.cos(phase) * .14, 1);
        s.material.rotation = Math.cos(phase)*.16;
        s.material.opacity = i === 0 ? .98 : .49;
      });
    }
    if (this.glow) {
      this.glow.visible = !reduced && night > .001;
      this.glow.material.uniforms.strength.value = night*.34;
    }
    // 同一盏无阴影局部光供门灯、铁匠和营火共用。远处和低画质只保留自发光。
    let nearby: Lamp | undefined;
    for (const lamp of this.lamps) {
      const d = Math.hypot(lamp.x-x,lamp.z-z);
      if (lamp.body && lamp.flame) {
        lamp.body.visible = d < 36;
        lamp.flame.visible = d < 32 && night > .001;
        lamp.flame.scale.set(.48,.46,1);
        lamp.flame.material.opacity = night * (.92 + Math.sin(this.elapsed*4)*.08);
      }
      if (night > .001 && d < distance && d < 9) { distance=d; nearby=lamp; }
    }
    this.light.intensity = reduced ? 0 : nearby ? 8*night*(1-distance/9) :
      closest ? (1.5 + night*7 + Math.sin(this.elapsed * 5) * (.2+night*.45)) * (1-distance/12) : 0;
    if (nearby) this.light.position.set(nearby.x,nearby.y,nearby.z+.16);
    else if (closest) this.light.position.set(closest.x,.9,closest.z);
    this.sparks.forEach((s, i) => {
      s.visible =
        this.burstLeft > 0 && (!reduced || i < 4) && Math.hypot(x - this.burstAt.x, z - this.burstAt.z) < 24;
      if (!s.visible) return;
      const t = 0.65 - this.burstLeft,
        a = i * 2.4;
      s.position.set(this.burstAt.x + Math.sin(a) * t, this.burstAt.y + t * 1.8 - t * t * 2, this.burstAt.z + Math.cos(a) * t);
      s.scale.setScalar(0.1);
      s.material.opacity = this.burstLeft / 0.65;
    });
  }
  dispose(): void {
    this.disposed = true;
    this.root.removeFromParent();
    for (const { sprites } of this.fires) for (const sprite of sprites) sprite.material.dispose();
    for (const sprite of this.sparks) sprite.material.dispose();
    for (const lamp of this.lamps) lamp.flame?.material.dispose();
    this.glow?.geometry.dispose();
    this.glow?.material.dispose();
    this.glow?.dispose();
    for (const texture of this.textures) texture.dispose();
    this.light.dispose();
  }
}
