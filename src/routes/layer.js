// 线路图层：贴地折线（Line2 像素线宽）、起终点与里程桩、拾取、高亮、剖面与自检。
//
// 贴地：顶点高程取自 terrain/surface.js 的「网格表面取高」，与 GPU 渲染的地形三角形完全一致，
//       再加 routeLift 抬升 + polygonOffset 深度偏移，避免 z-fighting 与穿地。
// 数字：里程 / 爬升 / 最高海拔一律来自 routes_analysis.json（见 data/routes.js），本模块不重算。
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

function makeDotTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  g.beginPath();
  g.arc(32, 32, 26, 0, Math.PI * 2);
  g.fillStyle = '#ffffff';
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = 'rgba(18,22,28,0.9)';
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function distPointSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.min(Math.max(t, 0), 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

export function buildRouteLayer({ routes, cfg, grid, resolution, labels, field }) {
  const S = cfg.worldScale;
  const widthM = grid.bounds[2] - grid.bounds[0];
  const heightM = grid.bounds[3] - grid.bounds[1];

  const group = new THREE.Group();
  group.name = 'routes';
  const dotTex = makeDotTexture();
  const items = [];
  let surface = null;
  let exag = cfg.defaultExag;
  let clip = null;
  const state = { routeId: 0, chainIndex: -1, hoverRouteId: 0, hoverChainIndex: -1 };

  const toPoint = ([x, y], cum) => ({
    x: x * S,
    z: -y * S,
    u: (x - grid.bounds[0]) / widthM, // u 自西向东
    v: (grid.bounds[3] - y) / heightM, // v 自北向南（第 0 行 = 最北）
    cum,
  });

  for (const route of routes) {
    for (const chain of route.chains) {
      const pts = chain.pts.map((p, i) => toPoint(p, chain.cum[i]));
      const geometry = new LineSegmentsGeometry();
      const material = new LineMaterial({
        color: new THREE.Color(cfg.routeColor),
        linewidth: cfg.routeWidth,
        transparent: true,
        opacity: 0.92,
        depthTest: true,
      });
      material.resolution.copy(resolution);
      material.polygonOffset = true;
      material.polygonOffsetFactor = -6;
      material.polygonOffsetUnits = -6;
      const line = new LineSegments2(geometry, material);
      line.frustumCulled = false;
      line.visible = false;
      group.add(line);
      items.push({ route, chain, pts, geometry, material, line, runs: [], positions: [] });
    }
  }

  // 起终点与里程桩：屏幕恒定像素大小的点（不随距离缩放）
  function makeMarker(color, size) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    const mat = new THREE.PointsMaterial({
      color: new THREE.Color(color),
      size,
      sizeAttenuation: false,
      map: dotTex,
      alphaTest: 0.35,
      transparent: true,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.visible = false;
    group.add(points);
    return { points, geo, mat, world: new THREE.Vector3(), visible: false };
  }

  const markers = routes.map((route) => {
    const main = items.find((it) => it.route === route && it.chain.index === route.mainIndex);
    return {
      route,
      main,
      start: makeMarker(cfg.routeStartColor, 12),
      end: makeMarker(cfg.routeEndColor, 12),
      posts: makeMarker(cfg.routePostColor, 6),
      postWorld: [],
    };
  });

  function setMarkerPositions(marker, arr) {
    const count = arr.length / 3;
    if (!count) {
      marker.points.visible = false;
      marker.visible = false;
      return;
    }
    // 原地更新顶点缓冲，避免每次重建都新建 GL buffer
    let attr = marker.geo.getAttribute('position');
    if (!attr || attr.count < count) {
      attr = new THREE.BufferAttribute(new Float32Array(Math.max(count, 16) * 3), 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      marker.geo.setAttribute('position', attr);
    }
    attr.array.set(arr);
    attr.needsUpdate = true;
    marker.geo.setDrawRange(0, count);
    marker.points.visible = true;
    marker.visible = true;
  }

  function splitRuns(pts) {
    if (!clip) return pts.length ? [pts] : [];
    const runs = [];
    let cur = null;
    for (const p of pts) {
      if (clip(p.u, p.v)) {
        if (!cur) {
          cur = [];
          runs.push(cur);
        }
        cur.push(p);
      } else {
        cur = null;
      }
    }
    return runs.filter((r) => r.length >= 2);
  }

  // 沿折线取指定累计里程处的点（供里程桩与剖面使用）
  function pointAtCum(pts, d) {
    if (d <= pts[0].cum) return pts[0];
    const last = pts[pts.length - 1];
    if (d >= last.cum) return last;
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].cum <= d) lo = mid;
      else hi = mid;
    }
    const a = pts[lo];
    const b = pts[hi];
    const span = b.cum - a.cum;
    const t = span > 0 ? (d - a.cum) / span : 0;
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      u: a.u + (b.u - a.u) * t,
      v: a.v + (b.v - a.v) * t,
      cum: d,
    };
  }

  // 抬升量按「高程米」定义并随垂直夸张缩放：折线在三角形折痕处的弦垂（≈1.6 m 高程）
  // 始终小于抬升量，任何夸张倍数下线都不会穿进地形。
  // cfg.routeLift 是世界单位（km），换算成高程米需除以 S。
  const liftElevM = cfg.routeLift / S;
  function liftWorld() {
    return liftElevM * exag * S;
  }

  function yAt(p) {
    return surface(p.x, p.z) * exag * S + liftWorld();
  }

  // 真实高程（高度图原始值，双线性）：剖面用；没有 field 时退回网格表面
  function fieldAt(x, z) {
    if (!field) return surface(x, z);
    const u = (x / S - grid.bounds[0]) / widthM;
    const v = (grid.bounds[3] - -z / S) / heightM;
    return field(u, v);
  }

  function rebuild(exagValue, { surface: s, clip: c } = {}) {
    if (s) surface = s;
    if (c !== undefined) clip = c;
    exag = exagValue;

    for (const item of items) {
      const runs = splitRuns(item.pts);
      item.runs = runs;
      item.positions = [];
      let segCount = 0;
      for (const r of runs) segCount += r.length - 1;
      if (!segCount) {
        item.line.visible = false;
        continue;
      }
      const arr = new Float32Array(segCount * 6);
      let k = 0;
      for (const run of runs) {
        const pos = new Float32Array(run.length * 3);
        for (let i = 0; i < run.length; i++) {
          const p = run[i];
          const y = yAt(p);
          pos[i * 3] = p.x;
          pos[i * 3 + 1] = y;
          pos[i * 3 + 2] = p.z;
          if (i > 0) {
            const q = run[i - 1];
            arr[k++] = q.x;
            arr[k++] = pos[(i - 1) * 3 + 1];
            arr[k++] = q.z;
            arr[k++] = p.x;
            arr[k++] = y;
            arr[k++] = p.z;
          }
        }
        item.positions.push(pos);
      }
      item.geometry.dispose(); // 释放上一次的实例缓冲，避免反复重建时堆积 GL buffer
      item.geometry.setPositions(arr);
      item.line.computeLineDistances(); // 必须在 setPositions 之后调用
      item.line.visible = true;
    }

    // 起终点与里程桩（只标主链；被裁掉的一端不标）
    for (const m of markers) {
      const runs = m.main.runs;
      const total = m.main.chain.cum[m.main.chain.cum.length - 1];
      let startArr = [];
      let endArr = [];
      const postArr = [];
      m.postWorld = [];
      if (runs.length) {
        const first = runs[0][0];
        const lastRun = runs[runs.length - 1];
        const lastPt = lastRun[lastRun.length - 1];
        if (first.cum <= 1) {
          startArr = [first.x, yAt(first), first.z];
          m.start.world.set(first.x, yAt(first), first.z);
        }
        if (lastPt.cum >= total - 1) {
          endArr = [lastPt.x, yAt(lastPt), lastPt.z];
          m.end.world.set(lastPt.x, yAt(lastPt), lastPt.z);
        }
        // 里程桩间隔：主线过短时自动折半，保证至少能标出 2 个桩
        let everyKm = cfg.routePostEveryKm;
        while (total / 1000 / everyKm < 2 && everyKm > 0.1) everyKm /= 2;
        const every = everyKm * 1000;
        for (const run of runs) {
          const d0 = run[0].cum;
          const d1 = run[run.length - 1].cum;
          for (let d = Math.ceil(d0 / every) * every; d <= d1; d += every) {
            if (d <= 0) continue;
            const p = pointAtCum(run, d);
            const y = yAt(p);
            postArr.push(p.x, y, p.z);
            m.postWorld.push({ km: Number((d / 1000).toFixed(2)), world: new THREE.Vector3(p.x, y, p.z) });
          }
        }
      }
      setMarkerPositions(m.start, startArr);
      setMarkerPositions(m.end, endArr);
      setMarkerPositions(m.posts, postArr);
    }

    syncLabels();
    applyHighlight();
  }

  function syncLabels() {
    if (!labels) return;
    labels.clear('route');
    for (const m of markers) {
      const dim = state.routeId && state.routeId !== m.route.id;
      if (dim) continue; // 未选中的线路不挂标注，避免遮挡
      if (m.start.visible) {
        labels.set(`route-${m.route.id}-start`, {
          html: '起',
          cls: 'lbl-start',
          world: m.start.world,
          priority: 30,
          group: 'route',
          maxDist: cfg.routeLabelMaxDist * 4,
        });
      }
      if (m.end.visible) {
        labels.set(`route-${m.route.id}-end`, {
          html: '终',
          cls: 'lbl-end',
          world: m.end.world,
          priority: 30,
          group: 'route',
          maxDist: cfg.routeLabelMaxDist * 4,
        });
      }
      for (const post of m.postWorld) {
        labels.set(`route-${m.route.id}-km-${post.km}`, {
          html: `${post.km} km`,
          cls: 'lbl-km',
          world: post.world,
          priority: 10,
          group: 'route',
          maxDist: cfg.routeLabelMaxDist,
        });
      }
    }
  }

  function applyHighlight() {
    for (const item of items) {
      const isSel = state.routeId && item.route.id === state.routeId;
      const isHov = state.hoverRouteId === item.route.id && state.hoverChainIndex === item.chain.index;
      let color = cfg.routeColor;
      let width = cfg.routeWidth;
      let opacity = 0.92;
      if (state.routeId) {
        if (isSel) {
          if (state.chainIndex >= 0) {
            if (item.chain.index === state.chainIndex) width = cfg.routeWidth * 1.7;
            else opacity = 0.45;
          } else if (item.chain.role === 'main') {
            width = cfg.routeWidth * 1.5;
          } else {
            opacity = 0.75;
          }
        } else {
          color = cfg.routeDimColor;
          opacity = 0.35;
          width = cfg.routeWidth * 0.8;
        }
      }
      if (isHov) {
        color = cfg.routeHoverColor;
        width = Math.max(width, cfg.routeWidth * 1.6);
        opacity = 1;
      }
      item.material.color.set(color);
      item.material.linewidth = width;
      item.material.opacity = opacity;
    }
    for (const m of markers) {
      const dim = state.routeId && state.routeId !== m.route.id;
      for (const mk of [m.start, m.end, m.posts]) mk.mat.opacity = dim ? 0.3 : 1;
    }
  }

  function highlight({ routeId = 0, chainIndex = -1, hoverRouteId = 0, hoverChainIndex = -1 } = {}) {
    state.routeId = routeId;
    state.chainIndex = chainIndex;
    state.hoverRouteId = hoverRouteId;
    state.hoverChainIndex = hoverChainIndex;
    syncLabels();
    applyHighlight();
  }

  const tmp = new THREE.Vector3();
  // 屏幕空间拾取：返回容差内最近的线路点
  function pick(clientX, clientY, camera, rect, tolPx = cfg.routePickPx) {
    let best = null;
    for (const item of items) {
      if (!item.line.visible) continue;
      for (let r = 0; r < item.positions.length; r++) {
        const pos = item.positions[r];
        const run = item.runs[r];
        const n = run.length;
        let prev = null;
        for (let i = 0; i < n; i++) {
          tmp.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).project(camera);
          const behind = tmp.z > 1 || tmp.z < -1;
          const sx = rect.left + (tmp.x * 0.5 + 0.5) * rect.width;
          const sy = rect.top + (-tmp.y * 0.5 + 0.5) * rect.height;
          if (prev && !prev.behind && !behind) {
            const d = distPointSeg(clientX, clientY, prev.sx, prev.sy, sx, sy);
            if (d <= tolPx && (!best || d < best.px)) {
              const span = run[i].cum - run[i - 1].cum;
              const len = Math.hypot(sx - prev.sx, sy - prev.sy);
              const t = len > 0 ? Math.min(Math.max(Math.hypot(clientX - prev.sx, clientY - prev.sy) / len, 0), 1) : 0;
              best = {
                route: item.route,
                chain: item.chain,
                px: d,
                cumM: run[i - 1].cum + span * t,
                world: new THREE.Vector3(
                  pos[(i - 1) * 3] + (pos[i * 3] - pos[(i - 1) * 3]) * t,
                  pos[(i - 1) * 3 + 1] + (pos[i * 3 + 1] - pos[(i - 1) * 3 + 1]) * t,
                  pos[(i - 1) * 3 + 2] + (pos[i * 3 + 2] - pos[(i - 1) * 3 + 2]) * t,
                ),
              };
            }
          }
          prev = { sx, sy, behind };
        }
      }
    }
    return best;
  }

  // 海拔剖面（M4）：按固定步长沿 chain 采样。高程取高度图原始值（贴近 DEM），
  // 与渲染用的平滑网格表面不同——后者在 1–2 km 的短线上会把山脊削平（实测差 80 m 以上）。
  function getProfile(routeId, chainIndex, { stepM = 30 } = {}) {
    const item = items.find((it) => it.route.id === routeId && it.chain.index === chainIndex);
    if (!item || !surface) return null;
    const total = item.chain.cum[item.chain.cum.length - 1];
    const n = Math.max(1, Math.round(total / stepM));
    const out = [];
    for (let k = 0; k <= n; k++) {
      const d = (total * k) / n;
      const p = pointAtCum(item.pts, d);
      out.push({
        km: d / 1000,
        elev: fieldAt(p.x, p.z), // 真实高程（高度图原始值）
        elevSurface: surface(p.x, p.z), // 渲染网格表面高程（3D 游标落点用）
        x: p.x,
        z: p.z,
        inside: clip ? clip(p.u, p.v) : true,
      });
    }
    return out;
  }

  // 沿折线取累计里程 d 处的世界坐标（含抬升），供卡片锚点与 3D 游标使用
  function worldAtCum(routeId, chainIndex, d) {
    const item = items.find((it) => it.route.id === routeId && it.chain.index === chainIndex);
    if (!item || !surface) return null;
    const p = pointAtCum(item.pts, d);
    return {
      x: p.x,
      y: yAt(p),
      z: p.z,
      u: p.u,
      v: p.v,
      cum: p.cum,
      elev: surface(p.x, p.z), // 渲染网格表面高程
      elevField: fieldAt(p.x, p.z), // 真实高程（与剖面同源）
      inside: clip ? clip(p.u, p.v) : true,
    };
  }

  // 线路在屏幕上的采样点（客户区像素）：供卡片避让线路主体，也供自动化验收核对
  function screenPoints(camera, rect, { routeId = 0, chainIndex = -1, maxSamples = 240 } = {}) {
    const mine = items.filter(
      (it) => (!routeId || it.route.id === routeId) && (chainIndex < 0 || it.chain.index === chainIndex),
    );
    let total = 0;
    for (const it of mine) for (const pos of it.positions) total += pos.length / 3;
    const stride = Math.max(1, Math.ceil(total / Math.max(maxSamples, 1)));
    const out = [];
    for (const it of mine) {
      for (const pos of it.positions) {
        const n = pos.length / 3;
        for (let i = 0; i < n; i += stride) {
          tmp.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).project(camera);
          if (tmp.z > 1 || tmp.z < -1) continue;
          out.push({
            x: rect.left + (tmp.x * 0.5 + 0.5) * rect.width,
            y: rect.top + (-tmp.y * 0.5 + 0.5) * rect.height,
          });
        }
      }
    }
    return out;
  }

  // 贴合度自检：
  //  · 顶点：折线顶点（去掉抬升）必须落在网格表面上 → 证明取高与 GPU 网格一致；
  //  · 段内：按渲染后的高度（含抬升）逐段取样，线不得低于表面（穿地），也不得高出过多（悬空）。
  function selfCheck() {
    let points = 0;
    let samples = 0;
    let maxEndpointErrM = 0;
    let maxBurialM = 0;
    let maxFloatM = 0;
    let minClearanceM = Infinity;
    const k = exag * S;
    const lift = liftWorld();
    for (const item of items) {
      if (!item.line.visible) continue;
      for (let r = 0; r < item.runs.length; r++) {
        const run = item.runs[r];
        const pos = item.positions[r];
        if (run.length < 2) continue;
        for (let i = 0; i < run.length; i++) {
          const yLifted = pos[i * 3 + 1];
          const ySurf = surface(run[i].x, run[i].z) * k;
          maxEndpointErrM = Math.max(maxEndpointErrM, Math.abs(yLifted - lift - ySurf) / k);
          points++;
          if (i === 0) continue;
          const ax = pos[(i - 1) * 3];
          const ay = pos[(i - 1) * 3 + 1];
          const az = pos[(i - 1) * 3 + 2];
          const bx = pos[i * 3];
          const by = yLifted;
          const bz = pos[i * 3 + 2];
          for (let s = 1; s < 5; s++) {
            const t = s / 5;
            const x = ax + (bx - ax) * t;
            const z = az + (bz - az) * t;
            const lineY = ay + (by - ay) * t;
            const surfY = surface(x, z) * k;
            const diffM = (lineY - surfY) / k; // 换算回高程米；>0 表示线在地面之上
            if (diffM < 0) maxBurialM = Math.max(maxBurialM, -diffM);
            else maxFloatM = Math.max(maxFloatM, diffM);
            minClearanceM = Math.min(minClearanceM, diffM);
            samples++;
          }
        }
      }
    }
    return {
      points,
      samples,
      maxEndpointErrM,
      maxBurialM,
      maxFloatM,
      minClearanceM: Number.isFinite(minClearanceM) ? minClearanceM : null,
      liftM: liftElevM,
      exag,
    };
  }

  // 任意裁剪条件下的里程（米 → km），用于核对「按 mask 裁剪」与 routes_analysis.json 的口径差异
  function lengthUnderClip(fn) {
    return routes.map((route) => {
      let m = 0;
      for (const item of items) {
        if (item.route !== route) continue;
        const pts = item.pts;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const span = b.cum - a.cum;
          for (let s = 0; s < 4; s++) {
            const t = (s + 0.5) / 4;
            if (fn(a.u + (b.u - a.u) * t, a.v + (b.v - a.v) * t)) m += span / 4;
          }
        }
      }
      return { id: route.id, name: route.name, km: m / 1000 };
    });
  }

  function stats() {
    return routes.map((route) => {
      const mine = items.filter((it) => it.route === route);
      const roles = { main: 0, link: 0, detached: 0 };
      for (const c of route.chains) roles[c.role]++;
      const marker = markers.find((m) => m.route === route);
      // 当前可见（未被裁剪）的里程：按 run 的首尾累计里程求和
      let visibleKm = 0;
      for (const it of mine) {
        for (const run of it.runs) {
          if (run.length >= 2) visibleKm += (run[run.length - 1].cum - run[0].cum) / 1000;
        }
      }
      return {
        id: route.id,
        name: route.name,
        chains: route.chains.length,
        roles,
        mainIndex: route.mainIndex,
        visibleChains: mine.filter((it) => it.line.visible).length,
        runs: mine.reduce((n, it) => n + it.runs.length, 0),
        points: mine.reduce((n, it) => n + it.pts.length, 0),
        visibleKm,
        computedKm: mine.reduce((n, it) => n + it.chain.lengthKm, 0),
        jsonKm: route.analysis.total_length_km,
        markers: marker
          ? { start: marker.start.visible, end: marker.end.visible, posts: marker.postWorld.length }
          : null,
      };
    });
  }

  function setResolution(w, h) {
    for (const item of items) item.material.resolution.set(w, h);
  }

  function setVisible(v) {
    group.visible = !!v;
  }

  function dispose() {
    for (const item of items) {
      item.geometry.dispose();
      item.material.dispose();
    }
    for (const m of markers) {
      for (const mk of [m.start, m.end, m.posts]) {
        mk.geo.dispose();
        mk.mat.dispose();
      }
    }
    dotTex.dispose();
  }

  return {
    group,
    items,
    markers,
    rebuild,
    highlight,
    pick,
    getProfile,
    worldAtCum,
    screenPoints,
    selfCheck,
    lengthUnderClip,
    stats,
    setResolution,
    setVisible,
    dispose,
    get state() {
      return { ...state };
    },
    get exag() {
      return exag;
    },
  };
}
