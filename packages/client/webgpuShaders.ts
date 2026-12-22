import { BufferGeometry, MeshStandardMaterial, Texture } from 'three';
import type { FunctionDeclaration, VariableDeclaration } from 'three/addons/transpiler/AST.js';
import GLSLDecoder from 'three/addons/transpiler/GLSLDecoder.js';
import TSLEncoder from 'three/addons/transpiler/TSLEncoder.js';
import Transpiler from 'three/addons/transpiler/Transpiler.js';
import type { Plugin } from 'vite';
import { groundShader } from './src/assets/landscape/ground.generated.ts';
import { soilFinish, windMaterial } from './src/ecology.ts';
import { masonryMaterial, rockMaterial } from './src/stoneMaterials.ts';
import { makeWater } from './src/isleSurface.ts';
import { militaryFabric } from './src/militaryFabric.ts';
import { materialInputs } from './src/webgpu/inputs.ts';

// r187 的 GLSL 解码器已标注写入点。被重赋值的局部量需生成 TSL 变量，
// 否则如 grain = texture2D(...) 会试图写入常量。内联函数允许直接传纹理节点。
class SurfaceEncoder extends TSLEncoder {
  override emitVariables(node: VariableDeclaration, root = true): string {
    const variable = node as VariableDeclaration & { linker: { assignments: unknown[] }; needsToVar: boolean };
    variable.needsToVar = variable.linker.assignments.length > 0;
    return super.emitVariables(node, root);
  }

  override emitFunction(node: FunctionDeclaration): string {
    Object.assign(node, { layout: false });
    return super.emitFunction(node);
  }
}

function stoneShader(distant: boolean) {
  const rock = rockMaterial(new Texture(), distant);
  const body = materialInputs(rock, '#include <map_fragment>\n#include <normal_fragment_maps>').fragmentShader
    .replace('#include <normal_fragment_maps>', '');
  rock.dispose();
  return `
    mat3 ${distant ? 'pebble' : 'rock'}(vec3 vRockPosition, vec3 vRockDirection, vec3 vViewPosition,
      vec3 diffuseColor, vec3 normal, sampler2D uRockSurface) {
      ${body}
      return mat3(diffuseColor, normal, vec3(0.));
    }
  `;
}

function gustShader(tree: boolean) {
  const source = new MeshStandardMaterial();
  const leaf = windMaterial(source, { value: 0 }, { value: 0 }, tree, false);
  const wind = materialInputs(leaf, '', '#include <project_vertex>').vertexShader;
  const start = wind.indexOf('float top'), end = wind.indexOf('vec4 mvPosition');
  if (start < 0 || end <= start) throw new Error('请核对风摆着色片段');
  leaf.dispose();
  source.dispose();
  return `
    vec3 ${tree ? 'treeWind' : 'grassWind'}(vec3 standing, vec3 position, float uWindTime, float uWindQuality) {
      vec2 displaced = standing.xz;
      ${wind.slice(start, end).replace('standing.xz +=', 'displaced +=')}
      return vec3(displaced.x, standing.y, displaced.y);
    }
  `;
}

/** 构建时只提取公式。纹理、颜色、昼夜和画质仍由运行中的场景提供。 */
export function surfaceFunctions(): string {
  const river = makeWater(new BufferGeometry(), 8, [new Float32Array(8), new Float32Array(8)], new Texture(), [], () => .5);
  const water = materialInputs(river.mesh.material, '#include <map_fragment>').fragmentShader;
  river.dispose();
  const coat = new MeshStandardMaterial();
  militaryFabric(coat, { base: 0, trim: 0, stripes: 0 }, 1, '');
  const fabric = materialInputs(coat, '#include <color_fragment>').fragmentShader.split('#include <color_fragment>')[1];
  coat.dispose();
  if (!water.includes('riverNormal') || !fabric?.includes('edging')) throw new Error('请核对河流与军装的着色片段');
  const wall = masonryMaterial(new Texture());
  const block = materialInputs(wall, '#include <map_fragment>').fragmentShader;
  wall.dispose();
  const source = `
    ${stoneShader(false)}
    ${stoneShader(true)}
    ${gustShader(false)}
    ${gustShader(true)}
    vec3 masonry(vec3 vBlock, float vBlockTop, vec3 diffuseColor, sampler2D uStoneGrain) {
      ${block}
      return diffuseColor;
    }
    mat3 ground(vec2 vTerrain, vec2 metres, vec4 region, vec4 blend, float uGroundQuality, vec3 vViewPosition,
      sampler2D uGrass, sampler2D uDirt, sampler2D uStone, sampler2D uField, sampler2D uSlabs, sampler2D uCover) {
      vec3 diffuseColor = vec3(1.);
      ${groundShader.surface}
      ${soilFinish}
      ${groundShader.roughness}
      return mat3(diffuseColor, vec3(slopes.x, 1., slopes.y), vec3(roughnessFactor));
    }
    mat3 river(vec2 vRiver, vec3 vWaterPoint, float vCurrent, float uWaterSize, vec3 cameraPosition, float uClock,
      vec3 uSky, vec4 uOrb, vec2 uPathDomain, float uDetail,
      sampler2D uShore, sampler2D uPath, sampler2D uCurrent, sampler2D uWake, sampler2D uReflections) {
      vec3 diffuseColor = vec3(1.);
      vec3 totalEmissiveRadiance = vec3(0.);
      ${water}
      return mat3(diffuseColor, riverNormal, totalEmissiveRadiance);
    }
    mat3 uniformFabric(vec3 fabricPosition, vec3 uniformBase, vec3 uniformTrim, vec4 uniformDesign,
      vec3 diffuseColor, vec3 totalEmissiveRadiance) {
      ${fabric.trim().slice(1, -1)}
      return mat3(diffuseColor, totalEmissiveRadiance, vec3(0.));
    }
  `;
  return new Transpiler(new GLSLDecoder(), new SurfaceEncoder()).parse(source
    .replaceAll('diffuseColor.rgb', 'diffuseColor').replaceAll('hash', 'starHash'));
}

export function webgpuShaders(): Plugin {
  const id = 'virtual:world-surfaces';
  return {
    name: 'renrenmmo-webgpu-shaders',
    resolveId(name) { if (name === id) return '\0' + id; },
    load(name) { if (name === '\0' + id) return surfaceFunctions(); },
  };
}
