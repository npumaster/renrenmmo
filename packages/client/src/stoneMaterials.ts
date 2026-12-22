import * as THREE from 'three';

export function rockMaterial(surface: THREE.Texture, low: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.94, vertexColors: true });
  material.customProgramCacheKey = () => low ? 'rock-surface-distant' : 'rock-surface';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRockSurface = { value: surface };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vRockPosition;
      varying vec3 vRockDirection;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        mat4 rockModel = modelMatrix;
        #ifdef USE_INSTANCING
          rockModel = rockModel * instanceMatrix;
        #endif
        vRockPosition = (rockModel * vec4(position, 1.0)).xyz;
        mat3 rockBasis = mat3(rockModel);
        vec3 rockScaleSquared = vec3(dot(rockBasis[0], rockBasis[0]), dot(rockBasis[1], rockBasis[1]), dot(rockBasis[2], rockBasis[2]));
        vRockDirection = rockBasis * (normal / rockScaleSquared);
      `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D uRockSurface;
      varying vec3 vRockPosition;
      varying vec3 vRockDirection;`)
      .replace('#include <map_fragment>', `
        vec3 rockAxis = normalize(vRockDirection);
        vec3 rockPoint = vRockPosition * 0.66;
        ${low ? `
          vec4 rockPaint = texture2D(uRockSurface, vec2(rockPoint.x + rockPoint.z * 0.63, rockPoint.z + rockPoint.y * 0.86));
        ` : `
          vec3 weights = abs(rockAxis);
          weights *= weights;
          weights *= weights;
          weights /= dot(weights, vec3(1.0));
          vec4 rockPaint =
              texture2D(uRockSurface, rockPoint.zy + vec2(0.43, 0.26)) * weights.x
            + texture2D(uRockSurface, rockPoint.xz) * weights.y
            + texture2D(uRockSurface, rockPoint.xy + vec2(0.17, 0.07)) * weights.z;
        `}
        float damp = 1.0 - smoothstep(0.055, 0.55, vRockPosition.y);
        float upward = max(0.0, rockAxis.y);
        float lichen = smoothstep(0.53, 0.86, rockPaint.b) * (0.26 + upward * 0.38);
        float moss = smoothstep(0.52, 0.81, rockPaint.b) * (damp * 0.54 + upward * 0.14);
        float dark = rockPaint.a * ${low ? '0.23' : '0.41'};
        vec3 mineral = diffuseColor.rgb * ((0.69 + rockPaint.r * 0.66) * (1.0 - dark - damp * 0.13));
        mineral = mix(mineral, mineral * vec3(1.25, 1.23, 0.93), lichen);
        diffuseColor.rgb = mix(mineral, vec3(0.132, 0.171, 0.064), moss);
      `);
    if (low) return;
    // 用视空间表面梯度做小尺度凹凸，三面混合处也保持一致。
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec3 rockDx = dFdx(-vViewPosition);
      vec3 rockDy = dFdy(-vViewPosition);
      vec3 rockRight = cross(rockDy, normal);
      vec3 rockUp = cross(normal, rockDx);
      float rockDet = dot(rockDx, rockRight);
      vec3 rockGradient = dFdx(rockPaint.g) * rockRight + dFdy(rockPaint.g) * rockUp;
      normal = normalize(max(abs(rockDet), 1e-7) * normal - sign(rockDet) * rockGradient * 0.028);
    `);
  };
  return material;
}

export function masonryMaterial(dust: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.98 });
  material.customProgramCacheKey = () => 'weathered-masonry';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStoneGrain = { value: dust };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vBlock;
      varying float vBlockTop;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vBlock = (instanceMatrix * vec4(position, 1.0)).xyz;
        vBlockTop = max(0.0, normal.y);
      `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vBlock;
      varying float vBlockTop;
      uniform sampler2D uStoneGrain;`)
      .replace('#include <map_fragment>', `
        vec2 grainUV = mix(vec2(vBlock.x + vBlock.z * 0.79, vBlock.y * 1.18), vBlock.xz, vBlockTop);
        float grit = texture2D(uStoneGrain, grainUV * 0.74).r;
        float weather = mix(0.72, 1.23, smoothstep(0.25, 0.46, grit));
        float damp = 1.0 - smoothstep(0.15, 1.36, vBlock.y);
        float moss = smoothstep(0.36, 0.445, grit) * (0.10 + vBlockTop * 0.63 + damp * 0.19);
        diffuseColor.rgb = mix(diffuseColor.rgb * weather, vec3(0.131, 0.174, 0.079), moss);
      `);
  };
  return material;
}
