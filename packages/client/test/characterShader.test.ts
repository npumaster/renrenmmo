import { MeshStandardMaterial, ShaderChunk, ShaderLib, Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { optimizeCharacterShader } from '../src/characterShader';
import { militaryFabric } from '../src/militaryFabric';

function compile(material: MeshStandardMaterial) {
  const shader = { ...ShaderLib.standard, uniforms: {} };
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  // 展开标准材质的三个 PBR 片段，检查最终采样点而非仅检查缓存键。
  const fragment = shader.fragmentShader.replace(
    /#include <((?:roughnessmap|metalnessmap|aomap)_fragment)>/g,
    (_, name: keyof typeof ShaderChunk) => ShaderChunk[name],
  );
  return { ...shader, fragment };
}

describe('人物着色器', () => {
  it('四个权重分别判断，保留 Three.js 原有的位置、法线和切线蒙皮步骤', () => {
    const material = new MeshStandardMaterial();
    optimizeCharacterShader(material);
    const { vertexShader } = compile(material);
    for (const c of 'xyzw') {
      expect(vertexShader).toContain(`skinWeight.${c} != 0.0 ? getBoneMatrix( skinIndex.${c} ) : mat4( 0.0 )`);
    }
    expect(vertexShader).toContain('#include <skinnormal_vertex>');
    expect(vertexShader).toContain('#include <skinning_vertex>');
  });

  it('按纹理对象区分共用通道，切回内嵌图时恢复原缓存键，保留遮蔽和反射强度', () => {
    const orm = new Texture(), other = orm.clone();
    const material = new MeshStandardMaterial({ roughnessMap: orm, metalnessMap: other, aoMap: other });
    optimizeCharacterShader(material);
    const keys = new Set<string>(), initial = material.customProgramCacheKey();
    for (const metal of [other, orm]) for (const ao of [other, orm]) {
      material.metalnessMap = metal;
      material.aoMap = ao;
      keys.add(material.customProgramCacheKey());
      const { fragment } = compile(material);
      expect(fragment.match(/texture2D\( roughnessMap,/g)).toHaveLength(1);
      expect(fragment).toContain('vec4 texelRoughness =');
      expect(fragment.includes('texture2D( metalnessMap,')).toBe(metal !== orm);
      expect(fragment.includes('texture2D( aoMap,')).toBe(ao !== orm);
      if (metal === orm) expect(fragment).toContain('vec4 texelMetalness = texelRoughness');
      if (ao === orm) expect(fragment).toContain('texelRoughness.r');
      expect(fragment).toContain('metalnessFactor *= texelMetalness.b');
      expect(fragment).toContain('aoMapIntensity');
      expect(fragment).toContain('computeSpecularOcclusion');
      expect(fragment.indexOf('vec4 texelRoughness =')).toBeLessThan(fragment.indexOf('vec4 texelMetalness ='));
    }
    expect(keys.size).toBe(4);
    material.aoMap = material.metalnessMap = other;
    expect(material.customProgramCacheKey()).toBe(initial);
    material.roughnessMap = null;
    const { fragment } = compile(material);
    expect(fragment).toContain('texture2D( aoMap,');
    expect(fragment).toContain('texture2D( metalnessMap,');
  });

  it('军装保留局部坐标、纹饰和独立的程序缓存，不修改基础着色器', () => {
    const base = new MeshStandardMaterial(), army = base.clone();
    militaryFabric(army, { base: 0x8a5022, trim: 0xfdd451, stripes: 2 }, 7, 'chest');
    optimizeCharacterShader(army);
    optimizeCharacterShader(base);
    const { vertexShader, fragment, uniforms } = compile(army);
    expect(uniforms).toHaveProperty('uniformDesign');
    expect(vertexShader).toContain('fabricPosition = position');
    expect(fragment).toContain('totalEmissiveRadiance *= edging');
    expect(army.customProgramCacheKey()).not.toBe(base.customProgramCacheKey());
    expect(ShaderLib.standard.vertexShader).toContain('#include <skinbase_vertex>');
  });
});
