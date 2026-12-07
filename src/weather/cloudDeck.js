// 云层：悬浮在沙盘上空的一层薄云，随风漂移，投影到地形上就是地形着色器里的云影。
// 噪声与 terrain/shaders.js 的 cloudShadow 完全一致（同一套 fbm、同一个 uCloudOffset），
// 所以云在云影的正上方；云量取天气云量与 minCover 的较大值，晴天也保留少量淡云。
// 装饰性模拟，不是气象数据。
import * as THREE from 'three';

const VERT = /* glsl */ `
uniform float uAlt;      // 云层高度（米）
uniform float uExag;
uniform float uScale;
varying vec2 vXZ;
void main() {
  vec3 p = vec3(position.x, uAlt * uExag * uScale, position.z);
  vXZ = p.xz;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform float uCloud;       // 云量 0..1（与地形云影同一个值）
uniform vec2 uCloudOffset;  // 与地形云影同一个偏移
uniform float uOpacity;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunVis;
uniform vec3 uAmbColor;
uniform float uAmbient;
uniform float uNight;
uniform float uDark;        // 云量越大越灰
uniform vec4 uBounds;       // x0, zN, x1, zS（沙盘范围）
uniform float uFade;        // 边缘淡出宽度（km）
varying vec2 vXZ;

// 与 terrain/shaders.js 的 hash21 / vnoise 逐字一致，保证云与云影对得上
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  return 0.5 * vnoise(p) + 0.3 * vnoise(p * 2.1 + 3.7) + 0.2 * vnoise(p * 4.3 + 9.1);
}

void main() {
  // 与 terrain/shaders.js 的 cloudShadow 逐字一致（频率 0.045 + 同样的重映射），云与云影才对得上
  vec2 p = vXZ * 0.045 + uCloudOffset;
  float n = fbm(p);
  float t = clamp((n - 0.30) / 0.40, 0.0, 1.0);
  // 边缘加一层高频细节：云边是絮状的，而不是一条平滑的等值线（云影仍用平滑版本）
  float detail = vnoise(p * 9.0 + 7.7) - 0.5;
  float th = 1.0 - uCloud;
  float cov = smoothstep(th - 0.10, th + 0.08, t + detail * 0.16); // 比云影陡：云边清楚，云影柔和
  float core = smoothstep(th + 0.02, th + 0.20, t); // 云芯：中心更实
  // 沙盘边缘淡出：云层不该在沙盘外突然截断
  float edge = smoothstep(0.0, uFade, vXZ.x - uBounds.x) * smoothstep(0.0, uFade, uBounds.z - vXZ.x)
             * smoothstep(0.0, uFade, vXZ.y - uBounds.y) * smoothstep(0.0, uFade, uBounds.w - vXZ.y);
  float a = (cov * 0.72 + core * 0.28) * uOpacity * edge;
  if (a < 0.004) discard;
  // 立体感：朝太阳方向偏移采样，密度下降的一侧就是受光面
  vec2 toSun = normalize(uSunDir.xz + vec2(1e-5, 0.0));
  float n2 = fbm(p + toSun * 0.05);
  float lightK = clamp(0.55 + (n - n2) * 4.0, 0.0, 1.0);
  vec3 lit = uSunColor * (0.72 + 0.45 * uSunVis) + uAmbColor * uAmbient * 0.4;
  vec3 shade = uAmbColor * (0.46 + 0.3 * uAmbient) + uSunColor * uSunVis * 0.18;
  vec3 col = mix(shade, lit, lightK);
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(lum) * 0.86, uDark * 0.45);
  col *= mix(1.0, 0.5, uNight);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const CLOUD_DECK_VERT = VERT;
export const CLOUD_DECK_FRAG = FRAG;

export function createCloudDeck({ extents, cfg }) {
  const D = cfg.cloudDeck || {};
  const M = D.margin ?? 40;
  const x0 = extents.x0 - M;
  const x1 = extents.x1 + M;
  const zN = extents.zN - M;
  const zS = extents.zS + M;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([x0, 0, zN, x1, 0, zN, x1, 0, zS, x0, 0, zS], 3));
  geo.setIndex([0, 2, 1, 0, 3, 2]);

  const uniforms = {
    uAlt: { value: D.alt ?? 3400 },
    uExag: { value: cfg.defaultExag },
    uScale: { value: cfg.worldScale },
    uCloud: { value: D.minCover ?? 0.24 },
    uCloudOffset: { value: new THREE.Vector2(0, 0) },
    uOpacity: { value: D.opacity ?? 0.62 },
    uSunDir: { value: new THREE.Vector3(-0.45, 0.79, -0.42).normalize() },
    uSunColor: { value: new THREE.Color('#fff6e8') },
    uSunVis: { value: 1 },
    uAmbColor: { value: new THREE.Color('#cfdcf0') },
    uAmbient: { value: 0.5 },
    uNight: { value: 0 },
    uDark: { value: 0 },
    uBounds: { value: new THREE.Vector4(extents.x0, extents.zN, extents.x1, extents.zS) },
    uFade: { value: D.fade ?? 30 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true, // 地形高于云层处会被地形挡住（云层默认高于最高峰）
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = 'cloud-deck';
  // 在地形、线路与云海之后绘制：云层盖在地形之上，但半透明，线路仍可辨认
  mesh.renderOrder = 8;

  const group = new THREE.Group();
  group.name = 'cloudDeck';
  group.add(mesh);

  return {
    group,
    update(dt, { cloud, offset, exag, sunDir, sunColor, sunVis, ambColor, ambient, night, dark }) {
      if (cloud != null) uniforms.uCloud.value = cloud;
      if (offset) uniforms.uCloudOffset.value.set(offset.x, offset.y);
      if (exag != null) uniforms.uExag.value = exag;
      if (sunDir) uniforms.uSunDir.value.copy(sunDir);
      if (sunColor) uniforms.uSunColor.value.setRGB(sunColor[0], sunColor[1], sunColor[2]);
      if (sunVis != null) uniforms.uSunVis.value = sunVis;
      if (ambColor) uniforms.uAmbColor.value.setRGB(ambColor[0], ambColor[1], ambColor[2]);
      if (ambient != null) uniforms.uAmbient.value = ambient;
      if (night != null) uniforms.uNight.value = night;
      if (dark != null) uniforms.uDark.value = dark;
    },
    setVisible(v) { group.visible = !!v; },
    setLow() { /* 单个平面，无实例可减 */ },
    state() {
      return {
        layer: 'above-terrain',
        renderOrder: mesh.renderOrder,
        depthTest: mat.depthTest,
        alt: uniforms.uAlt.value,
        cover: +uniforms.uCloud.value.toFixed(3),
        opacity: +uniforms.uOpacity.value.toFixed(3),
        visible: group.visible,
      };
    },
  };
}
