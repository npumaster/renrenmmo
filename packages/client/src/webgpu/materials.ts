import {
  Color, Material, MeshStandardMaterial, MeshStandardNodeMaterial, NodeMaterial, ShaderMaterial, StandardNodeLibrary,
  Vector4, type Node, type Texture,
} from 'three/webgpu';
import {
  Fn, If, abs, attribute, cameraPosition, cameraViewMatrix, dot, fract, length, mat3, materialColor,
  materialEmissive, materialReference, materialRoughness, max, min, mix, modelWorldMatrix, modelWorldMatrixInverse,
  normalGeometry, normalMap, normalView, normalViewGeometry, normalWorldGeometry, positionGeometry, positionLocal,
  positionView, positionWorld, reference, screenCoordinate, screenSize, smoothstep, texture, uniform, uv,
  vec2, vec3, vec4, vertexColor,
} from 'three/tsl';
import { PACKED_OCCLUSION } from '../surfaceDetails';
import { grassWind, ground, masonry, pebble, river, rock, treeWind, uniformFabric } from 'virtual:world-surfaces';
import { materialInputs, type Inputs } from './inputs';

// TSL 支持按列读取 mat3，r187 的类型声明只列出了矩阵运算。
function columns(result: Node<'mat3'>) {
  const matrix: Node<'mat3'> = result.toVar();
  return matrix as Node<'mat3'> & readonly [Node<'vec3'>, Node<'vec3'>, Node<'vec3'>];
}

function surface(node: MeshStandardNodeMaterial, u: Inputs) {
  const terrain = vec2(uv().x, uv().y.oneMinus());
  const sample = (name: string) => texture(u[name].value ?? u.uDirt.value);
  const layers = columns(ground(terrain, terrain.mul(u.uTerrainSize.value), sample('uTint').sample(terrain),
    sample('uLayers').sample(terrain), reference('value', 'float', u.uGroundQuality), positionView.negate(),
    sample('uGrass'), sample('uDirt'), sample('uStone'), sample('uField'), sample('uSlabs'), sample('uCover')));
  node.colorNode = layers[0];
  node.normalNode = viewNormal(layers[1]);
  node.roughnessNode = layers[2].x;
}

function water(node: MeshStandardNodeMaterial, u: Inputs) {
  const layers = columns(river(positionGeometry.xz, positionWorld, attribute('runningWater', 'float'),
    uniform(u.uWaterSize.value as number), cameraPosition, reference('value', 'float', u.uClock),
    reference('value', 'color', u.uSky), reference('value', 'vec4', u.uOrb),
    reference('value', 'vec2', u.uPathDomain), reference('value', 'float', u.uDetail),
    texture(u.uShore.value), texture(u.uPath.value), texture(u.uCurrent.value),
    texture(u.uWake.value), texture(u.uReflections.value ?? u.uShore.value)));
  node.colorNode = layers[0];
  node.normalNode = viewNormal(layers[1]);
  node.emissiveNode = layers[2];
}

function viewNormal(normal: Node<'vec3'>) {
  return cameraViewMatrix.mul(vec4(normal, 0)).xyz.normalize();
}

function scenery(node: MeshStandardNodeMaterial, u: Inputs, key: string) {
  if (u.uWindTime) {
    const wind = key.includes('valley-wind-1') ? treeWind : grassWind;
    const placed = modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz;
    const standing = wind(placed, positionGeometry, reference('value', 'float', u.uWindTime),
      reference('value', 'float', u.uWindQuality));
    node.positionNode = modelWorldMatrixInverse.mul(vec4(standing, 1)).xyz;
  }
  if (u.uStoneGrain) {
    node.colorNode = masonry(positionLocal.toVarying(), max(normalGeometry.y, 0).toVarying(),
      materialColor.rgb, texture(u.uStoneGrain.value));
  }
  if (u.uRockSurface) {
    const paint = key.includes('rock-surface-distant') ? pebble : rock;
    // 岩石的苔藓在顶点色之后混合，避免框架再乘一次山体的颜色。
    node.vertexColors = false;
    const layers = columns(paint(positionWorld, normalWorldGeometry, positionView.negate(),
      materialColor.rgb.mul(vertexColor().rgb), normalViewGeometry, texture(u.uRockSurface.value)));
    node.colorNode = layers[0];
    node.normalNode = layers[1];
  }
  if (u.uValleyFocus) {
    const player = cameraViewMatrix.mul(vec4(reference('value', 'vec3', u.uValleyFocus), 1)).xyz.negate();
    const view = positionView.negate();
    const radius = length(view.xy.mul(player.z).div(max(.01, view.z)).sub(player.xy));
    const rise = smoothstep(1, 12, positionWorld.y);
    const fade = key.startsWith('valley-rock-')
      ? max(smoothstep(.43, .72, view.z.div(max(player.z, .01))).oneMinus(),
        smoothstep(rise.mul(7).add(4), rise.mul(11).add(7), radius).oneMinus())
      : smoothstep(.85, 2.35, radius).oneMinus().mul(.9);
    // WebGPU 片元原点在左上角。先转回原网点函数使用的左下角坐标。
    const pixel = vec2(screenCoordinate.x, screenSize.y.sub(screenCoordinate.y)).floor();
    node.maskNode = view.z.greaterThanEqual(player.z.sub(.15)).or(
      fract(dot(pixel, vec2(.75488, .56984))).greaterThanEqual(fade));
  }
}

function effect(material: ShaderMaterial): NodeMaterial | null {
  const u = material.uniforms;
  const node = new NodeMaterial();
  if (u.uSoles) {
    const stamp = attribute('stamp', 'vec3');
    const coord = vec2(uv().x.sub(.5).mul(stamp.x).add(.5).add(stamp.y).mul(.5), uv().y.oneMinus());
    const pressure = texture(u.uSoles.value as Texture, coord).rg;
    const depression = vec3(.9, .97, 1).mul(pressure.r).sub(vec3(.36, .31, .21).mul(pressure.g));
    node.fragmentNode = vec4(depression.mul(stamp.z).oneMinus(), 1);
  } else if (u.strength) {
    const depth = uv().y.oneMinus(), x = uv().x.sub(.5);
    const radius = length(vec2(x.mul(2), depth));
    const spread = smoothstep(.13, .4, abs(x).sub(depth.mul(.14))).oneMinus();
    const power = smoothstep(0, 1, radius).oneMinus().mul(spread).mul(smoothstep(0, .08, depth));
    node.fragmentNode = vec4(1, .51, .14, power.mul(reference('value', 'float', u.strength)));
  } else return null;
  return node;
}

/** 只在构建 WebGPU 程序时做转换。原材质由场景持有，贴图更换、骨骼和销毁均沿用游戏逻辑。 */
export class WorldNodeLibrary extends StandardNodeLibrary {
  private readonly bindings = new WeakMap<Material, Inputs>();

  private inputs(material: Material) {
    let values = this.bindings.get(material);
    if (!values) {
      values = materialInputs(material).uniforms;
      this.bindings.set(material, values);
    }
    return values;
  }

  // 多件衣物、多个怪物可共享同一着色程序，染色参数必须在每次绘制时取当前材质的值。
  private color(name: string) {
    return uniform(new Color()).onObjectUpdate(frame => this.inputs(frame.material!)[name].value);
  }

  private creature(node: MeshStandardNodeMaterial, packed: boolean, dyed: boolean) {
    const coat = materialColor.rgb;
    if (packed) {
      // 带贴图的 materialColor 实际含有 alpha，类型声明只描述了底色的 RGB。
      const rgba: Node = materialColor;
      node.roughnessNode = materialRoughness.mul((rgba as Node<'vec4'>).a);
    }
    if (!dyed) return;
    const lightness = dot(coat, vec3(.2126, .7152, .0722));
    const peak = max(max(coat.r, coat.g), coat.b).add(.02);
    const chroma = peak.sub(min(min(coat.r, coat.g), coat.b)).div(peak);
    const tone = mix(this.color('creatureTone'), this.color('creatureAccent'),
      smoothstep(.02, .35, coat.b.sub(coat.g).div(peak)));
    node.colorNode = mix(coat, tone.mul(lightness.mul(1.6)), packed ? .84 : chroma.mul(.55).add(.34));
    const glow = uniform(0).onObjectUpdate(frame => this.inputs(frame.material!).creatureGlow.value);
    const rim = abs(dot(normalView, positionView.normalize())).oneMinus();
    node.emissiveNode = materialEmissive.add(tone.mul(glow).mul(rim.mul(rim).add(.12)));
  }

  /** 复用小范围景物合批。先求 UV 梯度，再按三角形选择一套颜色、法线与 ORM。 */
  private props(node: MeshStandardNodeMaterial, material: MeshStandardMaterial, count: number) {
    const lookup = (source: MeshStandardMaterial, name: 'map' | 'normalMap' | 'roughnessMap', i: number): Texture =>
      i ? this.inputs(source)[name + i].value : source[name]!;
    const layers = columns(Fn(() => {
      const color = vec3(0).toVar(), normal = vec3(0).toVar(), orm = vec3(0).toVar();
      const layer = attribute('propLayer', 'uint');
      const coord = uv(), dx = coord.dFdx().toVar(), dy = coord.dFdy().toVar();
      for (let i = 0; i < count; i++) {
        const sample = (name: 'map' | 'normalMap' | 'roughnessMap') =>
          texture(lookup(material, name, i), coord).grad(dx, dy)
            .onObjectUpdate(frame => lookup(frame.material as MeshStandardMaterial, name, i)).rgb;
        If(layer.equal(i), () => {
          color.assign(sample('map'));
          normal.assign(sample('normalMap'));
          orm.assign(sample('roughnessMap'));
        });
      }
      return mat3(color, normal, orm);
    })());
    node.colorNode = layers[0];
    node.normalNode = normalMap(layers[1], materialReference('normalScale', 'vec2'));
    // 装饰合批的入口已校验 roughness 为 1。
    node.roughnessNode = layers[2].g;
    const metalness = uniform(0).onObjectUpdate(frame => (frame.material as MeshStandardMaterial).metalness);
    node.metalnessNode = layers[2].b.mul(metalness);
    node.aoNode = mix(1, layers[2].r, PACKED_OCCLUSION);
  }

  override fromMaterial(material: Material) {
    if (material instanceof ShaderMaterial) return effect(material) ?? super.fromMaterial(material);
    const node = super.fromMaterial(material);
    if (!(material instanceof MeshStandardMaterial) || !(node instanceof MeshStandardNodeMaterial)
      || material.onBeforeCompile === Material.prototype.onBeforeCompile) return node;
    const u = this.inputs(material);
    const key = material.customProgramCacheKey();
    if (u.uGrass) surface(node, u);
    scenery(node, u, key);
    if (key.startsWith('creature-surface-')) this.creature(node, key.startsWith('creature-surface-1'), !!u.creatureTone);
    if (key.startsWith('scene-props-')) this.props(node, material, Number(key.slice('scene-props-'.length)));
    if (u.uShore) water(node, u);
    if (u.uniformDesign) {
      const design = uniform(new Vector4()).onObjectUpdate(frame => this.inputs(frame.material!).uniformDesign.value);
      const layers = columns(uniformFabric(positionGeometry, this.color('uniformBase'), this.color('uniformTrim'), design,
        materialColor.rgb, materialEmissive));
      node.colorNode = layers[0];
      node.emissiveNode = layers[1];
    }
    return node;
  }
}
