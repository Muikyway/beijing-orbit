// 北京全域地形沙盘 · 主程序
import * as THREE from 'three';
import { CONFIG } from './config.js';
import {
  loadHeightmap, makeHeightTexture, makeElevSampler, makeRawElevSampler,
  loadMask, makeMaskTexture, maskAtUv,
} from './data/heightmap.js';
import { loadDistricts } from './data/districts.js';
import { loadRoutes } from './data/routes.js';
import { buildTerrain } from './terrain/terrain.js';
import { buildOutlines } from './terrain/outline.js';
import { buildIsolate } from './terrain/isolate.js';
import { makeSurfaceSampler } from './terrain/surface.js';
import { buildRouteLayer } from './routes/layer.js';
import { pickTerrain, slopeDeg } from './terrain/pick.js';
import { OrbitRig } from './camera/rig.js';
import { toLonLat } from './geo/projection.js';
import { createHud } from './ui/hud.js';
import { createLabelLayer } from './ui/labels.js';
import { createRoutesPanel } from './ui/routesPanel.js';
import { loadPeaks } from './data/peaks.js';
import { createRouteCard } from './ui/routeCard.js';
import { createProfile } from './ui/profile.js';
import { buildPeaksLayer } from './poi/peaksLayer.js';
import { buildHydroLayer } from './hydro/layer.js';
import { sunPosition, azimuthLabel, hourLabel, SEASONS } from './weather/sun.js';
import { createWeather } from './weather/weather.js';
import { createSky } from './weather/sky.js';
import { createPrecipitation } from './weather/particles.js';
import { buildWaterMaskTexture } from './weather/waterMask.js';
import { createClouds } from './weather/clouds.js';
import { createCloudDeck } from './weather/cloudDeck.js';
import { createBirds } from './weather/birds.js';
import { createCloudSea } from './weather/cloudSea.js';

const params = new URLSearchParams(location.search);
const qn = (k, d) => (params.has(k) ? Number(params.get(k)) : d);

const hud = createHud({
  onPeaks: (on) => {
    state.peaksOn = on;
    applyOverlayToggles();
  },
  onHydro: (on) => {
    state.hydroOn = on;
    applyOverlayToggles();
  },
  onPerf: (mode) => applyPerf(mode),
  onWeather: (k) => {
    weather?.setPreset(k);
    state.weather = k;
    hud.setWeatherLabel({ preset: k });
  },
  onHour: (h) => {
    state.hour = h;
    hud.setWeatherLabel({ hour: h });
    applyWeather(0);
  },
  onSeason: (s) => {
    state.season = s;
    hud.setWeatherLabel({ season: s });
    applyWeather(0);
  },
  onPlay: (on) => {
    state.playing = !!on && !reduceMotion;
    hud.setWeatherLabel({ playing: state.playing });
  },
  onFaceSun: () => faceSun(),
  onClouds: (on) => {
    state.cloudsOn = !!on;
    applySkyToggles();
  },
  onBirds: (on) => {
    state.birdsOn = !!on;
    applySkyToggles();
  },
  onSea: (on) => {
    state.seaOn = !!on;
    applySkyToggles();
  },
  onSeaAlt: (v) => {
    state.seaAlt = v;
    applySkyToggles();
  },
  onExag: (v) => applyExag(v),
  onInterval: (v) => terrain?.setInterval(v),
  onLineWidth: (v) => terrain?.setLineWidth(v),
  onTint: (on) => applyTint(on),
  onIsolate: () => toggleIsolate(),
  onCity: () => showCity(),
});

const routePanel = createRoutesPanel({
  onSelect: (id) => selectRoute(id),
  onSelectChain: (id, chainIndex) => selectRoute(id, { chainIndex, fly: false }),
  onClear: () => clearRoute(),
});

let terrain = null;
let outlines = null;
let rig = null;
let camera = null;
let renderer = null;
let scene = null;
let grid = null;
let districts = [];
let totals = null;
let hm = null;
let mask = null;
let elevAtUv = null;
let rawElevAtUv = null;
let isolateObj = null;
let routes = null;
let routeLayer = null;
let labels = null;
let citySurface = null;
let rigMinDist = 18;
// M4：介绍卡片、剖面、3D 游标与画面上移量
let routeCard = null;
let profile = null;
let peaks = null;
let peaksPromise = null;
let cursor = null;
// M5：山峰与水系图层、性能模式
let peaksLayer = null;
let hydroLayer = null;
// M6：天气、日照、天空与降水
let weather = null;
let sky = null;
let precip = null;
let waterMaskInfo = null;
// M7：云朵、飞鸟与云海
let clouds = null;
let cloudDeck = null;
let birds = null;
let cloudSea = null;
let lastSun = null;
let simTime = 0;
const cloudOff = { x: 0, y: 0 };
const sunVec = new THREE.Vector3();
const moonVec = new THREE.Vector3();
const mainVec = new THREE.Vector3();
let sunFovOn = false; // 「转向太阳」期间临时放大的视场角
const MOON_COLOR = [0.62, 0.72, 0.92];
const NIGHT_AMB = [0.42, 0.5, 0.7];
const DAY_AMB = [0.84, 0.9, 1.0];
let perfAcc = 0;
let perfN = 0;
const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
let viewShift = 0;
let viewShiftGoal = 0;
let profileChain = -1;
let cardToken = 0;
let frameTries = 0; // 自动拉远取景的次数（卡片压到线路时触发）
let autoFrameOn = false; // 用户手动缩放 / 拖动后关闭自动取景，避免和用户抢相机
const tmpV = new THREE.Vector3();

const state = {
  selected: 0,
  isolated: false,
  tint: true,
  exag: CONFIG.defaultExag,
  pointer: null,
  dragging: false,
  downAt: null,
  ready: false,
  // M3：线路
  route: 0,
  routeChain: -1,
  routeFocusElev: null,
  hoverRoute: 0,
  hoverChain: -1,
  hoverDirty: false,
  routesEnabled: true,
  // M4：剖面 / 3D 游标联动、卡片锚点与山峰列表
  cursorKm: null,
  cursorSource: null,
  cardAnchorCum: null,
  cardPeaks: [],
  // M5
  peaksOn: true,
  hydroOn: true,
  perf: 'auto',
  perfLow: false,
  perfAutoLow: false,
  // M6：天气与日照（模拟）
  weather: CONFIG.weather.defaultPreset,
  hour: CONFIG.weather.defaultHour,
  season: CONFIG.weather.defaultSeason,
  playing: false,
  // M7：云朵、飞鸟与云海（装饰性模拟）
  cloudsOn: true,
  birdsOn: true,
  seaOn: false,
  seaAlt: CONFIG.sea.defaultAlt,
};

function applyExag(v) {
  state.exag = v;
  terrain?.setExag(v);
  outlines?.rebuild(v);
  isolateObj?.setBottom(v);
  routeLayer?.rebuild(v, { surface: currentSurface(), clip: currentClip() });
  // 游标的世界高度随夸张变化，重新取点
  if (state.cursorKm != null) setRouteCursor(state.cursorKm, state.cursorSource);
  rebuildOverlays();
  // 夸张变化会让线路在屏幕上移位：重新取景（保留用户已转到的角度），卡片才有稳定的空位
  if (state.route && routes) {
    const r = routes.byId.get(state.route);
    if (r) {
      frameRoute(r, state.routeChain, undefined, true);
      autoFrameOn = true;
    }
  }
  // 选中线路时相机目标点跟随地形高度缩放，避免夸张变化后相机钻进山体
  if (state.routeFocusElev != null && rig) {
    const y = state.routeFocusElev * v * CONFIG.worldScale;
    rig.goalTarget.y = y;
    rig.target.y = y;
  }
  hud.setExagLabel(v);
}

function applyTint(on) {
  state.tint = on;
  terrain?.setDistrictMix(on ? CONFIG.districtMix : 0);
}

// 线路贴地取高所用的「网格表面」：全市网格 / 抽离网格（见 terrain/surface.js）
function currentSurface() {
  if (state.isolated && isolateObj) {
    return makeSurfaceSampler({ grid, hm, scale: CONFIG.worldScale, ...isolateObj.grid });
  }
  return citySurface;
}

// 抽离视图下按 mask + 抽离网格保留的单元裁剪线路；全市视图不裁剪
function currentClip() {
  if (state.isolated && isolateObj) {
    const index = state.selected;
    return (u, v) => maskAtUv(mask, u, v) === index && isolateObj.cellKeeps(u, v);
  }
  return null;
}

function rebuildRoutes() {
  routeLayer?.rebuild(state.exag, { surface: currentSurface(), clip: currentClip() });
}

// ---- M5：山峰 / 水系图层与性能模式 ----

function rebuildOverlays() {
  const surface = currentSurface();
  const clip = currentClip();
  peaksLayer?.rebuild(state.exag, { surface, clip });
  hydroLayer?.rebuild(state.exag, { surface, clip });
}

// M7：云朵 / 飞鸟 / 云海开关。云海开启时隐藏被云顶盖住的山峰与水系标注
function applySkyToggles() {
  clouds?.setVisible(state.cloudsOn);
  cloudDeck?.setVisible(state.cloudsOn);
  birds?.setVisible(state.birdsOn);
  cloudSea?.setVisible(state.seaOn);
  peaksLayer?.setHideBelow(state.seaOn ? state.seaAlt - 20 : null);
  hydroLayer?.setLabelsEnabled(!state.perfLow && !state.seaOn);
  hud.setSkyToggles({ clouds: state.cloudsOn, birds: state.birdsOn, sea: state.seaOn, seaAlt: state.seaAlt });
}

function applyOverlayToggles() {
  peaksLayer?.setVisible(state.peaksOn);
  hydroLayer?.setVisible(state.hydroOn);
  hud.setOverlayToggles({ peaks: state.peaksOn, hydro: state.hydroOn });
}

// 性能模式：low = 像素比降到 1 + 关闭山峰 / 水系标注（保留小点与线）
function applyPerf(mode) {
  state.perf = mode === 'high' || mode === 'low' ? mode : 'auto';
  const low = state.perf === 'low' || (state.perf === 'auto' && state.perfAutoLow);
  const changed = low !== state.perfLow;
  state.perfLow = low;
  if (renderer) {
    renderer.setPixelRatio(low ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }
  peaksLayer?.setLabelsEnabled(!low);
  hydroLayer?.setLabelsEnabled(!low && !state.seaOn);
  precip?.setLow(low);
  clouds?.setLow(low);
  cloudDeck?.setLow(low);
  birds?.setLow(low);
  cloudSea?.setLow(low);
  hud.setOverlayToggles({ perf: state.perf });
  if (changed && low) hud.setStatus('性能模式：低（已关闭山峰与水系标注，保留几何）');
}

// ---- M6：日照 / 天气 / 天空 / 降水 ----

function dirFromAltAz(altDeg, azDeg, out) {
  const a = (altDeg * Math.PI) / 180;
  const z = (azDeg * Math.PI) / 180;
  const ca = Math.cos(a);
  // x 向东、z 向南（北 = -z）
  return out.set(Math.sin(z) * ca, Math.sin(a), -Math.cos(z) * ca);
}

function lerp3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// 每帧调用：按日期与时刻算太阳位置，驱动主光方向、投影、色温、天空与雾
function applyWeather(dt = 0) {
  if (!terrain || !weather) return;
  const W = CONFIG.weather;
  const p = weather.update(dt, { instant: reduceMotion });
  if (state.playing && !reduceMotion) state.hour = (state.hour + dt * W.playRate) % 24;
  const s = SEASONS[state.season] || SEASONS.spring;
  const sun = sunPosition({ month: s.month, day: s.day, hour: state.hour });
  lastSun = sun;
  // 主光：白天太阳、夜间月亮；地平线附近平滑过渡，且主光始终在地平线以上（保证有投影）
  const t = Math.min(Math.max((sun.alt + 4) / 8, 0), 1);
  const tt = t * t * (3 - 2 * t);
  dirFromAltAz(sun.alt, sun.az, sunVec);
  dirFromAltAz(W.moonAlt, W.moonAz, moonVec);
  mainVec.lerpVectors(moonVec, sunVec, tt);
  if (mainVec.y < 0.06) {
    mainVec.y = 0.06;
    mainVec.normalize();
  }
  const day = sun.dayFactor;
  const sunVis = tt * sun.transmittance * p.direct * (1 - p.cloud * 0.55) + (1 - tt) * 0.18 * (1 - p.cloud * 0.4);
  const lightColor = lerp3(MOON_COLOR, sun.color, tt);
  const ambient = p.ambient * (0.32 + 0.68 * day);
  const ambColor = lerp3(NIGHT_AMB, DAY_AMB, day);
  const skyState = sky
    ? sky.update({ sunDir: sunVec, sunColor: sun.color, alt: sun.alt, cloud: p.cloud })
    : { zenith: [0.16, 0.33, 0.55], horizon: [0.62, 0.74, 0.84], night: 1 - day };
  terrain.setLight({
    dir: mainVec,
    sunDir: mainVec,
    color: lightColor,
    vis: sunVis,
    ambient,
    ambColor,
    zenith: skyState.zenith,
    horizon: skyState.horizon,
    night: 1 - day,
  });
  // 云层与云影共用一个云量：晴天也保留少量淡云（默认「晴」的云量是 0，原本一点云都看不到）
  const deckCloud = Math.max(p.cloud, CONFIG.cloudDeck.minCover);
  terrain.setWeather({ cloud: deckCloud, wet: p.wet, snow: p.snow, sat: p.sat });
  peaksLayer?.setLight(day);
  // M7：云朵（出现比例随云量）与飞鸟（夜间、降水、浓雾时隐藏）
  const cover = Math.min(1, CONFIG.clouds.coverClear + (1 - CONFIG.clouds.coverClear) * p.cloud);
  clouds?.update(dt, { cover, wind: p.wind, exag: state.exag, sunColor: lightColor, sunVis, ambColor, ambient, night: 1 - day, dark: p.cloud });
  // 云层：与地形云影共用 uCloudOffset，云在云影正上方
  cloudDeck?.update(dt, { cloud: deckCloud, offset: cloudOff, exag: state.exag, sunDir: mainVec, sunColor: lightColor, sunVis, ambColor, ambient, night: 1 - day, dark: p.cloud });
  const birdsVisible = state.birdsOn && day > 0.25 && !p.precip && p.fog < 2.0;
  if (camera) {
    birds?.update(dt, { camera, exag: state.exag, scale: CONFIG.worldScale, screenH: window.innerHeight, visible: birdsVisible, seaAltM: state.seaOn ? state.seaAlt : 0 });
  }
  cloudOff.x += dt * W.cloudSpeed * p.wind * 0.9;
  cloudOff.y += dt * W.cloudSpeed * p.wind * 0.35;
  terrain.setCloudOffset(cloudOff.x, cloudOff.y);
  simTime += dt;
  terrain.setTime(simTime);
  // 雾：天气缩放距离；雾色取天空地平线色并压暗，保留沙盘的深色基调
  const fogColor = [skyState.horizon[0] * 0.62, skyState.horizon[1] * 0.64, skyState.horizon[2] * 0.7];
  terrain.setFog(CONFIG.fog.near / p.fog, CONFIG.fog.far / p.fog, fogColor);
  if (sky) sky.uniforms.uGround.value.setRGB(fogColor[0], fogColor[1], fogColor[2]);
  cloudSea?.update(dt, {
    alt: state.seaAlt,
    exag: state.exag,
    wind: p.wind,
    sunColor: lightColor,
    sunVis,
    ambColor,
    ambient,
    night: 1 - day,
    fogColor,
    fogNear: CONFIG.fog.near / p.fog,
    fogFar: CONFIG.fog.far / p.fog,
  });
  if (precip) {
    precip.setKind(p.precip);
    if (camera) precip.update(dt, camera, rig ? rig.dist : 200);
  }
  hud.setSunReadout(sun.alt, sun.az, azimuthLabel(sun.az));
  // 太阳罗盘：相对当前视线方向的太阳方位（0° = 正前方）
  if (camera) {
    camera.getWorldDirection(tmpV);
    const azCam = (Math.atan2(tmpV.x, -tmpV.z) * 180) / Math.PI;
    hud.setSunCompass(((((sun.az - azCam) % 360) + 540) % 360) - 180);
  }
}

// 把相机转到面向太阳方位，并调整视线仰角，让地平线与太阳圆盘同时进入画面
function faceSun() {
  if (!rig || !lastSun || !camera) return false;
  autoFrameOn = false; // 用户主动操作相机：不再自动取景
  // 视线方位角 az = atan2(-sinθ, cosθ) → θ = -az
  rig.goalTheta = (-lastSun.az * Math.PI) / 180;
  rig.goalPhi = 1.46; // 俯角压到限位（约 6°），地平线入画
  // 视线俯角有下限（相机不能仰视），所以临时放大垂直视场角，让高空太阳也进画面。
  // 双击复位 / 「全市视图」/ 选中线路或分区时恢复默认视场角。
  camera.fov = CONFIG.camera.fov * 2.2;
  camera.updateProjectionMatrix();
  applyViewShift();
  sunFovOn = true;
  return true;
}

function restoreFov() {
  if (!sunFovOn || !camera) return;
  sunFovOn = false;
  camera.fov = CONFIG.camera.fov;
  camera.updateProjectionMatrix();
  applyViewShift();
}

// 标注数据较大（河道 + 水体约 4 MB），在地形就绪后异步加载，不阻塞首屏
async function loadOverlays() {
  try {
    const [p, riversGj, watersGj] = await Promise.all([
      ensurePeaks(),
      fetch('./data/rivers.geojson').then((r) => {
        if (!r.ok) throw new Error('rivers.geojson HTTP ' + r.status);
        return r.json();
      }),
      fetch('./data/water_bodies.geojson').then((r) => {
        if (!r.ok) throw new Error('water_bodies.geojson HTTP ' + r.status);
        return r.json();
      }),
    ]);
    peaksLayer = buildPeaksLayer({ peaks: p.list, cfg: CONFIG, grid, labels });
    hydroLayer = buildHydroLayer({ rivers: riversGj.features, waters: watersGj.features, cfg: CONFIG, grid, labels });
    // 水体 mask：供地形着色器做水面反光（天空反射 + 太阳镜面高光）
    try {
      const wm = buildWaterMaskTexture(watersGj.features, grid, 2048);
      terrain.setWater(wm.tex);
      waterMaskInfo = { polygons: wm.polygons, covered: wm.covered, size: wm.size, coverage: +wm.coverage.toFixed(5) };
    } catch (err) {
      console.warn('水体 mask 生成失败：' + err.message);
    }
    scene.add(peaksLayer.group, hydroLayer.group);
    rebuildOverlays();
    applyOverlayToggles();
    applyPerf(state.perf);
    applySkyToggles();
    updateReservedRects();
  } catch (err) {
    console.warn('标注层加载失败：' + err.message);
  }
}

// 相机对准某个区
function frameDistrict(d, k = 1.18) {
  const S = CONFIG.worldScale;
  const [x0, y0, x1, y1] = d.bbox;
  const cx = ((x0 + x1) / 2) * S;
  const cz = -((y0 + y1) / 2) * S;
  const w = (x1 - x0) * S;
  const h = (y1 - y0) * S;
  const fovV = (camera.fov * Math.PI) / 180;
  const fovH = 2 * Math.atan(Math.tan(fovV / 2) * camera.aspect);
  const dist = Math.max(w / (2 * Math.tan(fovH / 2)), h / (2 * Math.tan(fovV / 2))) * k;
  rig.goalTarget.set(cx, 0, cz);
  rig.goalDist = Math.min(Math.max(dist, 18), 560);
  rig.goalPhi = 0.66;
  state.routeFocusElev = null;
}

function selectDistrict(index, { fly = true } = {}) {
  if (state.isolated) exitIsolate();
  state.selected = index;
  terrain.setSelectedDistrict(index);
  terrain.setDimOthers(index ? CONFIG.districtDim : 0);
  outlines.highlight(index);
  hud.setSelectedDistrict(index);
  const d = districts.find((x) => x.index === index);
  hud.setDistrictInfo(d || null);
  routePanel.setDistrictRoutes(d ? d.name : null, routes ? routes.list : []);
  hud.setStatus(d ? `已选中 ${d.name} · ${d.stats.area_km2_computed.toFixed(1)} km² · DEM 最高 ${d.stats.max_m.toFixed(0)} m` : '未选择分区');
  if (d && fly) frameDistrict(d);
  updateReservedRects();
}

// 相机对准某条线路（或其中一段）
function frameRoute(route, chainIndex = -1, k = 2.3, keepAngles = false) {
  const S = CONFIG.worldScale;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const src = chainIndex >= 0 ? route.chains.filter((c) => c.index === chainIndex) : route.chains;
  for (const c of src) {
    for (const [x, y] of c.pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return;
  const cx = ((minX + maxX) / 2) * S;
  const cz = -((minY + maxY) / 2) * S;
  const w = (maxX - minX) * S;
  const h = (maxY - minY) * S;
  const fovV = (camera.fov * Math.PI) / 180;
  const fovH = 2 * Math.atan(Math.tan(fovV / 2) * camera.aspect);
  const dist = Math.max(w / (2 * Math.tan(fovH / 2)), h / (2 * Math.tan(fovV / 2))) * k;
  // 目标点抬到沿线最高地表：近景（1–2 km 的线路）时相机不会钻进山体
  let maxElev = -Infinity;
  const surface = currentSurface();
  for (const c of src) {
    for (const [x, y] of c.pts) {
      const e = surface(x * S, -y * S);
      if (e > maxElev) maxElev = e;
    }
  }
  state.routeFocusElev = Number.isFinite(maxElev) ? maxElev : null;
  rig.setMinDist(CONFIG.routeMinDist);
  rig.goalTarget.set(cx, (state.routeFocusElev ?? 0) * state.exag * S, cz);
  // 底部剖面面板占掉一部分画面：按可用高度放大取景距离，线路才不会落在面板后面；
  // 窄视口下再按宽度放大，给介绍卡片留出不压线路的空位
  const fit = Math.min(window.innerHeight / Math.max(profileTopPx(), 240), 1.6);
  const narrow = Math.max(1, 1500 / window.innerWidth);
  rig.goalDist = Math.min(Math.max(dist * fit * narrow, CONFIG.routeMinDist), 560);
  if (!keepAngles) rig.goalPhi = 0.82;
}

function selectRoute(id, { chainIndex = -1, fly = true } = {}) {
  const route = routes?.byId.get(id);
  if (!route || !routeLayer) return false;
  state.route = id;
  state.routeChain = chainIndex;
  frameTries = 0;
  autoFrameOn = true;
  routeLayer.highlight({ routeId: id, chainIndex, hoverRouteId: state.hoverRoute, hoverChainIndex: state.hoverChain });
  routePanel.setSelected(id, chainIndex);
  const a = route.analysis;
  const chainTxt = chainIndex >= 0 ? ` · 第 #${chainIndex} 段` : '';
  hud.setStatus(
    `已选中线路 ${route.name}${chainTxt} · 合计 ${a.total_length_km.toFixed(3)} km · 爬升 ${
      a.total_ascent_range_m ? `${Math.round(a.total_ascent_range_m[0])}–${Math.round(a.total_ascent_range_m[1])}` : '—'
    } m`,
  );
  renderProfile(route, chainIndex);
  showRouteCard(route, chainIndex);
  if (fly) frameRoute(route, chainIndex);
  updateReservedRects();
  return true;
}

function clearRoute() {
  if (!routeLayer) return;
  state.route = 0;
  state.routeChain = -1;
  state.routeFocusElev = null;
  frameTries = 0;
  routeLayer.highlight({ hoverRouteId: state.hoverRoute, hoverChainIndex: state.hoverChain });
  routePanel.setSelected(0, -1);
  if (rig) rig.setMinDist(rigMinDist);
  hud.setStatus('未选择线路');
  hideRouteOverlays();
  updateReservedRects();
}

function setHover(routeId, chainIndex) {
  if (state.hoverRoute === routeId && state.hoverChain === chainIndex) return;
  state.hoverRoute = routeId;
  state.hoverChain = chainIndex;
  routeLayer?.highlight({
    routeId: state.route,
    chainIndex: state.routeChain,
    hoverRouteId: routeId,
    hoverChainIndex: chainIndex,
  });
}

// HUD 面板占位矩形：标注层与介绍卡片都避开它们
function hudRects() {
  const rects = [];
  for (const node of document.querySelectorAll('.hud')) {
    if (node.hidden) continue;
    const cs = getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = node.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return rects;
}

// 标注层的避让矩形：HUD 面板 + 介绍卡片（卡片每帧移动，所以每帧刷新）
function labelReservedRects() {
  const rects = hudRects();
  const card = document.getElementById('route-card');
  if (card && !card.hidden) {
    const r = card.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return rects;
}

function updateReservedRects() {
  if (!labels) return;
  labels.setReservedRects(labelReservedRects());
}

// ---- M4：介绍卡片、剖面与 3D 游标 ----

// 剖面面板顶边（px）：线路取景要落在面板上方的可用区域
function profileTopPx() {
  if (!profile || !profile.visible()) return window.innerHeight;
  const r = document.getElementById('profile-panel').getBoundingClientRect();
  return r.height > 0 ? r.top : window.innerHeight;
}

// 画面整体上移：不改相机姿态，只偏移投影矩阵（拾取 / 标注 / 剖面联动都走同一投影，保持一致）
function applyViewShift() {
  if (!camera) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (viewShift > 0.5) camera.setViewOffset(w, h, 0, viewShift, w, h);
  else camera.clearViewOffset();
}

function profileChainIndex() {
  const route = routes?.byId.get(state.route);
  if (!route) return -1;
  return state.routeChain >= 0 ? state.routeChain : route.mainIndex;
}

function ensurePeaks() {
  if (peaks) return Promise.resolve(peaks);
  if (!peaksPromise) {
    peaksPromise = loadPeaks('./data/').then((p) => {
      peaks = p;
      return p;
    });
  }
  return peaksPromise;
}

const fmtRange = (r) => (r ? Math.round(r[0]) + ' – ' + Math.round(r[1]) + ' m' : '—');

// 卡片内容：数字一律取自 routes_analysis.json（经 data/routes.js 挂载），这里不做任何重算
function buildCardSpec(route, chainIndex, peakList) {
  const a = route.analysis;
  const roles = { main: 0, link: 0, detached: 0 };
  for (const c of route.chains) roles[c.role]++;
  const rows = [];
  const chain = route.chains.find((c) => c.index === chainIndex);
  const d = chain ? chain.detail : null;
  if (chainIndex >= 0 && d) {
    rows.push({ k: '本段里程', v: d.length_km.toFixed(3) + ' km' });
    rows.push({ k: '本段爬升（区间）', v: fmtRange(d.ascent_range_m) });
    rows.push({ k: '本段最高 / 最低', v: d.max_elev_m.toFixed(1) + ' / ' + d.min_elev_m.toFixed(1) + ' m' });
    rows.push({ k: '本段所属区', v: d.district || '—' });
    rows.push({ k: '关系合计里程', v: a.total_length_km.toFixed(3) + ' km' });
  } else {
    const main = route.chains.find((c) => c.index === route.mainIndex);
    const md = main ? main.detail : null;
    rows.push({ k: '主链里程（自动判定）', v: (md ? md.length_km : main ? main.lengthKm : 0).toFixed(3) + ' km' });
    rows.push({ k: '关系合计里程', v: a.total_length_km.toFixed(3) + ' km' });
    rows.push({ k: '累计爬升（区间）', v: fmtRange(a.total_ascent_range_m) });
    rows.push({ k: '最高 / 最低海拔', v: a.max_elev_m.toFixed(1) + ' / ' + a.min_elev_m.toFixed(1) + ' m' });
    rows.push({
      k: '所属区',
      v: Object.entries(a.length_by_district_km || {}).map(([n, km]) => n + ' ' + km.toFixed(2) + ' km').join(' · ') || '—',
    });
  }
  const idx = routes.list.indexOf(route) + 1;
  const scope = chainIndex >= 0
    ? '第 #' + chainIndex + ' 段'
    : '全线 · 主链 #' + route.mainIndex + ' · ' + route.chains.length + ' 段';
  const shown = peakList ? peakList.slice(0, CONFIG.cardPeaksMax) : [];
  const sources = [...new Set(shown.map((p) => p.eleSource).filter(Boolean))];
  return {
    indexLabel: '线路 ' + String(idx).padStart(2, '0'),
    name: route.name,
    meta: scope + ' · OSM relation ' + route.id,
    rows,
    peaks: shown.map((p) => Object.assign({}, p, { demFilled: /DEM/i.test(p.eleSource || '') })),
    peaksMore: peakList ? Math.max(0, peakList.length - CONFIG.cardPeaksMax) : 0,
    peaksSources: sources.join(' / '),
    peaksRule: peakList
      ? '≤ ' + CONFIG.cardPeaksMaxDistM + ' m' + (sources.length === 1 ? ' · ' + sources[0] : '')
      : '加载中…',
    safety: [
      '只展示几何与实算数字，不构成出行建议。',
      '开放状态、封山与防火期管控以官方公告为准。',
      '主链为「最长链」机械判定，待人工复核；高程为 DSM（EGM2008 基准），林区偏高。',
    ],
    source: '线路 © OpenStreetMap contributors（ODbL）· 数字由 30 m DEM 实算',
  };
}

function showRouteCard(route, chainIndex) {
  if (!routeCard) return;
  const token = ++cardToken;
  const idx = chainIndex >= 0 ? chainIndex : route.mainIndex;
  const chain = route.chains.find((c) => c.index === idx);
  const pts = chain ? chain.pts : [];
  const apply = (list) => {
    if (token !== cardToken || !state.route) return;
    state.cardPeaks = list || [];
    routeCard.show(buildCardSpec(route, chainIndex, list));
  };
  apply(peaks ? peaks.near(pts, CONFIG.cardPeaksMaxDistM) : null);
  ensurePeaks()
    .then((p) => apply(p.near(pts, CONFIG.cardPeaksMaxDistM)))
    .catch(() => {});
}

function renderProfile(route, chainIndex) {
  if (!profile || !routeLayer) return;
  const idx = chainIndex >= 0 ? chainIndex : route.mainIndex;
  profileChain = idx;
  const samples = routeLayer.getProfile(route.id, idx, { stepM: CONFIG.profileStepM }) || [];
  const chain = route.chains.find((c) => c.index === idx);
  const d = chain ? chain.detail : null;
  const lenKm = d ? d.length_km : chain ? chain.lengthKm : 0;
  profile.setVisible(true);
  profile.render({
    samples,
    title: route.name + ' · ' + (chainIndex >= 0 ? '第 #' + idx + ' 段' : '主链 #' + idx) + ' 海拔剖面',
    sub: '里程 ' + lenKm.toFixed(3) + ' km · 高程取自高度图原始值（' + hm.size + '²），与 30 m DEM 分析值可差数米至数十米',
  });
  const anchor = profile.anchorSample();
  state.cardAnchorCum = anchor ? anchor.km * 1000 : null;
  viewShiftGoal = Math.max(0, (window.innerHeight - profileTopPx()) / 2);
  updateReservedRects();
}

function hideRouteOverlays() {
  cardToken++;
  if (routeCard) routeCard.hide();
  if (profile) profile.setVisible(false);
  setRouteCursor(null);
  viewShiftGoal = 0;
  state.cardAnchorCum = null;
  state.cardPeaks = [];
  updateReservedRects();
}

// 3D 游标 + 剖面游标：source = 'profile'（剖面悬停）或 'route'（3D 线路悬停）
function setRouteCursor(km, source) {
  if (!state.route || !routeLayer || km == null) {
    state.cursorKm = null;
    state.cursorSource = null;
    if (cursor) cursor.visible = false;
    if (labels) labels.remove('route-cursor');
    if (profile) profile.setCursor(null);
    return;
  }
  const w = routeLayer.worldAtCum(state.route, profileChain, km * 1000);
  if (!w || !cursor) return;
  state.cursorKm = km;
  if (source) state.cursorSource = source;
  cursor.position.set(w.x, w.y, w.z);
  cursor.visible = true;
  if (labels) {
    labels.set('route-cursor', {
      html: km.toFixed(2) + ' km · ' + (w.elevField ?? w.elev).toFixed(0) + ' m',
      cls: 'lbl-cursor',
      world: cursor.position,
      priority: 40,
      group: 'cursor',
      maxDist: 800,
    });
  }
  if (profile) profile.setCursor(km);
}

// 取景反馈：卡片若压到线路主体（没有任何合法空位），就把相机拉远一点再试。
// 这样无论视口尺寸、垂直夸张还是线路长短，卡片都能找到不遮挡线路的位置。
function autoFrameForCard() {
  if (!autoFrameOn || !state.route || !routeCard || !rig) return;
  const st = routeCard.state();
  if (!st || st.visible !== true) return;
  if (st.overlapRoutePoints === 0) {
    frameTries = 0;
    return;
  }
  const settled = Math.abs(rig.dist - rig.goalDist) < Math.max(0.6, rig.goalDist * 0.03);
  if (!settled || frameTries >= 6 || rig.goalDist >= 555) return;
  frameTries++;
  rig.goalDist = Math.min(rig.goalDist * 1.15, 560);
}

// 选中线路时线路主体的屏幕采样点（每帧由 updateRouteOverlay 刷新，供标注层避让复用）
let cachedRoutePts = [];

function updateRouteOverlay() {
  cachedRoutePts = [];
  if (!state.route || !routeLayer || !routeCard) return;
  const W = window.innerWidth;
  const H = window.innerHeight;
  let anchor = null;
  if (state.cardAnchorCum != null) {
    const aw = routeLayer.worldAtCum(state.route, profileChain, state.cardAnchorCum);
    if (aw) {
      tmpV.set(aw.x, aw.y, aw.z).project(camera);
      const behind = tmpV.z > 1 || tmpV.z < -1;
      const x = (tmpV.x * 0.5 + 0.5) * W;
      const y = (-tmpV.y * 0.5 + 0.5) * H;
      anchor = { x, y, visible: !behind && x > -40 && x < W + 40 && y > -40 && y < H + 40 };
    }
  }
  const routePoints = routeLayer.screenPoints(
    camera,
    { left: 0, top: 0, width: W, height: H },
    { routeId: state.route, chainIndex: -1, maxSamples: 240 },
  );
  cachedRoutePts = routePoints;
  routeCard.place({ anchor, vw: W, vh: H, avoid: hudRects(), routePoints });
}

// 线路主体的屏幕占用矩形（20 px 网格去重）：山峰 / 水系标注不压线路本体，
// 线路自己的起终点、里程桩与游标标注不受影响（见 ui/labels.js）。
function routeOccupiedRects() {
  if (!cachedRoutePts.length) return [];
  const cell = 20;
  const half = 9;
  const seen = new Set();
  const out = [];
  for (const p of cachedRoutePts) {
    const key = Math.floor(p.x / cell) + ':' + Math.floor(p.y / cell);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ left: p.x - half, top: p.y - half, right: p.x + half, bottom: p.y + half });
  }
  return out;
}

function clearSelection() {
  selectDistrict(0);
  rig.reset();
  hud.setStatus('未选择分区');
}

function enterIsolate() {
  const d = districts.find((x) => x.index === state.selected);
  if (!d) return;
  isolateObj = buildIsolate({
    district: d,
    cfg: CONFIG,
    grid,
    elevAtUv,
    maskAtUv: (u, v) => maskAtUv(mask, u, v),
    terrainMaterial: terrain.mesh.material,
    uniforms: terrain.uniforms,
  });
  isolateObj.setBottom(state.exag);
  scene.add(isolateObj.group);
  terrain.group.visible = false;
  outlines.group.visible = false;
  terrain.setIsolate(1);
  state.isolated = true;
  rebuildRoutes(); // 抽离网格与全市网格的三角剖分不同，线路需按新表面重取高并裁剪
  rebuildOverlays();
  frameDistrict(d, 1.06);
  hud.setIsolateLabel('结束抽离');
  hud.el.isolateBtn.dataset.isolated = '1';
  hud.setStatus(`${d.name} 已抽离 · 仅显示该区（归属取自 mask 栅格）`);
  updateReservedRects();
}

function exitIsolate() {
  if (!isolateObj) return;
  scene.remove(isolateObj.group);
  isolateObj.dispose();
  isolateObj = null;
  terrain.group.visible = true;
  outlines.group.visible = true;
  terrain.setIsolate(0);
  state.isolated = false;
  rebuildRoutes();
  rebuildOverlays();
  hud.setIsolateLabel(state.selected ? `抽离 ${districts.find((x) => x.index === state.selected)?.name ?? ''}` : '抽离本区');
  delete hud.el.isolateBtn.dataset.isolated;
  hud.setSelectedDistrict(state.selected);
  updateReservedRects();
}

function toggleIsolate() {
  if (state.isolated) {
    exitIsolate();
    const d = districts.find((x) => x.index === state.selected);
    if (d) frameDistrict(d);
    hud.setStatus('已回到全市视图');
  } else {
    enterIsolate();
  }
}

function showCity() {
  if (state.isolated) exitIsolate();
  clearRoute();
  clearSelection();
}

async function boot() {
  hud.setLoader(0.05, '读取网格与区界…');
  const [g, districtData] = await Promise.all([
    fetch('./data/grid.json').then((r) => {
      if (!r.ok) throw new Error(`grid.json HTTP ${r.status}`);
      return r.json();
    }),
    loadDistricts('./data/'),
  ]);
  grid = g;
  districts = districtData.list;
  totals = districtData.totals;

  const res = [2048, 4096].includes(qn('res', CONFIG.heightmapSize)) ? qn('res', CONFIG.heightmapSize) : CONFIG.heightmapSize;
  const range = grid.heightmap_ranges[String(res)];

  hud.setLoader(0.18, `加载高度图 ${res}×${res}…`);
  hm = await loadHeightmap(`./data/heightmap_${res}.png`, res, range);

  hud.setLoader(0.5, '加载分区掩膜…');
  mask = await loadMask(`./data/district_mask_${res}.png`, res);

  hud.setLoader(0.62, '初始化渲染器…');
  const canvas = document.getElementById('stage');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, window.innerWidth / window.innerHeight, 2, 4000);

  // M6：天气状态、天空穹顶与降水粒子
  const WCFG = CONFIG.weather;
  weather = createWeather({ preset: WCFG.defaultPreset, instant: true });
  sky = createSky();
  scene.add(sky.mesh);
  precip = createPrecipitation({
    rainCount: WCFG.rainCount,
    snowCount: WCFG.snowCount,
    low: false,
    reduced: reduceMotion,
  });
  scene.add(precip.group);

  const { tex: heightTex, linear } = makeHeightTexture(hm, renderer);
  const maskTex = makeMaskTexture(mask);
  elevAtUv = makeElevSampler(hm); // 平滑后的高程场：与渲染网格一致，供拾取 / 描边 / 线路贴地
  rawElevAtUv = makeRawElevSampler(hm); // 原始高程场：供海拔剖面与游标读数

  hud.setLoader(0.74, '构建地形网格…');
  const segs = qn('seg', CONFIG.meshSegments);
  terrain = buildTerrain({
    grid,
    cfg: { ...CONFIG, meshSegments: segs },
    heightTex,
    floatLinear: linear,
    maskTex,
    elevAtUv,
  });
  scene.add(terrain.group);

  // M7：云朵、飞鸟与云海
  clouds = createClouds({ extents: terrain.extents, cfg: CONFIG, reduced: reduceMotion });
  cloudDeck = createCloudDeck({ extents: terrain.extents, cfg: CONFIG });
  birds = createBirds({ extents: terrain.extents, cfg: CONFIG, elevAtUv, reduced: reduceMotion });
  cloudSea = createCloudSea({ extents: terrain.extents, heightTex, cfg: CONFIG });
  scene.add(clouds.group, cloudDeck.group, cloudSea.group); // 飞鸟是 HUD 之上的 2D 覆盖层，不进 3D 场景

  hud.setLoader(0.86, '绘制区界…');
  outlines = buildOutlines({
    districts,
    cfg: CONFIG,
    grid,
    elevAtUv,
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
  });
  outlines.rebuild(CONFIG.defaultExag);
  scene.add(outlines.group);

  // M3：线路层
  labels = createLabelLayer(document.getElementById('labels'));
  hud.setLoader(0.9, '加载线路…');
  routes = await loadRoutes('./data/', {
    maxSegM: CONFIG.routeMaxSegM,
    connectTolM: CONFIG.routeConnectTolM,
  });
  citySurface = makeSurfaceSampler({
    grid,
    hm,
    scale: CONFIG.worldScale,
    x0: terrain.extents.x0,
    x1: terrain.extents.x1,
    zN: terrain.extents.zN,
    zS: terrain.extents.zS,
    nx: segs,
    nz: segs,
  });
  routeLayer = buildRouteLayer({
    routes: routes.list,
    cfg: CONFIG,
    grid,
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    labels,
    field: rawElevAtUv,
  });
  routeLayer.rebuild(CONFIG.defaultExag, { surface: citySurface, clip: null });
  scene.add(routeLayer.group);
  routePanel.setRoutes(routes.list);
  routePanel.el.panel.hidden = false;

  // M4：介绍卡片、剖面与 3D 游标
  routeCard = createRouteCard({
    root: document.getElementById('route-card'),
    leader: document.getElementById('card-leader'),
    onClose: () => clearRoute(),
  });
  profile = createProfile({
    root: document.getElementById('profile-panel'),
    onHover: (s) => setRouteCursor(s.km, 'profile'),
    onLeave: () => {
      if (state.cursorSource === 'profile') setRouteCursor(null);
    },
  });
  cursor = new THREE.Mesh(
    new THREE.SphereGeometry(1, 20, 12),
    new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }),
  );
  cursor.renderOrder = 20;
  cursor.visible = false;
  scene.add(cursor);
  state.routesEnabled = params.get('routes') !== '0';
  routeLayer.setVisible(state.routesEnabled);

  // 相机
  const ext = terrain.extents;
  const center = new THREE.Vector3((ext.x0 + ext.x1) / 2, 0, (ext.zN + ext.zS) / 2);
  rig = new OrbitRig(camera, canvas, {
    bounds: ext,
    target: center,
    dist: CONFIG.camera.dist,
    theta: CONFIG.camera.theta,
    phi: CONFIG.camera.phi,
  });
  rigMinDist = rig.limits.dist[0];

  // HUD
  const domain = [CONFIG.bands[0].e, 2415];
  hud.buildLegend(CONFIG, domain);
  hud.buildDistrictList(
    districts.map((d) => ({ ...d, color: CONFIG.districtPalette[(d.index - 1) % 16] })),
    (index) => {
      if (state.selected === index && !state.isolated) clearSelection();
      else selectDistrict(index);
    },
  );
  hud.setExagLabel(CONFIG.defaultExag);
  hud.setIntervalLabel(CONFIG.contourInterval);
  hud.setTintChecked(true);
  hud.setSelectedDistrict(0);
  hud.setStatus(`全市 16 区 · 合计 ${totals.area_km2_computed.toFixed(1)} km²（按本项目边界几何计算）`);
  hud.setLoader(0.96, '完成');

  // URL 参数：便于自动化截图
  const exag0 = qn('exag', CONFIG.defaultExag);
  if (exag0 !== CONFIG.defaultExag) applyExag(exag0);
  const interval0 = qn('interval', 0);
  if (interval0) terrain.setInterval(interval0);
  const tint0 = params.has('tint') ? qn('tint', 1) === 1 : true;
  applyTint(tint0);
  hud.setTintChecked(tint0);

  const pick = qn('district', 0);
  if (pick) selectDistrict(pick, { fly: false });
  if (params.has('isolate') && qn('isolate', 0) === 1 && pick) enterIsolate();

  // 线路参数：?route=<relation id> 可直接选中（截图 / 复现用）
  const route0 = qn('route', 0);
  if (route0 && state.routesEnabled) selectRoute(route0, { chainIndex: qn('chain', -1) });
  updateReservedRects();

  // 相机参数（截图用，直接落位不插值）
  if (params.has('phi') || params.has('theta') || params.has('dist') || params.has('tx') || params.has('tz')) {
    const phi = qn('phi', rig.phi);
    const theta = qn('theta', rig.theta);
    const dist = qn('dist', rig.dist);
    rig.phi = rig.goalPhi = phi;
    rig.theta = rig.goalTheta = theta;
    rig.dist = rig.goalDist = dist;
    if (params.has('tx')) rig.goalTarget.x = qn('tx', 0);
    if (params.has('tz')) rig.goalTarget.z = qn('tz', 0);
    rig.target.copy(rig.goalTarget);
    rig.apply();
  }

  // 交互
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const extents = { ...ext, minElev: hm.min, maxElev: hm.max };

  canvas.addEventListener('pointermove', (e) => {
    state.pointer = { x: e.clientX, y: e.clientY };
    state.hoverDirty = true;
  });
  canvas.addEventListener('pointerleave', () => {
    state.pointer = null;
    state.hoverDirty = true;
    hud.setReadout({});
  });
  canvas.addEventListener('pointerdown', (e) => {
    // 用事件时间戳而不是 performance.now()：主线程被渲染卡住时，后者会把正常点击误判成长按拖动
    state.downAt = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    autoFrameOn = false; // 用户开始操作相机
  });
  canvas.addEventListener('wheel', () => {
    autoFrameOn = false;
  }, { passive: true });
  canvas.addEventListener('pointerup', (e) => {
    if (!state.downAt) return;
    const moved = Math.hypot(e.clientX - state.downAt.x, e.clientY - state.downAt.y);
    const dt = e.timeStamp - state.downAt.t;
    state.downAt = null;
    if (moved > 5 || dt > 600) return; // 拖动不算点击
    // 线路优先：点在容差内即视为「点选线路」，否则按 M2 逻辑选中该区
    if (state.routesEnabled && routeLayer) {
      const rect = canvas.getBoundingClientRect();
      const hitRoute = routeLayer.pick(e.clientX, e.clientY, camera, rect);
      if (hitRoute) {
        if (state.route === hitRoute.route.id && state.routeChain === hitRoute.chain.index) clearRoute();
        else selectRoute(hitRoute.route.id, { chainIndex: hitRoute.chain.index });
        return;
      }
    }
    const hit = pickAt(e.clientX, e.clientY);
    if (!hit) return;
    const idx = maskAtUv(mask, hit.u, hit.v);
    if (idx) {
      if (state.selected === idx && !state.isolated) clearSelection();
      else selectDistrict(idx);
    }
  });
  window.addEventListener('resize', onResize);
  // 键盘：Esc 依次取消线路选中 / 分区选中
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (state.route) clearRoute();
    else if (state.selected) clearSelection();
  });

  function updateHover() {
    state.hoverDirty = false;
    if (!state.routesEnabled || !routeLayer) return;
    if (!state.pointer || state.downAt) {
      setHover(0, -1);
      if (state.cursorSource === 'route') setRouteCursor(null);
      canvas.style.cursor = '';
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const hit = routeLayer.pick(state.pointer.x, state.pointer.y, camera, rect);
    if (hit) {
      setHover(hit.route.id, hit.chain.index);
      // 悬停线路 → 剖面游标与 3D 游标联动（仅当剖面显示的就是该段时）
      if (hit.route.id === state.route && hit.chain.index === profileChain) setRouteCursor(hit.cumM / 1000, 'route');
      canvas.style.cursor = 'pointer';
    } else {
      setHover(0, -1);
      if (state.cursorSource === 'route') setRouteCursor(null);
      canvas.style.cursor = '';
    }
  }

  function pickAt(cx, cy) {
    const rect = canvas.getBoundingClientRect();
    ndc.x = ((cx - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((cy - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    return pickTerrain({
      ray: raycaster.ray,
      extents,
      elevAtUv,
      exag: state.exag,
      scale: CONFIG.worldScale,
    });
  }

  function updateReadout() {
    if (!state.pointer || state.downAt) return;
    const hit = pickAt(state.pointer.x, state.pointer.y);
    if (!hit) {
      hud.setReadout({});
      return;
    }
    const [lon, lat] = toLonLat(hit.x / CONFIG.worldScale, -hit.z / CONFIG.worldScale);
    const idx = maskAtUv(mask, hit.u, hit.v);
    const d = districts.find((x) => x.index === idx);
    const slope = slopeDeg(elevAtUv, hit.u, hit.v, extents);
    hud.setReadout({
      lon, lat, elev: hit.elev,
      district: idx ? d.name : '市界外',
      slope,
    });
  }

  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    outlines.setResolution(w, h);
    routeLayer?.setResolution(w, h);
    applyViewShift();
    profile?.resize();
    if (state.route && routes) {
      const r = routes.byId.get(state.route);
      if (r) {
        frameRoute(r, state.routeChain, undefined, true);
        autoFrameOn = true;
      }
    }
    updateReservedRects();
    hud.layoutLeftPanels();
  }

  // M6：URL 参数（?weather=clear|cloudy|overcast|rain|snow|fog、?hour=0–24、?season=spring|summer|autumn|winter、?play=1）
  const w0 = params.get('weather');
  if (w0) {
    if (weather.setPreset(w0, { instant: true })) state.weather = w0;
  }
  state.hour = Math.min(Math.max(qn('hour', WCFG.defaultHour), 0), 24);
  state.season = SEASONS[params.get('season')] ? params.get('season') : WCFG.defaultSeason;
  state.playing = params.get('play') === '1' && !reduceMotion;
  // M7：URL 参数（?clouds=0、?birds=0、?sea=1、?seaAlt=200–1800）
  state.cloudsOn = params.get('clouds') !== '0';
  state.birdsOn = params.get('birds') !== '0';
  state.seaOn = params.get('sea') === '1';
  state.seaAlt = Math.min(Math.max(qn('seaAlt', CONFIG.sea.defaultAlt), CONFIG.sea.altRange[0]), CONFIG.sea.altRange[1]);
  applySkyToggles();
  hud.setWeatherLabel({ preset: weather.key, hour: state.hour, season: state.season, playing: state.playing });
  applyWeather(0);

  // M5：URL 参数（?peaks=0 / ?hydro=0 / ?perf=low|high|auto）
  state.peaksOn = params.get('peaks') !== '0';
  state.hydroOn = params.get('hydro') !== '0';
  applyPerf(params.get('perf') || 'auto');
  applyOverlayToggles();
  hud.layoutLeftPanels();
  loadOverlays();

  // 渲染循环
  let last = performance.now();
  let fade = 0;
  function frame(now) {
    const raw = Math.max((now - last) / 1000, 0);
    const dt = Math.min(raw, 0.1);
    last = now;
    // 性能自适应：连续 90 帧平均 > 45 ms 且处于「自动」时降级一次
    if (state.perf === 'auto' && !state.perfAutoLow && state.ready) {
      perfAcc += raw;
      perfN++;
      if (perfN >= 90) {
        if (perfAcc / perfN > 0.045) {
          state.perfAutoLow = true;
          applyPerf('auto');
        }
        perfAcc = 0;
        perfN = 0;
      }
    }
    rig.update(dt);
    // 用户把相机转回俯视或复位时，恢复默认视场角
    if (sunFovOn && rig.goalPhi < 1.25) restoreFov();
    if (!state.ready) {
      state.ready = true;
      window.__terrain.ready = true;
      hud.hideLoader();
    }
    if (fade < 1) {
      // 尊重「减少动态效果」偏好：直接显示，不做淡入
      fade = reduceMotion ? 1 : Math.min(1, fade + dt / 0.7);
      terrain.setOpacity(fade);
    }
    if (state.hoverDirty) updateHover();
    updateReadout();
    if (viewShift !== viewShiftGoal) {
      viewShift += (viewShiftGoal - viewShift) * (1 - Math.exp(-dt * 7));
      if (Math.abs(viewShift - viewShiftGoal) < 0.5) viewShift = viewShiftGoal;
      applyViewShift();
    }
    updateRouteOverlay();
    autoFrameForCard();
    applyWeather(dt);
    if (cursor && cursor.visible) {
      // 游标保持屏幕恒定像素大小
      const d = camera.position.distanceTo(cursor.position);
      const r = d * Math.tan((camera.fov * Math.PI) / 360) * 2 * (CONFIG.cursorPx / window.innerHeight);
      cursor.scale.setScalar(Math.max(r, 1e-4));
    }
    renderer.render(scene, camera);
    if (labels) {
      labels.setReservedRects(labelReservedRects());
      labels.setRouteRects(routeOccupiedRects());
      labels.update(camera, window.innerWidth, window.innerHeight);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

window.__terrain = {
  ready: false,
  state,
  selectDistrict,
  clearSelection,
  toggleIsolate,
  showCity,
  setExag: (v) => applyExag(v),
  setInterval: (v) => terrain?.setInterval(v),
  setLineWidth: (v) => terrain?.setLineWidth(v),
  setTint: (on) => applyTint(on),
  // 山峰标注密度上限（保留按高程排名的前 N 条）。近景用小值，全景用大值；
  // 0 表示只保留小点、不显示文字。
  setPeakLabelLimit: (n) => peaksLayer?.setLabelLimit(Number(n)),
  setCamera({ phi, theta, dist, tx, tz }) {
    if (phi != null) { rig.phi = rig.goalPhi = phi; }
    if (theta != null) { rig.theta = rig.goalTheta = theta; }
    if (dist != null) { rig.dist = rig.goalDist = dist; }
    if (tx != null) rig.goalTarget.x = tx;
    if (tz != null) rig.goalTarget.z = tz;
    rig.target.copy(rig.goalTarget);
    rig.apply();
  },
  // 视场角：竖屏取景需要比默认更广的视野。竖排画幅下垂直 FOV 不变，
  // 水平视野会按 aspect 收窄，所以想看清全市范围就得显式放宽 FOV。
  setFov(v) {
    const f = Math.min(Math.max(Number(v) || CONFIG.camera.fov, 10), 100);
    camera.fov = f;
    camera.updateProjectionMatrix();
    sunFovOn = false; // 手动改过视场角后，不再被「转向太阳」的临时放大覆盖
    applyViewShift();
    return f;
  },
  districts: () => districts.map((d) => ({ index: d.index, name: d.name })),
  // ---- M3：线路 ----
  routes: () =>
    routes
      ? routes.list.map((r) => ({
          id: r.id,
          name: r.name,
          chains: r.chains.length,
          mainIndex: r.mainIndex,
          roles: r.chains.reduce((acc, c) => ({ ...acc, [c.role]: (acc[c.role] || 0) + 1 }), {}),
          totalKm: r.analysis.total_length_km,
          ascentRange: r.analysis.total_ascent_range_m,
          maxElev: r.analysis.max_elev_m,
          minElev: r.analysis.min_elev_m,
          districts: r.analysis.length_by_district_km,
          chainDetail: r.chains.map((c) => ({
            index: c.index,
            role: c.role,
            lengthKm: c.detail?.length_km ?? null,
            ascentRange: c.detail?.ascent_range_m ?? null,
            maxElev: c.detail?.max_elev_m ?? null,
            district: c.detail?.district ?? null,
            computedKm: c.lengthKm,
          })),
        }))
      : [],
  selectRoute: (id, opts) => selectRoute(id, opts),
  clearRoute: () => clearRoute(),
  routeState: () => ({ route: state.route, chain: state.routeChain, hoverRoute: state.hoverRoute, hoverChain: state.hoverChain }),
  routeStats: () => routeLayer?.stats() ?? null,
  routeSelfCheck: () => routeLayer?.selfCheck() ?? null,
  // 仅按 mask 栅格裁剪的里程（与抽离视图的「mask + 抽离网格单元」裁剪区分开，用于口径核对）
  routeMaskKm: (districtIndex) =>
    routeLayer?.lengthUnderClip((u, v) => maskAtUv(mask, u, v) === districtIndex) ?? null,
  routeHighlight: () =>
    routeLayer?.items.map((it) => ({
      id: it.route.id,
      chain: it.chain.index,
      role: it.chain.role,
      visible: it.line.visible,
      color: `#${it.material.color.getHexString()}`,
      width: it.material.linewidth,
      opacity: it.material.opacity,
    })) ?? [],
  routeProfile: (id, chain, opts) => routeLayer?.getProfile(id, chain, opts) ?? null,
  // ---- M4：卡片 / 剖面 / 联动 ----
  routeCardState: () => routeCard?.state() ?? null,
  profileState: () => profile?.state() ?? null,
  profileSamples: () => profile?.samples() ?? [],
  routeCursor: () => ({ km: state.cursorKm, source: state.cursorSource, visible: !!(cursor && cursor.visible) }),
  cardPeaks: () => state.cardPeaks,
  cardConfig: () => ({ peaksMax: CONFIG.cardPeaksMax, peaksMaxDistM: CONFIG.cardPeaksMaxDistM, profileStepM: CONFIG.profileStepM }),
  // ---- M5：标注 / 性能 / 无障碍 ----
  peaksStats: () => peaksLayer?.stats() ?? null,
  hydroStats: () => hydroLayer?.stats() ?? null,
  overlayState: () => ({
    peaksOn: state.peaksOn,
    hydroOn: state.hydroOn,
    perf: state.perf,
    perfLow: state.perfLow,
    perfAutoLow: state.perfAutoLow,
    reduceMotion,
    peaksReady: !!peaksLayer,
    hydroReady: !!hydroLayer,
    pixelRatio: renderer ? renderer.getPixelRatio() : null,
  }),
  overlayLabels: () => (labels ? labels.ids().filter((id) => /^(peak|river|water)-/.test(id)) : []),
  setPerf: (m) => applyPerf(m),
  setPeaks: (on) => {
    state.peaksOn = !!on;
    applyOverlayToggles();
  },
  setHydro: (on) => {
    state.hydroOn = !!on;
    applyOverlayToggles();
  },
  cursorScreen: () => {
    if (!cursor || !cursor.visible) return null;
    const v = tmpV.copy(cursor.position).project(camera);
    return {
      x: (v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-v.y * 0.5 + 0.5) * window.innerHeight,
      behind: v.z > 1 || v.z < -1,
    };
  },
  viewShift: () => ({ shift: viewShift, goal: viewShiftGoal }),
  // M6：天气与日照
  weatherState: () => ({
    preset: weather ? weather.key : null,
    label: weather ? weather.label : null,
    params: weather ? { ...weather.params } : null,
    hour: state.hour,
    hourLabel: hourLabel(state.hour),
    season: state.season,
    playing: state.playing,
    sun: lastSun
      ? { alt: +lastSun.alt.toFixed(2), az: +lastSun.az.toFixed(2), azLabel: azimuthLabel(lastSun.az), transmittance: +lastSun.transmittance.toFixed(3), dayFactor: +lastSun.dayFactor.toFixed(3) }
      : null,
    water: waterMaskInfo,
    precipCount: precip ? precip.count() : 0,
    reduceMotion,
  }),
  setWeather: (k, opts) => {
    const ok = weather ? weather.setPreset(k, opts) : false;
    if (ok) {
      state.weather = k;
      hud.setWeatherLabel({ preset: k });
    }
    return ok;
  },
  setHour: (h) => {
    state.hour = Math.min(Math.max(Number(h) || 0, 0), 24);
    hud.setWeatherLabel({ hour: state.hour });
    applyWeather(0);
  },
  setSeason: (s) => {
    if (!SEASONS[s]) return false;
    state.season = s;
    hud.setWeatherLabel({ season: s });
    applyWeather(0);
    return true;
  },
  faceSun: () => faceSun(),
  // M7：云朵、飞鸟与云海
  skyState: () => ({
    cloudsOn: state.cloudsOn,
    birdsOn: state.birdsOn,
    seaOn: state.seaOn,
    seaAlt: state.seaAlt,
    clouds: clouds?.state() ?? null,
    cloudDeck: cloudDeck?.state() ?? null,
    birds: birds?.state() ?? null,
    sea: cloudSea?.state() ?? null,
  }),
  setClouds: (on) => {
    state.cloudsOn = !!on;
    applySkyToggles();
  },
  setBirds: (on) => {
    state.birdsOn = !!on;
    applySkyToggles();
  },
  setSea: (on, alt) => {
    state.seaOn = !!on;
    if (alt != null) state.seaAlt = Math.min(Math.max(Number(alt) || CONFIG.sea.defaultAlt, CONFIG.sea.altRange[0]), CONFIG.sea.altRange[1]);
    applySkyToggles();
  },
  cameraAngles: () => (rig ? { theta: rig.theta, goalTheta: rig.goalTheta, phi: rig.phi, goalPhi: rig.goalPhi } : null),
  autoFrame: () => autoFrameOn,
  routeOverlayPoints: (id, chain = -1, max = 240) =>
    routeLayer?.screenPoints(
      camera,
      { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight },
      { routeId: id, chainIndex: chain, maxSamples: max },
    ) ?? [],
  // 某条线路某一段上某个比例位置的屏幕坐标（供自动化点击验证）
  routeScreenPoint(id, chainIndex, frac = 0.5) {
    const item = routeLayer?.items.find((it) => it.route.id === id && it.chain.index === chainIndex);
    if (!item || !item.positions.length) return null;
    const r = Math.min(Math.floor(item.positions.length * frac), item.positions.length - 1);
    const pos = item.positions[r];
    const n = pos.length / 3;
    const i = Math.min(Math.floor(n * frac), n - 1);
    const v = new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).project(camera);
    const rect = document.getElementById('stage').getBoundingClientRect();
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
      behind: v.z > 1 || v.z < -1,
      run: r,
      index: i,
    };
  },
  routeLabels: () => (labels ? labels.ids() : []),
  // 与点击 / 悬停处理函数同一条拾取路径（供自动化验证，避免受帧率与点击时序影响）
  routePickAt(x, y) {
    if (!routeLayer) return null;
    const rect = document.getElementById('stage').getBoundingClientRect();
    const hit = routeLayer.pick(x, y, camera, rect);
    return hit ? { route: hit.route.id, chain: hit.chain.index, px: hit.px, cumM: hit.cumM } : null;
  },
  debug() {
    const S = CONFIG.worldScale;
    const widthM = grid.bounds[2] - grid.bounds[0];
    const heightM = grid.bounds[3] - grid.bounds[1];
    const probe = districts.map((d) => {
      const [x0, y0, x1, y1] = d.bbox;
      let hits = 0;
      let flipped = 0;
      const samples = [];
      for (let j = 0; j < 30; j++) {
        for (let i = 0; i < 30; i++) {
          const xm = (x0 + (x1 - x0) * ((i + 0.5) / 30)) * S;
          const zm = -(y0 + (y1 - y0) * ((j + 0.5) / 30)) * S;
          const gu = (xm - grid.bounds[0] * S) / (widthM * S);
          const gv = (grid.bounds[3] - -zm / S) / heightM;
          const val = maskAtUv(mask, gu, gv);
          if (val === d.index) hits++;
          if (maskAtUv(mask, gu, 1 - gv) === d.index) flipped++;
          if (samples.length < 4) samples.push({ gu: +gu.toFixed(3), gv: +gv.toFixed(3), v: val });
        }
      }
      return { i: d.index, name: d.name, hits, flipped, samples };
    });
    const hist = {};
    for (let i = 0; i < mask.data.length; i++) {
      const v = mask.data[i];
      hist[v] = (hist[v] || 0) + 1;
    }
    return {
      maskSize: mask.size,
      maskHist: hist,
      probe,
      hmRange: [hm.min, hm.max],
      isolate: isolateObj
        ? {
            tris: isolateObj.mesh.geometry.index ? isolateObj.mesh.geometry.index.count / 3 : 0,
            w: isolateObj.widthKm,
            d: isolateObj.depthKm,
            center: isolateObj.center.toArray(),
            visible: isolateObj.group.visible,
          }
        : null,
      cam: camera.position.toArray(),
      target: rig.target.toArray(),
      goalTarget: rig.goalTarget.toArray(),
      dist: rig.dist,
      goalDist: rig.goalDist,
      phi: rig.phi,
      cityVisible: terrain.group.visible,
      maskUniform: terrain.uniforms.uMask.value ? terrain.uniforms.uMask.value.image.width : null,
      maskType: terrain.uniforms.uMask.value ? terrain.uniforms.uMask.value.type : null,
      maskFormat: terrain.uniforms.uMask.value ? terrain.uniforms.uMask.value.format : null,
      selDistrict: terrain.uniforms.uSelDistrict.value,
      opacity: terrain.uniforms.uOpacity.value,
      isolateOn: terrain.uniforms.uIsolateOn.value,
    };
  },
  setDebugMask(v) { terrain?.setDebugMask(v); },
};

boot().catch((err) => {
  console.error(err);
  hud.showError(`加载失败：${err.message}`);
});
