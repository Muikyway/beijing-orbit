// 天空穹顶：渐变天空 + 太阳圆盘与光晕 + 夜间星空。
// 颜色由 JS 侧按太阳高度角与云量算出（见 computeSky），着色器只负责混合与叠加。
import * as THREE from 'three';

const skyVert = [
  'varying vec3 vDir;',
  'void main() {',
  '  vDir = normalize(position);',
  '  vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);',
  '  gl_Position = p.xyww;',
  '}',
].join('\n');

const skyFrag = [
  'uniform vec3 uZenith;',
  'uniform vec3 uHorizon;',
  'uniform vec3 uGround;',
  'uniform vec3 uSunDir;',
  'uniform vec3 uSunColor;',
  'uniform float uSunVis;',
  'uniform float uNight;',
  'varying vec3 vDir;',
  'float hash(vec2 p) {',
  '  p = fract(p * vec2(123.34, 456.21));',
  '  p += dot(p, p + 45.32);',
  '  return fract(p.x * p.y);',
  '}',
  'void main() {',
  '  vec3 d = normalize(vDir);',
  '  float h = d.y;',
  '  float t = pow(clamp(h, 0.0, 1.0), 0.55);',
  '  vec3 col = mix(uHorizon, uZenith, t);',
  '  col = mix(col, uGround, smoothstep(0.0, -0.12, h));',
  '  float sd = max(dot(d, normalize(uSunDir)), 0.0);',
  '  // 太阳圆盘 + 两层光晕（米氏散射的近似）',
  '  float disk = smoothstep(0.99935, 0.99985, sd);',
  '  float glow = pow(sd, 260.0) * 0.85 + pow(sd, 60.0) * 0.34 + pow(sd, 14.0) * 0.12;',
  '  col += uSunColor * (disk * 2.6 + glow) * uSunVis;',
  '  // 夜间星空：只在上半球、随夜色强度出现',
  '  if (uNight > 0.01 && h > 0.02) {',
  '    vec2 g = d.xz / (0.35 + h) * 90.0;',
  '    vec2 id = floor(g);',
  '    float r = hash(id);',
  '    float star = step(0.992, r) * smoothstep(0.35, 0.0, length(fract(g) - 0.5));',
  '    col += vec3(0.85, 0.9, 1.0) * star * uNight * 0.9;',
  '  }',
  '  gl_FragColor = vec4(col, 1.0);',
  '  #include <tonemapping_fragment>',
  '  #include <colorspace_fragment>',
  '}',
].join('\n');

// 按太阳高度角与云量算天空颜色
function lerp3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function hex(h) {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
}
// 天空整体压暗：沙盘是深色展陈基调，天空只提供「方向感」与地平线暖色，不抢地形的亮度
const SKY = {
  nightZ: hex('#04060c'), nightH: hex('#0b101b'),
  twZ: hex('#121a30'), twH: hex('#9a5a3c'),
  dayZ: hex('#132338'), dayH: hex('#3a5876'),
  gray: hex('#3c434d'),
};

export function computeSky(alt, cloud) {
  let z;
  let h;
  if (alt <= -6) {
    z = SKY.nightZ;
    h = SKY.nightH;
  } else if (alt <= 6) {
    const t = (alt + 6) / 12;
    z = lerp3(SKY.nightZ, SKY.twZ, t);
    h = lerp3(SKY.nightH, SKY.twH, t);
  } else if (alt <= 32) {
    const t = (alt - 6) / 26;
    z = lerp3(SKY.twZ, SKY.dayZ, t);
    h = lerp3(SKY.twH, SKY.dayH, t);
  } else {
    z = SKY.dayZ;
    h = SKY.dayH;
  }
  // 云量：向灰色（亮度保持）混合
  const g = 0.2126 * z[0] + 0.7152 * z[1] + 0.0722 * z[2];
  const lum = Math.max(0.05, g) * 1.15;
  const grayZ = [lum * 0.92, lum * 0.96, lum * 1.02];
  const lumH = Math.max(0.06, 0.2126 * h[0] + 0.7152 * h[1] + 0.0722 * h[2]) * 0.92;
  const grayH = [lumH, lumH * 1.02, lumH * 1.06];
  const k = Math.min(1, cloud * 0.85);
  z = lerp3(z, grayZ, k);
  h = lerp3(h, grayH, k);
  const day = Math.min(Math.max((alt + 6) / 12, 0), 1);
  const sunVis = (1 - Math.min(1, cloud) * 0.92) * Math.min(Math.max((alt + 1) / 3, 0), 1);
  return { zenith: z, horizon: h, sunVis, night: 1 - day, day };
}

export function createSky() {
  const uniforms = {
    uZenith: { value: new THREE.Color('#28558c') },
    uHorizon: { value: new THREE.Color('#9fbcd6') },
    uGround: { value: new THREE.Color('#12161c') },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color('#ffffff') },
    uSunVis: { value: 1 },
    uNight: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: skyVert,
    fragmentShader: skyFrag,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;

  function update({ sunDir, sunColor, alt, cloud, ground }) {
    const s = computeSky(alt, cloud);
    uniforms.uZenith.value.setRGB(s.zenith[0], s.zenith[1], s.zenith[2]);
    uniforms.uHorizon.value.setRGB(s.horizon[0], s.horizon[1], s.horizon[2]);
    if (ground) uniforms.uGround.value.setRGB(ground[0], ground[1], ground[2]);
    uniforms.uSunDir.value.copy(sunDir);
    uniforms.uSunColor.value.setRGB(sunColor[0], sunColor[1], sunColor[2]);
    uniforms.uSunVis.value = s.sunVis;
    uniforms.uNight.value = s.night;
    return s;
  }

  return { mesh, uniforms, update };
}
