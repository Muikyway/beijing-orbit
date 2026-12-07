// GLSL：高度采样、等高线、高程色带、晕渲、分区着色、日照 / 云影 / 水面反光、雾。
// 约定：世界 1 单位 = 1 km；x 向东，z 向南（北 = -z）；y = 高程(米) × 夸张 × 0.001。

const SAMPLE_CHUNK = /* glsl */ `
uniform sampler2D uHeight;
uniform vec2 uTexSize;

// 手动双线性（4 次最近邻采样），不依赖浮点纹理线性过滤扩展
float elevBilinear(vec2 uv) {
  vec2 st = uv * uTexSize - 0.5;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 b = (i + 0.5) / uTexSize;
  vec2 d = 1.0 / uTexSize;
  float s0 = texture2D(uHeight, b).r;
  float s1 = texture2D(uHeight, b + vec2(d.x, 0.0)).r;
  float s2 = texture2D(uHeight, b + vec2(0.0, d.y)).r;
  float s3 = texture2D(uHeight, b + d).r;
  return mix(mix(s0, s1, f.x), mix(s2, s3, f.x), f.y);
}

#ifdef FLOAT_LINEAR
// B 样条双三次（4 次双线性采样）：等高线所需的平滑度，线性插值会出现折角
vec4 cubicWeights(float v) {
  vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
  vec4 s = n * n * n;
  float x = s.x;
  float y = s.y - 4.0 * s.x;
  float z = s.z - 4.0 * s.y + 6.0 * s.x;
  float w = 6.0 - x - y - z;
  return vec4(x, y, z, w) * (1.0 / 6.0);
}
float elevBicubic(vec2 uv) {
  vec2 inv = 1.0 / uTexSize;
  vec2 st = uv * uTexSize - 0.5;
  vec2 f = fract(st);
  st -= f;
  vec4 xc = cubicWeights(f.x);
  vec4 yc = cubicWeights(f.y);
  vec4 c = st.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 off = c + vec4(xc.yw, xc.yw) / s;
  off *= inv.xxyy;
  float s0 = texture2D(uHeight, off.xz).r;
  float s1 = texture2D(uHeight, off.yz).r;
  float s2 = texture2D(uHeight, off.xw).r;
  float s3 = texture2D(uHeight, off.yw).r;
  float sx = s.x / (s.x + s.y);
  float sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}
#endif

float elevAt(vec2 uv) {
  #ifdef FLOAT_LINEAR
    return elevBicubic(clamp(uv, 0.0, 1.0));
  #else
    return elevBilinear(clamp(uv, 0.0, 1.0));
  #endif
}
`;

export const terrainVert = /* glsl */ `
${SAMPLE_CHUNK}
uniform float uExag;
uniform float uScale;
varying vec2 vUv;
varying vec3 vWorld;
varying float vElev;

void main() {
  vUv = uv;
  float e = elevBilinear(uv);
  vElev = e;
  vec3 p = vec3(position.x, e * uExag * uScale, position.z);
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const terrainFrag = /* glsl */ `
${SAMPLE_CHUNK}
uniform float uExag;
uniform float uScale;
uniform vec2 uTexelMetres;
uniform vec3 uLightDir;   // 主光方向：白天 = 太阳，夜间 = 月亮
uniform vec3 uSunDir;     // 太阳方向（高光与水面反光用）
uniform vec3 uSunColor;   // 主光颜色（随太阳高度角变暖 / 变冷）
uniform float uSunVis;    // 主光可见度 0..1（大气衰减 × 云量 × 昼夜）
uniform vec3 uAmbColor;   // 天光颜色
uniform float uAmbient;   // 天光强度
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform sampler2D uWater; // 水体 mask（灰度）
uniform float uWaterOn;
uniform vec3 uWaterColor;
uniform float uCloud;     // 云量 0..1
uniform vec2 uCloudOffset;
uniform float uWet;       // 地表湿润 0..1
uniform float uSnow;      // 积雪 0..1
uniform float uSat;       // 饱和度缩放
uniform float uTime;
uniform float uNight;     // 夜色 0..1
uniform vec3 uRockColor;  // 陡坡岩色
uniform vec3 uDimColor;   // 选中某区时其余区的压暗目标色
uniform vec3 uBandColor[8];
uniform float uBandStop[8];
uniform vec3 uDistrictColor[16];
uniform sampler2D uMask;
uniform float uInterval;
uniform float uIndexEvery;
uniform float uLineWidth;
uniform vec3 uContourColor;
uniform vec3 uIndexColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uOpacity;
uniform float uDistrictMix;
uniform float uSelDistrict;
uniform float uDimOthers;
uniform float uIsolateOn;
uniform float uDebugMask;
varying vec2 vUv;
varying vec3 vWorld;
varying float vElev;

vec3 bandColor(float e) {
  vec3 c = uBandColor[0];
  for (int i = 1; i < 8; i++) {
    float t = clamp((e - uBandStop[i - 1]) / max(uBandStop[i] - uBandStop[i - 1], 1e-3), 0.0, 1.0);
    c = mix(c, uBandColor[i], t);
  }
  return c;
}

// mask 为 L 模式：0 = 市界外，1..16 = 区序号
float districtIndex() {
  return floor(texture2D(uMask, vUv).r * 255.0 + 0.5);
}

vec3 districtColor(float di) {
  for (int i = 0; i < 16; i++) {
    if (abs(float(i + 1) - di) < 0.5) return uDistrictColor[i];
  }
  return vec3(0.32, 0.35, 0.38);
}

// 分区着色只借「色相」，明暗仍由地形决定：
// 平涂分区色会把高程色带与起伏压平，改为按地形亮度调制分区色。
vec3 tintKeepLum(vec3 base, vec3 dc, float k) {
  float lb = dot(base, vec3(0.299, 0.587, 0.114));
  float ld = dot(dc, vec3(0.299, 0.587, 0.114));
  vec3 over = clamp(dc * (lb / max(ld, 0.05)), 0.0, 1.0);
  return mix(base, over, k);
}

// 沿主光方向步进，估计山体对当前点的遮挡（软阴影）。
// 步长随主光高度变化：太阳越低影子越长，步子也越大。高度按夸张后的空间计算。
float castShadow(vec2 uv, float e) {
  vec2 toLight = normalize(vec2(uLightDir.x, uLightDir.z) + vec2(1e-5, 0.0));
  float tanEff = max(uLightDir.y, 0.04) / max(length(uLightDir.xz), 1e-4) / max(uExag, 0.5);
  float baseStep = 2.0 + 5.0 * (1.0 - clamp(uLightDir.y, 0.0, 1.0));
  float occ = 0.0;
  for (int i = 1; i <= 8; i++) {
    float stepTex = baseStep * float(i);
    vec2 p = clamp(uv + toLight * (stepTex / uTexSize), 0.0, 1.0);
    float hs = elevBilinear(p);
    float rayH = e + stepTex * uTexelMetres.x * tanEff;
    occ = max(occ, smoothstep(0.0, 70.0, hs - rayH));
  }
  return 1.0 - 0.55 * occ;
}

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

// 云影：三层值噪声，随风移动；云量越大遮蔽越强。
// 频率 0.045：云团尺度约 22 / 10 / 5 km（早先的 0.012 意味着云有 80 km 大，整个市域只有一两团）。
// 噪声按实测分布（p10≈0.33、p90≈0.67）重映射到 0..1 再取覆盖率，
// 否则原始 fbm 很少越过阈值，云影和云层都几乎出不来
float cloudShadow(vec2 xz) {
  if (uCloud < 0.01) return 0.0;
  vec2 p = xz * 0.045 + uCloudOffset;
  float n = 0.5 * vnoise(p) + 0.3 * vnoise(p * 2.1 + 3.7) + 0.2 * vnoise(p * 4.3 + 9.1);
  float t = clamp((n - 0.30) / 0.40, 0.0, 1.0);
  float th = 1.0 - uCloud;
  return smoothstep(th - 0.14, th + 0.14, t);
}

// 等高线线条：d = 到最近一条等高线的像素距离，w = 线芯半宽（像素），±0.5px 抗锯齿
float lineAt(float d, float w) {
  return 1.0 - smoothstep(w - 0.5, w + 0.5, d);
}

void main() {
  float di = districtIndex();

  // 抽离视图：只保留选中区（归属来自 mask 栅格，天然唯一）
  if (uIsolateOn > 0.5 && abs(di - uSelDistrict) > 0.5) discard;

  float e = elevAt(vUv);

  // 调试：把 mask 索引按灰阶输出
  if (uDebugMask > 0.5) {
    gl_FragColor = vec4(vec3(di / 16.0), 1.0);
    return;
  }

  // ---- 晕渲：两个尺度叠加 ----
  // 细尺度（±2 格 ≈ 100 m）刻画坡面；粗尺度（±10 格 ≈ 500 m）刻画山体轮廓，
  // 让「山脉 vs 平原」在概览视图下也有明显层次。单格差分会把 DEM 噪声放大成亮斑。
  vec2 duF = 2.0 / uTexSize;
  vec2 duC = 10.0 / uTexSize;
  float eL = elevAt(vUv - vec2(duF.x, 0.0));
  float eR = elevAt(vUv + vec2(duF.x, 0.0));
  float eN = elevAt(vUv - vec2(0.0, duF.y));
  float eS = elevAt(vUv + vec2(0.0, duF.y));
  float cL = elevBilinear(clamp(vUv - vec2(duC.x, 0.0), 0.0, 1.0));
  float cR = elevBilinear(clamp(vUv + vec2(duC.x, 0.0), 0.0, 1.0));
  float cN = elevBilinear(clamp(vUv - vec2(0.0, duC.y), 0.0, 1.0));
  float cS = elevBilinear(clamp(vUv + vec2(0.0, duC.y), 0.0, 1.0));
  vec2 gF = vec2(eR - eL, eS - eN) / (4.0 * uTexelMetres * uExag);
  vec2 gC = vec2(cR - cL, cS - cN) / (20.0 * uTexelMetres * uExag);
  vec3 nF = normalize(vec3(-gF.x, 1.0, -gF.y));
  vec3 nC = normalize(vec3(-gC.x, 1.0, -gC.y));
  float slopeC = length(gC);
  // 局部起伏：用粗尺度（±10 格）的落差判断该处等高线是否可靠。
  // 早先用细尺度（±2 格）差分，判据本身随 DEM 噪声抖动，等高线会断断续续
  float relief = 0.5 * max(abs(cR - cL), abs(cS - cN));

  // ---- 底色：高程色带 → 陡坡岩色 → 分区着色 → 市界外压暗 ----
  // 顺序很关键：着色先合成，光影后乘上去，分区着色才不会把地形起伏压平。
  vec3 col = bandColor(e);

  // 山地指数：高程与坡度双判据。平原（低且平）保持暖绿，陡坡一律偏向岩色，
  // 这样「山脉 vs 平地」不只靠高程，低山陡坡也能一眼区分。
  float mtn = max(smoothstep(140.0, 520.0, e), smoothstep(0.04, 0.12, slopeC));
  col = mix(col, uRockColor, smoothstep(0.05, 0.14, slopeC) * 0.5);

  // 分区着色：mask 决定唯一归属（朝阳 × 顺义 的重叠区由栅格裁定）
  // 山脉处的分区色减弱，保住山体本色，避免分区色把「山脉 / 平原」的区别盖掉
  if (uDistrictMix > 0.001) {
    vec3 dc = districtColor(di);
    if (uSelDistrict > 0.5) {
      if (abs(di - uSelDistrict) < 0.5) {
        col = tintKeepLum(col, dc, 0.42 * mix(1.0, 0.55, mtn));
      } else {
        col = mix(col, uDimColor, uDimOthers);
      }
    } else {
      col = tintKeepLum(col, dc, uDistrictMix * mix(1.0, 0.5, mtn));
    }
  }

  // 市界外（mask = 0）：压暗去饱和，让北京本体从周边高原里跳出来
  if (di < 0.5) {
    float lum0 = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(lum0) * vec3(0.80, 0.85, 0.96), 0.68) * 0.44;
  }

  // ---- 日照：太阳直射 + 天光环境 + 山体投影 + 云影 ----
  float sF = clamp(dot(nF, uLightDir), 0.0, 1.0);
  float sC = clamp(dot(nC, uLightDir), 0.0, 1.0);
  float ndl = 0.35 * sF + 0.65 * sC;
  float shadow = castShadow(vUv, e);
  float cloud = cloudShadow(vWorld.xz);
  float direct = ndl * shadow * uSunVis * (1.0 - 0.42 * cloud);
  float ambient = uAmbient * (0.55 + 0.45 * clamp(nC.y, 0.0, 1.0)) * (1.0 - 0.22 * cloud);
  float lit = clamp(direct * 0.95 + ambient * 0.52, 0.0, 1.0);
  float gain = mix(0.50, 1.34, lit);
  vec3 sunTint = mix(vec3(1.0), uSunColor, 0.78);
  vec3 ambTint = mix(vec3(1.0), uAmbColor, 0.62);
  vec3 lightCol = mix(ambTint, sunTint, clamp(direct * 1.25, 0.0, 1.0));
  vec3 warmCool = mix(vec3(0.86, 0.93, 1.14), vec3(1.07, 1.02, 0.93), smoothstep(0.22, 0.82, lit));
  col *= gain * warmCool * lightCol;
  col *= mix(1.0, 0.82, smoothstep(0.12, 0.9, slopeC)); // 陡坡略暗，山体更有分量
  col *= mix(1.0, 0.46, uNight);                        // 夜色整体压暗，但保留可读性

  // 轻微调色：提饱和 + S 曲线拉开明暗（幅度克制，避免平原色块过于鲜艳）
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = clamp(mix(vec3(lum), col, 1.12 * uSat), 0.0, 1.0);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.24);

  // ---- 天气：积雪与湿润反光 ----
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 Hh = normalize(uSunDir + V);
  if (uSnow > 0.001) {
    float sn = smoothstep(0.35, 0.65, uSnow + (e / 1500.0) * 0.45 - slopeC * 0.7);
    sn *= smoothstep(0.0, 0.15, uSnow);
    vec3 snowCol = vec3(0.80, 0.84, 0.90) * (0.45 + 0.55 * clamp(ndl * uSunVis + ambient * 0.6, 0.0, 1.0));
    col = mix(col, snowCol, sn * 0.88);
    col += uSunColor * pow(max(dot(nC, Hh), 0.0), 26.0) * sn * uSunVis * shadow * 0.32;
  }
  if (uWet > 0.001) {
    col *= mix(1.0, 0.80, uWet);
    col += uSunColor * pow(max(dot(nC, Hh), 0.0), 60.0) * uWet * uSunVis * shadow * 0.42;
  }

  // ---- 水面：天空反射 + 太阳 / 月光镜面高光 + 波光 ----
  float camDist = length(vWorld - cameraPosition);
  // 每像素对应的地面距离（km）：用来把波光碎点固定在约 3 像素大小
  float kmPerPx = max(length(fwidth(vWorld.xz)), 1e-4);
  float wm = 0.0;
  if (uWaterOn > 0.5) {
    float w = texture2D(uWater, vUv).r;
    wm = smoothstep(0.30, 0.62, w);
    if (wm > 0.001) {
      vec2 p = vWorld.xz;
      float t = uTime;
      // 水面法线：粗尺度地形法线压平 + 随时间变化的细波纹 + 高频碎波（碎波让高光散成波光）
      vec2 rip = vec2(
        sin(p.x * 3.1 + t * 1.3) + sin(p.y * 2.3 - t * 0.9) + 0.6 * sin((p.x + p.y) * 5.3 + t * 1.9),
        sin(p.y * 2.7 + t * 1.1) + sin(p.x * 3.7 - t * 0.7) + 0.6 * sin((p.x - p.y) * 4.9 - t * 1.6)
      ) * 0.016;
      vec2 chop = vec2(
        vnoise(p * 8.0 + vec2(t * 0.6, -t * 0.4)) - 0.5,
        vnoise(p * 8.0 + vec2(-t * 0.5, t * 0.7) + 17.3) - 0.5
      ) * 0.10;
      vec3 nw = normalize(vec3(-gC.x * 0.15 + rip.x + chop.x, 1.0, -gC.y * 0.15 + rip.y + chop.y));
      // 基础反射率提高到 0.34：俯视时也能映出天空色，而不是一片死蓝
      float fres = 0.34 + 0.66 * pow(1.0 - max(dot(nw, V), 0.0), 3.0);
      vec3 Rf = reflect(-V, nw);
      vec3 skyRef = mix(uSkyHorizon, uSkyZenith, clamp(Rf.y * 1.4, 0.0, 1.0)) * 1.55;
      vec3 deep = uWaterColor * (0.5 + 0.5 * clamp(uAmbient + uSunVis * 0.4, 0.0, 1.0));
      vec3 wc = mix(deep, skyRef, clamp(fres, 0.0, 1.0) * (1.0 - 0.3 * cloud));
      // 镜面高光三层：窄亮斑（太阳倒影）+ 中晕 + 宽泛光（俯视时也能看到朝太阳一侧的水光）
      float ndh = max(dot(nw, Hh), 0.0);
      float sp = pow(ndh, 420.0) * 2.0 + pow(ndh, 90.0) * 0.22 + pow(ndh, 10.0) * 0.07;
      // 波光：高频噪声闪出的碎亮点。方向性很弱（0.24 的基底），任何机位都能看到粼粼波光；
      // 越靠近太阳反射方向越亮。碎点固定在约 3 像素：近处细碎、远处成片，不会退化成噪点
      float gf = clamp(0.35 / kmPerPx, 3.0, 21.0);
      float glint = smoothstep(0.66, 0.90, vnoise(p * gf + vec2(t * 1.6, -t * 1.2)));
      sp += glint * (0.24 + 0.9 * pow(ndh, 20.0));
      vec3 spec = uSunColor * sp * uSunVis * shadow * (1.0 - 0.82 * cloud);
      // 柔和压缩：太阳倒影的核心可以很亮，但整片水面不会被压成一张白纸
      spec = spec / (1.0 + 0.55 * spec);
      wc += spec;
      // 波纹明暗：让水面在任何视角下都有可见的水波，而不是一片平涂
      // 斜向交叉的两组波：避免出现规则的水平条纹
      float ripL = 0.5 + 0.5 * sin(p.x * 1.3 + p.y * 0.7 + t * 0.8) * sin(p.y * 1.1 - p.x * 0.5 - t * 0.6);
      wc += skyRef * ripL * 0.1;
      wc = clamp(wc, 0.0, 1.0); // 反光不得过曝成一片白
      col = mix(col, wc, wm);
    }
  }

  // ---- 等高线：屏幕空间等宽 + 1px 抗锯齿；按密度分级，任何缩放下只留「最稀且够稀」的一级 ----
  // 用 L2 梯度（每像素高程变化）：线宽在各个方向上一致；fwidth 是 L1，斜向线条会被压细、显得发虚
  float gPx = max(length(vec2(dFdx(e), dFdy(e))), 1e-4);
  float minor = uInterval;
  float major = uInterval * uIndexEvery;
  // 线芯半宽（像素）+ ±0.5px 抗锯齿过渡 → 边缘是硬的，不是一圈渐变晕
  float wMinor = max(uLineWidth * 0.36, 0.45);
  float wMajor = max(uLineWidth * 0.6, 0.7);
  float d1 = abs(fract(e / minor + 0.5) - 0.5) * minor / gPx;
  float d2 = abs(fract(e / (minor * 2.0) + 0.5) - 0.5) * (minor * 2.0) / gPx;
  float d4 = abs(fract(e / (minor * 4.0) + 0.5) - 0.5) * (minor * 4.0) / gPx;
  float dMajor = abs(fract(e / major + 0.5) - 0.5) * major / gPx;
  // 相邻两线在屏幕上至少约 12px 才画：太密会连成一片白（这正是「花里胡哨」的来源）。
  // 1× / 2× / 4× 三级按密度依次接手：细的一级淡出时，粗的一级已经淡入，不会出现空档
  float k1 = smoothstep(7.0, 12.0, minor / gPx);
  float k2 = smoothstep(7.0, 12.0, minor * 2.0 / gPx);
  float k4 = smoothstep(7.0, 12.0, minor * 4.0 / gPx);
  float kM = smoothstep(6.0, 10.0, major / gPx);
  float minorLine = max(max(lineAt(d1, wMinor) * k1, lineAt(d2, wMinor) * k2 * (1.0 - k1)),
                        lineAt(d4, wMinor) * k4 * (1.0 - k2));
  // 平地 / 噪声区不画等高线（局部起伏不足时等高线不可靠）；水面不画等高线
  float noWater = 1.0 - wm;
  float minorMask = minorLine
                  * smoothstep(0.16 * minor, 0.42 * minor, relief)
                  * noWater
                  * (1.0 - smoothstep(300.0, 520.0, camDist));
  float majorMask = lineAt(dMajor, wMajor) * kM
                  * smoothstep(0.12 * major, 0.35 * major, relief)
                  * noWater
                  * (1.0 - smoothstep(520.0, 820.0, camDist));
  // 线色随底色明暗自适应：暗底用亮线，亮底（浅色岩、雪线以上）用暗线，任何地方都清晰
  float lumC = dot(col, vec3(0.299, 0.587, 0.114));
  float onBright = smoothstep(0.62, 0.86, lumC);
  vec3 minorCol = mix(uContourColor, vec3(0.10, 0.12, 0.16), onBright);
  vec3 majorCol = mix(uIndexColor, vec3(0.05, 0.07, 0.10), onBright);
  // 克制：首曲线只是辅助读高，计曲线略重；线再清晰也不能抢地形与线路的风头
  col = mix(col, minorCol, minorMask * 0.34);
  col = mix(col, majorCol, majorMask * 0.58);

  float fog = smoothstep(uFogNear, uFogFar, camDist);
  col = mix(col, uFogColor, fog * 0.9);

  gl_FragColor = vec4(col, uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const wallVert = /* glsl */ `
attribute float aElev;
attribute float aSide;
uniform float uExag;
uniform float uScale;
uniform float uBottomKm;
varying float vDepthKm;
varying vec3 vWorld;
varying float vSide;
void main() {
  float top = aElev * uExag * uScale;
  float y = mix(top, uBottomKm, aSide);
  vDepthKm = top - y;
  vSide = aSide;
  vec3 p = vec3(position.x, y, position.z);
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const wallFrag = /* glsl */ `
uniform vec3 uWallColor;
uniform vec3 uRimColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uOpacity;
varying float vDepthKm;
varying vec3 vWorld;
varying float vSide;
void main() {
  // 自上而下融入背景，顶部留一道亮边表示地表断面
  float t = clamp(vDepthKm / 6.0, 0.0, 1.0);
  vec3 col = mix(uWallColor, uFogColor, t * 0.88);
  float rim = 1.0 - smoothstep(0.0, 0.035, vDepthKm);
  col = mix(col, uRimColor, rim * 0.55);
  // 沉积层理：按世界高度分层的细线
  float s = fract(vWorld.y * 2.6 + 0.13);
  col *= 1.0 - 0.07 * smoothstep(0.86, 1.0, s);
  float dist = length(vWorld - cameraPosition);
  float fog = smoothstep(uFogNear, uFogFar, dist);
  col = mix(col, uFogColor, fog * 0.9);
  gl_FragColor = vec4(col, uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
