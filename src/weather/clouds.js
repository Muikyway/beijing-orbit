// 云朵：实例化公告板云团。每朵云由若干软边团块组成，随风漂移，出现比例随天气云量增减。
// 艺术化模拟，不是气象数据；地形着色器里的云影是独立的程序噪声，与云朵位置不一一对应。
import * as THREE from 'three';

const VERT = /* glsl */ `
attribute vec3 aCenter;   // 云团中心：x（km）、高度（米）、z（km）
attribute vec3 aOffset;   // 团块相对云团中心的偏移：x / z 为 km，y 为米
attribute vec2 aSize;     // 团块宽高（km）
attribute vec2 aSeed;     // 随机种子、出现阈值
uniform float uTime;
uniform vec2 uWind;       // 漂移速度向量（km/s）
uniform vec4 uBounds;     // x0, zN, x1, zS
uniform float uExag;
uniform float uScale;
uniform float uCover;     // 出现比例 0..1
uniform float uOpacity;
uniform float uFade;      // 沙盘边缘淡出宽度（km）
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;

void main() {
  vUv = uv;
  vec2 span = uBounds.zw - uBounds.xy;
  vec2 rel = mod(aCenter.xz + uWind * uTime - uBounds.xy, span);
  vec2 c = uBounds.xy + rel;
  float edge = smoothstep(0.0, uFade, rel.x) * smoothstep(0.0, uFade, span.x - rel.x)
             * smoothstep(0.0, uFade, rel.y) * smoothstep(0.0, uFade, span.y - rel.y);
  float vis = smoothstep(aSeed.y - 0.05, aSeed.y + 0.05, uCover);
  vAlpha = vis * uOpacity * edge;
  vSeed = aSeed.x;
  vec3 center = vec3(c.x + aOffset.x, (aCenter.y + aOffset.y) * uExag * uScale, c.y + aOffset.z);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 p = center + right * position.x * aSize.x + up * position.y * aSize.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uSunColor;
uniform float uSunVis;
uniform vec3 uAmbColor;
uniform float uAmbient;
uniform float uNight;
uniform float uDark;      // 云量越大越灰
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;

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

void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q * vec2(1.0, 1.2));
  float n = vnoise(vUv * 3.0 + vSeed * 17.0) * 0.62 + vnoise(vUv * 6.5 + vSeed * 31.0) * 0.38;
  float body = smoothstep(1.0, 0.22, r + (n - 0.5) * 0.75);
  body *= mix(0.5, 1.0, smoothstep(-0.95, -0.15, q.y));   // 云底压平、略薄
  float a = body * vAlpha;
  if (a < 0.004) discard;
  vec3 lit = uSunColor * (0.5 + 0.62 * uSunVis) + uAmbColor * uAmbient * 0.4;
  vec3 shade = uAmbColor * (0.26 + 0.34 * uAmbient) + uSunColor * uSunVis * 0.12;
  float lightK = clamp(0.5 + 0.42 * q.y + (n - 0.5) * 0.55, 0.0, 1.0);
  vec3 col = mix(shade, lit, lightK);
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(lum) * 0.86, uDark * 0.45);
  col *= mix(1.0, 0.5, uNight);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createClouds({ extents, cfg, reduced = false }) {
  const C = cfg.clouds;
  const group = new THREE.Group();
  group.name = 'clouds';
  const N = C.count * C.blobs;
  const aCenter = new Float32Array(N * 3);
  const aOffset = new Float32Array(N * 3);
  const aSize = new Float32Array(N * 2);
  const aSeed = new Float32Array(N * 2);
  // 云朵是背景层：分布范围向沙盘外扩一圈（margin），否则全被地形挡住
  const M = C.margin ?? 60;
  const bx0 = extents.x0 - M;
  const bx1 = extents.x1 + M;
  const bzN = extents.zN - M;
  const bzS = extents.zS + M;
  const spanX = bx1 - bx0;
  const spanZ = bzS - bzN;
  let k = 0;
  for (let i = 0; i < C.count; i++) {
    const cx = bx0 + Math.random() * spanX;
    const cz = bzN + Math.random() * spanZ;
    const alt = C.altMin + Math.random() * (C.altMax - C.altMin);
    const w = C.sizeMin + Math.random() * (C.sizeMax - C.sizeMin);
    // 阈值按云团均匀分布：云量线性控制「出现多少朵云」
    const th = (i + Math.random()) / C.count;
    for (let b = 0; b < C.blobs; b++) {
      aCenter[k * 3] = cx;
      aCenter[k * 3 + 1] = alt;
      aCenter[k * 3 + 2] = cz;
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * w * 0.42;
      aOffset[k * 3] = Math.cos(ang) * rad;
      aOffset[k * 3 + 1] = (Math.random() - 0.3) * w * 55;
      aOffset[k * 3 + 2] = Math.sin(ang) * rad * 0.6;
      const bw = w * (0.45 + Math.random() * 0.4);
      aSize[k * 2] = bw;
      aSize[k * 2 + 1] = bw * (0.55 + Math.random() * 0.25);
      aSeed[k * 2] = Math.random() * 10;
      aSeed[k * 2 + 1] = th;
      k++;
    }
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(aCenter, 3));
  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(aOffset, 3));
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(aSize, 2));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 2));
  geo.instanceCount = N;

  const windAz = ((C.windAz || 250) * Math.PI) / 180;
  const uniforms = {
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2(Math.sin(windAz) * C.speed, -Math.cos(windAz) * C.speed) },
    uBounds: { value: new THREE.Vector4(bx0, bzN, bx1, bzS) },
    uExag: { value: cfg.defaultExag },
    uScale: { value: cfg.worldScale },
    uCover: { value: C.coverClear },
    uOpacity: { value: C.opacity },
    uFade: { value: C.fade },
    uSunColor: { value: new THREE.Color('#fff6e8') },
    uSunVis: { value: 1 },
    uAmbColor: { value: new THREE.Color('#cfdcf0') },
    uAmbient: { value: 0.5 },
    uNight: { value: 0 },
    uDark: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  // 背景层：在天空穹顶之后、地形之前绘制，且不做深度测试 —— 云朵只出现在沙盘之外的背景里，
  // 永远不盖住地形、线路、标注与云海。
  mesh.renderOrder = -50;
  group.add(mesh);

  let time = 0;
  let low = false;

  return {
    group,
    count: () => N,
    update(dt, { cover, wind = 1, exag, sunColor, sunVis, ambColor, ambient, night, dark }) {
      if (!reduced) time += dt * wind;
      uniforms.uTime.value = time;
      if (cover != null) uniforms.uCover.value = cover;
      if (exag != null) uniforms.uExag.value = exag;
      if (sunColor) uniforms.uSunColor.value.setRGB(sunColor[0], sunColor[1], sunColor[2]);
      if (sunVis != null) uniforms.uSunVis.value = sunVis;
      if (ambColor) uniforms.uAmbColor.value.setRGB(ambColor[0], ambColor[1], ambColor[2]);
      if (ambient != null) uniforms.uAmbient.value = ambient;
      if (night != null) uniforms.uNight.value = night;
      if (dark != null) uniforms.uDark.value = dark;
    },
    setVisible(v) { group.visible = !!v; },
    setLow(v) {
      low = !!v;
      geo.instanceCount = Math.max(C.blobs, Math.floor((N * (low ? 0.5 : 1)) / C.blobs) * C.blobs);
    },
    state() {
      return {
        clouds: C.count,
        blobs: C.blobs,
        instances: geo.instanceCount,
        layer: 'background',
        renderOrder: mesh.renderOrder,
        depthTest: mat.depthTest,
        cover: +uniforms.uCover.value.toFixed(3),
        opacity: +uniforms.uOpacity.value.toFixed(3),
        visible: group.visible,
        time: +time.toFixed(2),
        reduced: !!reduced,
      };
    },
  };
}
