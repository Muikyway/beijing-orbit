// 山峰数据（OSM natural=peak，缺失高程由 30 m DEM 补齐，见 data/poi/peaks.geojson）。
// 这里只做一件事：按线路折线做「就近检索」，把线路附近的具名山峰找出来供线路卡片展示。
// 检索半径是界面显示规则，不是地理事实——卡片上会写明规则；山峰高程来源（ele_source）原样带出。
import { toUtm } from '../geo/projection.js';

const CELL_M = 500;

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

export async function loadPeaks(base = './data/') {
  const r = await fetch(base + 'peaks.geojson');
  if (!r.ok) throw new Error('peaks.geojson → HTTP ' + r.status);
  const gj = await r.json();
  const list = [];
  for (const f of gj.features || []) {
    const p = f.properties || {};
    if (!p.name || !f.geometry || f.geometry.type !== 'Point') continue;
    const [lon, lat] = f.geometry.coordinates;
    const [x, y] = toUtm(lon, lat);
    list.push({
      name: p.name,
      nameEn: p.name_en || null,
      eleM: p.ele_m ?? null,
      demM: p.dem_elevation_m ?? null,
      eleSource: p.ele_source || '未知',
      district: p.district || null,
      inBeijing: p.in_beijing !== false,
      borderline: !!p.borderline,
      borderDistanceM: p.border_distance_m ?? null,
      adjacentDistricts: p.adjacent_districts || [],
      distanceToCityM: p.distance_to_city_m ?? null,
      x,
      y,
    });
  }

  const index = new Map();
  const key = (cx, cy) => cx + ':' + cy;
  for (const p of list) {
    const k = key(Math.floor(p.x / CELL_M), Math.floor(p.y / CELL_M));
    let bucket = index.get(k);
    if (!bucket) {
      bucket = [];
      index.set(k, bucket);
    }
    bucket.push(p);
  }

  // pts：折线 [[x, y], ...]（UTM 米）。返回到折线距离 ≤ maxDistM 的山峰：
  // 按距离升序；同名山峰（OSM 里常有重复节点）只保留最近的一个。
  function near(pts, maxDistM = 300) {
    if (!pts || pts.length < 2) return [];
    const best = new Map();
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0];
      const ay = pts[i - 1][1];
      const bx = pts[i][0];
      const by = pts[i][1];
      const cx0 = Math.floor((Math.min(ax, bx) - maxDistM) / CELL_M);
      const cx1 = Math.floor((Math.max(ax, bx) + maxDistM) / CELL_M);
      const cy0 = Math.floor((Math.min(ay, by) - maxDistM) / CELL_M);
      const cy1 = Math.floor((Math.max(ay, by) + maxDistM) / CELL_M);
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
          const bucket = index.get(key(cx, cy));
          if (!bucket) continue;
          for (const p of bucket) {
            const d = segDist(p.x, p.y, ax, ay, bx, by);
            if (d > maxDistM) continue;
            const prev = best.get(p);
            if (!prev || d < prev) best.set(p, d);
          }
        }
      }
    }
    const byName = new Map();
    for (const [p, d] of best) {
      const prev = byName.get(p.name);
      if (!prev || d < prev.distM) byName.set(p.name, { peak: p, distM: d });
    }
    return [...byName.values()]
      .sort((a, b) => a.distM - b.distM)
      .map((x) => ({
        name: x.peak.name,
        eleM: x.peak.eleM,
        demM: x.peak.demM,
        eleSource: x.peak.eleSource,
        district: x.peak.district,
        inBeijing: x.peak.inBeijing,
        borderline: x.peak.borderline,
        borderDistanceM: x.peak.borderDistanceM,
        adjacentDistricts: x.peak.adjacentDistricts,
        distanceToCityM: x.peak.distanceToCityM,
        distM: x.distM,
      }));
  }

  return { list, near, count: list.length };
}
