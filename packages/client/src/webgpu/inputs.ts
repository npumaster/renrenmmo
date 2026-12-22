import { type IUniform, type Material } from 'three';

type Shader = Parameters<Material['onBeforeCompile']>[0];

/** 游戏的自定义材质钩子只写入 uniform 和改写着色片段。两种后端共用原来的纹理与动态参数。 */
export function materialInputs(material: Material, fragmentShader = '', vertexShader = '') {
  const shader = { uniforms: {}, vertexShader, fragmentShader } as Shader;
  // 只执行本项目不依赖 GL 上下文的着色片段钩子，保留原材质作为 this。
  Reflect.apply(material.onBeforeCompile, material, [shader]);
  return shader;
}

export type Inputs = Record<string, IUniform>;
