import {
  BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial, PlaneGeometry, Points,
  ShaderMaterial, type BufferGeometry, type Node, type Renderer,
} from 'three/webgpu';
import {
  abs, attribute, cameraProjectionMatrix, clamp, cos, float, fract, max, min, mix, modelViewMatrix,
  positionGeometry, reference, screenSize, sin, smoothstep, uv, vec2, vec3, vec4,
} from 'three/tsl';
import type { Inputs } from './inputs';

// WebGPU 点图元只有一个像素。一个原粒子对应一片朝向相机的方形，在裁剪空间按实际像素展开。
function billboard(clip: Node<'vec4'>, size: Node<'float'>) {
  const offset = positionGeometry.xy.mul(size).div(screenSize).mul(clip.w);
  return clip.add(vec4(offset, 0, 0));
}

function fragments(node: NodeMaterial) {
  const seed = attribute('seed', 'vec3'), style = attribute('style', 'vec3');
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(seed, 1)));
  node.vertexNode = billboard(clip, clamp(style.x.mul(740).div(max(1, clip.w)), 1, 32));
  const p = vec2(uv().x.sub(.5), uv().y.oneMinus().sub(.5));
  const dust = smoothstep(.04, .5, p.length()).oneMinus();
  const spark = smoothstep(.18, .5, abs(p.x).mul(1.5).add(abs(p.y))).oneMinus();
  const chip = abs(p.x.add(p.y.mul(.65))).lessThanEqual(.39).and(
    abs(p.y.sub(p.x.mul(.2))).lessThanEqual(.32)).select(1, 0);
  const alpha = style.z.greaterThan(1.5).select(dust, style.z.greaterThan(.5).select(spark, chip));
  node.fragmentNode = vec4(attribute('tint', 'vec3'), alpha.mul(style.y));
}

function enchantment(node: NodeMaterial, u: Inputs) {
  const seed = attribute('seed', 'vec3');
  const number = (name: string) => reference('value', 'float', u[name]);
  const age = number('age'), power = number('power'), surge = number('surge');
  const orbit = seed.y.greaterThan(.5);
  const hidden = orbit.and(number('reduced').greaterThan(.5).or(power.lessThan(.5).and(seed.x.greaterThan(.5))));
  const t = fract(seed.x.add(age.mul(orbit.select(.39, .21))));
  const angle = t.mul(power.mul(.6).add(1.2)).add(seed.z).add(age.mul(.25)).mul(6.28318);
  const envelope = sin(t.mul(3.14159));
  const width = number('radius').mul(orbit.select(power.mul(.65).add(1).add(surge), float(.15))).mul(envelope);
  const local = vec3(cos(angle).mul(width), t, sin(angle).mul(width));
  const view = modelViewMatrix.mul(vec4(local, 1));
  const spark = envelope.mul(sin(age.mul(.8).add(seed.z).mul(6.28318)).mul(.42).add(.58).add(surge.mul(.7))).toVarying();
  const size = orbit.select(.14, .10).add(power.mul(.07)).add(surge.mul(.09));
  const scale = screenSize.y.mul(.5).mul(cameraProjectionMatrix.mul(vec4(0, 1, 0, 0)).y);
  const pixels = clamp(size.mul(scale).div(max(.1, view.z.negate())), power.add(2.2), 32);
  node.vertexNode = billboard(cameraProjectionMatrix.mul(view), hidden.select(float(0), pixels));

  const p = abs(uv().mul(2).sub(1));
  const halo = max(0, p.dot(p).oneMinus());
  const star = max(0, min(p.x, p.y).mul(7).oneMinus()).pow(2).mul(halo);
  const center = halo.pow(6);
  const color = mix(reference('value', 'color', u.tint), reference('value', 'color', u.core), center);
  node.fragmentNode = vec4(color, center.add(star.mul(.42)).add(halo.mul(.18)).mul(spark));
}

function particleQuads(geometry: BufferGeometry, material: ShaderMaterial) {
  const plane = new PlaneGeometry(2, 2);
  const quads = new InstancedBufferGeometry();
  quads.setIndex(plane.index);
  quads.setAttribute('position', plane.attributes.position);
  quads.setAttribute('uv', plane.attributes.uv);
  const attributes: [BufferAttribute, InstancedBufferAttribute][] = [];
  for (const [name, source] of Object.entries(geometry.attributes)) {
    if (!(source instanceof BufferAttribute)) continue;
    const part = new InstancedBufferAttribute(source.array, source.itemSize, source.normalized).setUsage(source.usage);
    quads.setAttribute(name === 'position' ? 'seed' : name, part);
    attributes.push([source, part]);
  }
  const node = new NodeMaterial();
  node.transparent = true;
  node.depthWrite = false;
  node.toneMapped = material.toneMapped;
  node.blending = material.blending;
  if (material.uniforms.age) enchantment(node, material.uniforms);
  else fragments(node);

  const mesh = new Mesh(quads, node);
  // 绘制时沿用原来的挂点矩阵、动画缓冲和有效数量。每个发射器只建一次，随源材质释放。
  mesh.onBeforeRender = () => {
    quads.instanceCount = Math.min(geometry.drawRange.count, geometry.attributes.position.count);
    for (const [source, part] of attributes) part.version = source.version;
  };
  material.addEventListener('dispose', function release() {
    material.removeEventListener('dispose', release);
    quads.dispose();
    node.dispose();
  });
  return mesh;
}

export function installParticles(renderer: Renderer): void {
  const batches = new WeakMap<Points, ReturnType<typeof particleQuads>>();
  renderer.setRenderObjectFunction((object, scene, camera, geometry, material, group, lights, clip, pass) => {
    if (object instanceof Points && material instanceof ShaderMaterial) {
      let mesh = batches.get(object);
      if (!mesh) {
        mesh = particleQuads(geometry, material);
        batches.set(object, mesh);
      }
      mesh.matrixWorld.copy(object.matrixWorld);
      return renderer.renderObject(mesh, scene, camera, mesh.geometry, mesh.material, group, lights, clip, pass);
    }
    renderer.renderObject(object, scene, camera, geometry, material, group, lights, clip, pass);
  });
}
