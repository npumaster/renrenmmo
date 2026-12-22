declare module 'virtual:world-surfaces' {
  import type { Node } from 'three/webgpu';

  export function treeWind(...args: Node[]): Node<'vec3'>;
  export const grassWind: typeof treeWind;
  export function masonry(...args: Node[]): Node<'vec3'>;
  export function rock(...args: Node[]): Node<'mat3'>;
  export const pebble: typeof rock;

  // 每组函数返回三列，承载底色、法线、粗糙度或自发光。
  export function ground(...args: Node[]): Node<'mat3'>;
  export function river(...args: Node[]): Node<'mat3'>;
  export function uniformFabric(...args: Node[]): Node<'mat3'>;
}
