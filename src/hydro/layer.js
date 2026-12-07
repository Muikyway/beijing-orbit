// 水系图层：河道（贴地折线）+ 水体（贴地外环）+ 按规模筛选的标注。
//
// 数据：data/hydro/rivers.geojson（346 条具名河道）、water_bodies.geojson（327 个具名水体），均为 OSM（ODbL）。
// 规则：
//  · 河道与水体轮廓按「网格表面」取高贴地（与线路同一套取高，见 terrain/surface.js），夸张变化与抽离时重建；
//  · 抽离视图下按 mask + 抽离网格裁剪，避免线悬在抽离留下的空洞上方；
//  · 标注只给最长的河道与最大的水体（规模由几何实算），并写明是「按长度 / 面积筛选」；
//  · 水体只画轮廓，不做填充——贴地填充需要逐片元高程采样，收益低于成本。
import * as THREE from 'three';
import { toUtm } from '../geo/projection.js';

function ringArea(pts) {
  let a = 0;
  for (let i = 1; i < pts.length; i++) a += pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1];
  return Math.abs(a) / 2;
}

function densify(pts, maxSegM) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(d / maxSegM));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

export function buildHydroLayer({ rivers, waters, cfg, grid, labels, maxLabels = 12 }) {
  const S = cfg.worldScale;
  const widthM = grid.bounds[2] - grid.bounds[0];
  const heightM = grid.bounds[3] - grid.bounds[1];
  const group = new THREE.Group();
  group.name = 'hydro';

  const toWorld = ([x, y]) => ({
    x: x * S,
    z: -y * S,
    u: (x - grid.bounds[0]) / widthM,
    v: (grid.bounds[3] - y) / heightM,
  });

  // 河道：按长度排序，保留最长的若干条做标注
  const riverItems = (rivers || [])
    .map((f) => {
      const coords = f.geometry.type === 'LineString' ? f.geometry.coordinates : f.geometry.coordinates[0];
      const utm = coords.map(([lon, lat]) => toUtm(lon, lat));
      let len = 0;
      for (let i = 1; i < utm.length; i++) len += Math.hypot(utm[i][0] - utm[i - 1][0], utm[i][1] - utm[i - 1][1]);
      return { name: f.properties.name, utm, lengthM: len, district: f.properties.district, inBeijing: f.properties.in_beijing !== false };
    })
    .sort((a, b) => b.lengthM - a.lengthM);

  const waterItems = (waters || [])
    .map((f) => {
      const ring = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
      const utm = ring.map(([lon, lat]) => toUtm(lon, lat));
      const cx = utm.reduce((s, p) => s + p[0], 0) / utm.length;
      const cy = utm.reduce((s, p) => s + p[1], 0) / utm.length;
      return { name: f.properties.name, utm, areaM2: ringArea(utm), center: [cx, cy], district: f.properties.district, inBeijing: f.properties.in_beijing !== false };
    })
    .sort((a, b) => b.areaM2 - a.areaM2);

  const riverMat = new THREE.LineBasicMaterial({ color: new THREE.Color(cfg.riverColor || '#7fb8d8'), transparent: true, opacity: 0.75, depthTest: true });
  const waterMat = new THREE.LineBasicMaterial({ color: new THREE.Color(cfg.waterColor || '#9fd0ea'), transparent: true, opacity: 0.85, depthTest: true });
  const riverGeo = new THREE.BufferGeometry();
  const waterGeo = new THREE.BufferGeometry();
  const riverLines = new THREE.LineSegments(riverGeo, riverMat);
  const waterLines = new THREE.LineSegments(waterGeo, waterMat);
  riverLines.frustumCulled = false;
  waterLines.frustumCulled = false;
  group.add(riverLines, waterLines);

  let exag = cfg.defaultExag;
  let surface = null;
  let clip = null;
  let enabled = true;
  let labelsOn = true;
  const world = new THREE.Vector3();
  const labelAnchors = [];

  function buildSegments(items, geo, maxSegM) {
    const arr = [];
    for (const it of items) {
      const pts = densify(it.utm, maxSegM).map(toWorld);
      let prev = null;
      for (const p of pts) {
        if (prev) {
          const inA = clip ? clip(prev.u, prev.v) : true;
          const inB = clip ? clip(p.u, p.v) : true;
          if (inA && inB) {
            const ya = surface(prev.x, prev.z) * exag * S;
            const yb = surface(p.x, p.z) * exag * S;
            arr.push(prev.x, ya, prev.z, p.x, yb, p.z);
          }
        }
        prev = p;
      }
    }
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
    geo.attributes.position.needsUpdate = true;
    return arr.length / 6;
  }

  function rebuild(exagValue, { surface: s, clip: c } = {}) {
    if (s) surface = s;
    if (c !== undefined) clip = c;
    exag = exagValue;
    if (!surface) return;
    const lift = cfg.hydroLift || 0.003;
    buildSegments(riverItems, riverGeo, 120);
    buildSegments(waterItems, waterGeo, 60);
    // 抬升：整体上移一点，避免与地形 z-fighting（按高程口径随夸张缩放）
    riverLines.position.y = lift * exag;
    waterLines.position.y = lift * exag;
    syncLabels();
  }

  function syncLabels() {
    if (!labels) return;
    labels.clear('hydro');
    labelAnchors.length = 0;
    if (!enabled || !labelsOn || !surface) return;
    const add = (id, name, utm, cls, priority, maxDist) => {
      const p = toWorld(utm);
      if (clip && !clip(p.u, p.v)) return;
      world.set(p.x, surface(p.x, p.z) * exag * S, p.z);
      labels.set(id, { html: name, cls, world, priority, group: 'hydro', maxDist });
      labelAnchors.push({ id, name });
    };
    for (let i = 0; i < Math.min(maxLabels, riverItems.length); i++) {
      const r = riverItems[i];
      const mid = r.utm[Math.floor(r.utm.length / 2)];
      add('river-' + i, r.name, mid, 'lbl-river', 18 - i * 0.5, i < 4 ? 420 : 200);
    }
    for (let i = 0; i < Math.min(maxLabels, waterItems.length); i++) {
      const w = waterItems[i];
      add('water-' + i, w.name, w.center, 'lbl-water', 17 - i * 0.5, i < 4 ? 420 : 200);
    }
  }

  function setVisible(v) {
    enabled = !!v;
    group.visible = enabled;
    syncLabels();
  }

  // 性能降级：只关标注，保留线
  function setLabelsEnabled(v) {
    labelsOn = !!v;
    syncLabels();
  }

  function stats() {
    return {
      rivers: riverItems.length,
      waters: waterItems.length,
      riverSegments: riverGeo.getAttribute('position') ? riverGeo.getAttribute('position').count / 2 : 0,
      waterSegments: waterGeo.getAttribute('position') ? waterGeo.getAttribute('position').count / 2 : 0,
      topRivers: riverItems.slice(0, 5).map((r) => ({ name: r.name, km: +(r.lengthM / 1000).toFixed(2), district: r.district })),
      topWaters: waterItems.slice(0, 5).map((w) => ({ name: w.name, km2: +(w.areaM2 / 1e6).toFixed(3), district: w.district })),
      labels: labelAnchors.map((l) => l.name),
    };
  }

  return {
    group,
    riverItems,
    waterItems,
    rebuild,
    setVisible,
    setLabelsEnabled,
    stats,
    get enabled() { return enabled; },
    get labelsOn() { return labelsOn; },
  };
}
