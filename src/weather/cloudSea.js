// 云海：按高度图做软岸线的水平云层。云顶以下的地形被盖住，高于云顶的山体露出。
// 两层：主层（较实）+ 上方薄雾层（更松散），让云顶有厚度感。
// 艺术化模拟，不是气象数据；云顶高度由界面滑块给定。
import * as THREE from 'three';

const VERT = /* glsl */ `
uniform float uAlt;      // 云顶高度（米）
uniform float uLift;     // 本层相对云顶的抬升（米）
uniform float uExag;
uniform float uScale;
varying vec3 vWorld;
void main() {
  vec3 p = vec3(position.x, (uAlt + uLift) * uExag * uScale, position.z);
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uHeight; // 高度图（.r = 高程，米；第 0 行 = 最北）
uniform vec4 uBounds;      // x0, zN, x1, zS
uniform float uAlt;
uniform float uSoft;       // 岸线过渡（米）
uniform float uBillow;     // 云顶起伏（米）
uniform float uOpacity;
uniform float uDrift;
uniform vec2 uWindDir;
uniform vec3 uSunColor;
uniform float uSunVis;
uniform vec3 uAmbColor;
uniform float uAmbient;
uniform float uNight;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
varying vec3 vWorld;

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
  return 0.55 * vnoise(p) + 0.3 * vnoise(p * 2.3 + 7.1) + 0.15 * vnoise(p * 5.1 + 3.3);
}

void main() {
  vec2 span = uBounds.zw - uBounds.xy;
  vec2 uv = (vWorld.xz - uBounds.xy) / span;
  float e = texture2D(uHeight, clamp(uv, 0.0, 1.0)).r;   // 地表高程（米）
  vec2 q = vWorld.xz * 0.045 + uWindDir * uDrift;
  float n = fbm(q);
  float n2 = fbm(q * 2.6 + 11.0);
  float top = uAlt + (n - 0.5) * uBillow;
  // 岸线：云顶高出地表越多越实；山体穿出云层处平滑淡出，没有硬交线
  float shore = smoothstep(0.0, uSoft, top - e);
  float a = clamp(shore * (0.86 + 0.14 * n2) * uOpacity, 0.0, 1.0);
  if (a < 0.004) discard;
  vec3 lit = uSunColor * (0.42 + 0.62 * uSunVis) + uAmbColor * uAmbient * 0.42;
  vec3 shade = uAmbColor * (0.2 + 0.26 * uAmbient) + uSunColor * uSunVis * 0.06;
  float lightK = clamp(0.1 + 1.2 * n + 0.42 * (n2 - 0.5), 0.0, 1.0);
  vec3 col = mix(shade, lit, lightK);
  col *= mix(1.0, 0.5, uNight);
  float camDist = length(vWorld - cameraPosition);
  col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, camDist) * 0.9);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createCloudSea({ extents, heightTex, cfg }) {
  const C = cfg.sea;
  const group = new THREE.Group();
  group.name = 'cloudSea';
  const w = extents.x1 - extents.x0;
  const d = extents.zS - extents.zN;
  const windAz = ((C.windAz || 250) * Math.PI) / 180;
  const windDir = new THREE.Vector2(Math.sin(windAz), -Math.cos(windAz));

  function makeLayer(lift, opacity, billow) {
    const geo = new THREE.PlaneGeometry(w, d, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate((extents.x0 + extents.x1) / 2, 0, (extents.zN + extents.zS) / 2);
    const uniforms = {
      uHeight: { value: heightTex },
      uBounds: { value: new THREE.Vector4(extents.x0, extents.zN, extents.x1, extents.zS) },
      uAlt: { value: C.defaultAlt },
      uLift: { value: lift },
      uSoft: { value: C.soft },
      uBillow: { value: billow },
      uOpacity: { value: opacity },
      uDrift: { value: 0 },
      uWindDir: { value: windDir },
      uExag: { value: cfg.defaultExag },
      uScale: { value: cfg.worldScale },
      uSunColor: { value: new THREE.Color('#fff6e8') },
      uSunVis: { value: 1 },
      uAmbColor: { value: new THREE.Color('#cfdcf0') },
      uAmbient: { value: 0.5 },
      uNight: { value: 0 },
      uFogColor: { value: new THREE.Color('#171c23') },
      uFogNear: { value: cfg.fog.near },
      uFogFar: { value: cfg.fog.far },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5; // 在地形与线路之后：云海盖住云顶以下的线路
    group.add(mesh);
    return { mesh, uniforms };
  }

  const main = makeLayer(0, C.opacity, C.billow);
  const wisp = makeLayer(C.wispLift, C.wispOpacity, C.billow * 1.6);
  group.visible = false;

  let drift = 0;
  let alt = C.defaultAlt;

  return {
    group,
    update(dt, { alt: altM, exag, wind = 1, sunColor, sunVis, ambColor, ambient, night, fogColor, fogNear, fogFar }) {
      if (altM != null) alt = altM;
      drift += dt * C.speed * wind;
      for (const L of [main, wisp]) {
        const u = L.uniforms;
        u.uAlt.value = alt;
        u.uDrift.value = drift * (L === wisp ? 1.4 : 1);
        if (exag != null) u.uExag.value = exag;
        if (sunColor) u.uSunColor.value.setRGB(sunColor[0], sunColor[1], sunColor[2]);
        if (sunVis != null) u.uSunVis.value = sunVis;
        if (ambColor) u.uAmbColor.value.setRGB(ambColor[0], ambColor[1], ambColor[2]);
        if (ambient != null) u.uAmbient.value = ambient;
        if (night != null) u.uNight.value = night;
        if (fogColor) u.uFogColor.value.setRGB(fogColor[0], fogColor[1], fogColor[2]);
        if (fogNear != null) u.uFogNear.value = fogNear;
        if (fogFar != null) u.uFogFar.value = fogFar;
      }
    },
    setVisible(v) { group.visible = !!v; },
    setLow(v) { wisp.mesh.visible = !v; },
    state() {
      return {
        on: group.visible,
        alt,
        yKm: +(alt * main.uniforms.uExag.value * main.uniforms.uScale.value).toFixed(4),
        drift: +drift.toFixed(3),
        layers: group.children.length,
        wisp: wisp.mesh.visible,
      };
    },
  };
}
