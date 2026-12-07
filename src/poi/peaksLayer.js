// 山峰标注层：市域内具名山峰的屏幕恒定像素小点 + 按高程优先级显示的标注。
//
// 数据：data/poi/peaks.geojson（OSM natural=peak，缺失高程由 30 m DEM 补齐，ele_source 标明来源）。
// 规则：
//  · 只标注 in_beijing 的山峰，以及距市界 ≤ 1 km 的界外山峰（例如东灵山，市界外 102 m）——后者打「市界外」角标；
//  · borderline（≈400 m 内存在其他区）打「区界附近」角标，避免归属被当成事实；
//  · 标注数量按高程排名截断，显示距离上限随排名递减，避免远景被标注淹没；
//  · 避让与 HUD / 线路标注的冲突由 ui/labels.js 统一处理（山峰优先级低于线路起终点）。
import * as THREE from 'three';

function makeDotTexture() {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const g = c.getContext('2d');
  g.beginPath();
  g.moveTo(16, 4);
  g.lineTo(28, 26);
  g.lineTo(4, 26);
  g.closePath();
  g.fillStyle = '#ffffff';
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = 'rgba(18,22,28,0.9)';
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildPeaksLayer({ peaks, cfg, grid, labels, maxLabels = 320 }) {
  const S = cfg.worldScale;
  const widthM = grid.bounds[2] - grid.bounds[0];
  const heightM = grid.bounds[3] - grid.bounds[1];
  const group = new THREE.Group();
  group.name = 'peaks';

  // 过滤：市域内，或距市界 ≤ 1 km（界外但紧贴市界）
  const list = peaks
    .filter((p) => p.inBeijing || (p.distanceToCityM != null && p.distanceToCityM <= 1000))
    .map((p) => ({
      ...p,
      u: (p.x - grid.bounds[0]) / widthM,
      v: (grid.bounds[3] - p.y) / heightM,
      wx: p.x * S,
      wz: -p.y * S,
      elev: p.eleM ?? p.demM ?? 0,
    }))
    .sort((a, b) => b.elev - a.elev);

  const tex = makeDotTexture();
  const geo = new THREE.BufferGeometry();
  const mat = new THREE.PointsMaterial({
    color: new THREE.Color(cfg.peakColor || '#f2f6fa'),
    size: cfg.peakSize || 7,
    sizeAttenuation: false,
    map: tex,
    alphaTest: 0.4,
    transparent: true,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const baseColor = mat.color.clone();
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  group.add(points);

  let labelled = list.slice(0, maxLabels);
  let labelLimit = maxLabels;
  const world = new THREE.Vector3();
  let exag = cfg.defaultExag;
  let surface = null;
  let clip = null;
  let hideBelow = null; // 云海开启时：低于云顶的山峰小点与标注隐藏
  let enabled = true;
  let labelsOn = true;

  function rebuild(exagValue, { surface: s, clip: c } = {}) {
    if (s) surface = s;
    if (c !== undefined) clip = c;
    exag = exagValue;
    const lift = (cfg.peakLift || 0.006) * exag;
    const arr = new Float32Array(list.length * 3);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      // 被云海盖住的山峰：把点移到沙盘底座之下（深度测试后不可见），标注同步隐藏
      p.hidden = hideBelow != null && p.elev < hideBelow;
      const y = p.hidden ? -9999 : (surface ? surface(p.wx, p.wz) : p.elev) * exag * S + lift;
      arr[i * 3] = p.wx;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = p.wz;
      p.wy = y;
      p.inside = clip ? clip(p.u, p.v) : true;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    geo.attributes.position.needsUpdate = true;
    syncLabels();
  }

  function syncLabels() {
    if (!labels) return;
    labels.clear('peak');
    if (!enabled || !labelsOn) return;
    for (let i = 0; i < labelled.length; i++) {
      const p = labelled[i];
      if (p.inside === false || p.hidden) continue;
      const rank = i;
      const maxDist = rank < 30 ? 460 : rank < 120 ? 190 : 80;
      world.set(p.wx, p.wy || 0, p.wz);
      labels.set('peak-' + i, {
        html:
          p.name +
          ' <span class="pe">' + Math.round(p.elev) + ' m</span>' +
          (p.borderline ? ' <span class="pb">区界附近</span>' : '') +
          (!p.inBeijing ? ' <span class="pb">市界外 ' + Math.round(p.distanceToCityM) + ' m</span>' : ''),
        cls: 'lbl-peak',
        world,
        priority: Math.max(12, 26 - Math.floor(rank / 20)),
        group: 'peak',
        maxDist,
      });
    }
  }

  // 标注条数上限（按高程排名截断）。limit=0 只保留小点。
  function setLabelLimit(n) {
    const k = Math.max(0, Math.min(list.length, Math.round(Number(n) || 0)));
    if (k === labelLimit) return;
    labelLimit = k;
    labelled = list.slice(0, k);
    syncLabels();
  }

  function setVisible(v) {
    enabled = !!v;
    group.visible = enabled;
    syncLabels();
  }

  // 小点亮度随日照变化：夜间压暗，避免暗地形上白点像噪点（标注文字不受影响，保持可读）
  function setLight(level) {
    const k = Math.min(Math.max(level, 0), 1);
    mat.color.copy(baseColor).multiplyScalar(0.4 + 0.6 * k);
    mat.opacity = 0.5 + 0.5 * k;
  }

  // 云海：隐藏低于云顶的山峰（露出云面的山体保留标注）
  function setHideBelow(altM) {
    const v = altM == null ? null : Number(altM);
    if (v === hideBelow) return;
    hideBelow = v;
    rebuild(exag, {});
  }

  // 性能降级：只关标注，保留小点
  function setLabelsEnabled(v) {
    labelsOn = !!v;
    syncLabels();
  }

  function stats() {
    return {
      total: list.length,
      labelled: labelled.length,
      inBeijing: list.filter((p) => p.inBeijing).length,
      borderline: list.filter((p) => p.borderline).length,
      outsideNear: list.filter((p) => !p.inBeijing).length,
      top: list.slice(0, 5).map((p) => ({ name: p.name, elev: p.elev, district: p.district, inBeijing: p.inBeijing, borderline: p.borderline })),
    };
  }

  return {
    group,
    list,
    rebuild,
    setVisible,
    setLabelLimit,
    setLabelsEnabled,
    setLight,
    setHideBelow,
    stats,
    get enabled() { return enabled; },
    get labelsOn() { return labelsOn; },
  };
}
