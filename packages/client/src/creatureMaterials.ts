import { Color } from 'three';
import type { MeshStandardMaterial, Object3D, Texture } from 'three';
import type { WorldReflections } from './daylight';
import type { CreatureLook } from './creatureLooks';
import type { ScenePrograms } from './renderer';

// 小于几十像素时毛纹凹凸已难以分辨；两个阈值避免镜头缩放时反复编译切换。
const DETAIL_ON_PIXELS = 64;
const DETAIL_OFF_PIXELS = 48;

/** OPAQUE 颜色图的 alpha 保存粗糙度，复用 Three.js 已经读取的颜色像素。 */
export function packedCreatureShader(fragment: string): string {
  return fragment.replace('#include <roughnessmap_fragment>',
    'float roughnessFactor = roughness;\n#ifdef USE_MAP\nroughnessFactor *= sampledDiffuseColor.a;\n#endif');
}

interface Surface {
  normal: Texture | null;
  roughness: Texture | null;
  packed: boolean;
}

/** 纹理归素材缓存所有；这里只管理实体自己的材质副本与细节开关。 */
export class CreatureMaterials {
  private reduced = false;
  private distant = false;
  private readonly surfaces = new Map<MeshStandardMaterial, Surface>();

  clone(source: MeshStandardMaterial, reflections?: WorldReflections, look?: CreatureLook): MeshStandardMaterial {
    const material = source.clone();
    let packed = false;
    if (source.userData.creatureSkin === 1) {
      // 所有动物表面的金属度恒为零，不必重复采样同一张粗糙度图的金属通道。
      material.metalnessMap = null;
      const surface = { normal: source.normalMap, roughness: source.roughnessMap, packed: source.userData.creaturePackedSurface === 2 && source.map !== null };
      this.surfaces.set(material, surface);
      packed = surface.packed;
      this.apply(material, surface);
    } else {
      material.roughness = Math.min(material.roughness, .68);
    }
    // 在采样原图之后重新着色，深浅纹理、眼睛和高光仍然清晰；同一套程序共用等级色参数。
    const tone = look?.tone ? new Color(look.tone) : null;
    const accent = look?.accent ? new Color(look.accent) : tone;
    if (packed || tone) {
      material.onBeforeCompile = shader => {
        if (packed) shader.fragmentShader = packedCreatureShader(shader.fragmentShader);
        if (!tone) return;
        shader.uniforms.creatureTone = { value: tone };
        shader.uniforms.creatureAccent = { value: accent };
        shader.uniforms.creatureGlow = { value: look?.glow ?? 0 };
        shader.fragmentShader = 'uniform vec3 creatureTone, creatureAccent;\nuniform float creatureGlow;\n' + shader.fragmentShader
          .replace('#include <map_fragment>', `#include <map_fragment>
            vec3 coat = diffuseColor.rgb;
            float lightness = dot(coat, vec3(0.2126,0.7152,0.0722));
            float peak = max(max(coat.r, coat.g), coat.b) + 0.02;
            float chroma = (peak - min(min(coat.r, coat.g), coat.b)) / peak;
            vec3 rankTone = mix(creatureTone, creatureAccent, smoothstep(0.02, 0.35, (coat.b - coat.g) / peak));
            diffuseColor.rgb = mix(coat, rankTone * (1.6 * lightness), ${packed ? '0.84' : '0.34 + 0.55 * chroma'});`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            float rim = 1.0 - abs(dot(normal, normalize(vViewPosition)));
            totalEmissiveRadiance += rankTone * creatureGlow * (0.12 + rim * rim);`);
      };
      material.customProgramCacheKey = () => `creature-surface-${+packed}-${+!!tone}`;
    }
    reflections?.light(material);
    return material;
  }

  setReducedDetail(reduced: boolean): void {
    if (this.reduced === reduced) return;
    this.reduced = reduced;
    for (const [material, surface] of this.surfaces) this.apply(material, surface);
  }

  setScreenHeight(pixels: number): void {
    if (!Number.isFinite(pixels) || pixels < 0) return;
    this.setDistant(this.distant ? pixels < DETAIL_ON_PIXELS : pixels < DETAIL_OFF_PIXELS);
  }

  /** 首次入画常在远处。用实例自己的材质分帧准备两种组合，编译结束即还原距离状态。 */
  queuePrograms(programs: ScenePrograms, key: string, model: Object3D): void {
    if (this.reduced || !this.surfaces.size) {
      programs.queue(key, model);
      return;
    }
    for (const distant of [true, false]) {
      programs.queue(key + (distant ? '-far' : '-near'), model, compile => {
        const previous = this.distant;
        this.setDistant(distant);
        try { compile(); } finally { this.setDistant(previous); }
      });
    }
  }

  private setDistant(distant: boolean): void {
    if (this.distant === distant) return;
    this.distant = distant;
    for (const [material, surface] of this.surfaces) this.apply(material, surface);
  }

  private apply(material: MeshStandardMaterial, surface: Surface): void {
    const normal = this.reduced || this.distant ? null : surface.normal;
    const roughness = surface.packed ? null : surface.roughness;
    if (material.normalMap === normal && material.roughnessMap === roughness) return;
    material.normalMap = normal;
    material.roughnessMap = roughness;
    // 两种画质各编译一次；新入场的实例直接使用当前组合，共享同种着色程序。
    material.needsUpdate = true;
  }

  clear(): void {
    this.surfaces.clear();
  }
}
