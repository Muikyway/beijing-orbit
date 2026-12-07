// 线路数据：OSM 关系几何（lon/lat → UTM）+ M0 的 DEM 实算分析（routes_analysis.json）。
//
// 约定（务必保持）：
//  1. 界面展示的里程 / 爬升 / 最高海拔一律取自 routes_analysis.json，本模块不重新计算，
//     避免出现「页面上第二个数字」。本模块只做几何投影、分段整理、端点连通与主链判定。
//  2. 几何按 chain（关系串联后的连续段）保留原始顺序，chain_index 与 routes_analysis.json
//     的 chain_detail 一一对应，不重排、不合并。
//  3. 主链为「自动判定：最长链」，属可复核的机械规则；人工复核结论以 analysis 字段为准，
//     本模块不会据此改动任何数字。
import { toUtm } from '../geo/projection.js';

const R_EARTH = 6371008.8;
const RAD = Math.PI / 180;

// 与 scripts/analyze.py 相同的球面大圆距离（米），用于累计里程与端点连通判定
export function haversineM(a, b) {
  const dLat = (b[1] - a[1]) * RAD;
  const dLon = (b[0] - a[0]) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(s));
}

async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

// 沿线加密：保证相邻点间距不超过 maxSegM，避免长弦切穿地形。
// 累计里程在原折线上线性插值，总长与原始 chain 完全一致（不改变任何对外数字）。
function densify(coords, pts, maxSegM) {
  const outPts = [pts[0]];
  const outCum = [0];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const segM = haversineM(coords[i - 1], coords[i]);
    const n = Math.max(1, Math.ceil(segM / maxSegM));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      outPts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      outCum.push(acc + segM * t);
    }
    acc += segM;
  }
  return { pts: outPts, cum: outCum };
}

// 端点连通：容差内视为同一条线路的连续段（OSM 关系的 way 之间常有米级缝隙）
function connectChains(chains, coords, tolM) {
  const n = chains.length;
  const parent = chains.map((_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  for (let i = 0; i < n; i++) {
    const ai = [coords[i][0], coords[i][coords[i].length - 1]];
    for (let j = i + 1; j < n; j++) {
      const aj = [coords[j][0], coords[j][coords[j].length - 1]];
      let near = Infinity;
      for (const p of ai) for (const q of aj) near = Math.min(near, haversineM(p, q));
      if (near <= tolM) union(i, j);
    }
  }
  return { find, groups: chains.map((_, i) => find(i)) };
}

function buildRoute(analysis, gj, { maxSegM, connectTolM }) {
  const p = gj.properties || {};
  const geom = gj.geometry;
  const coords = geom.type === 'LineString' ? [geom.coordinates] : geom.coordinates;
  const details = new Map((analysis.chain_detail || []).map((d) => [d.chain_index, d]));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const chains = coords.map((line, index) => {
    const rawUtm = line.map(([lon, lat]) => toUtm(lon, lat));
    for (const [x, y] of rawUtm) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const { pts, cum } = densify(line, rawUtm, maxSegM);
    const detail = details.get(index) || null;
    return {
      index,
      pts, // UTM 米 [[x, y], ...]（已加密）
      cum, // 累计里程（米），与 pts 一一对应
      lengthKm: cum[cum.length - 1] / 1000,
      nodeCount: line.length,
      detail, // routes_analysis.json 的 chain_detail 原样挂载
    };
  });

  // 主链 = 最长链（机械规则，可复核）
  let mainIndex = 0;
  for (const c of chains) {
    const cur = c.detail?.length_km ?? c.lengthKm;
    const best = chains[mainIndex].detail?.length_km ?? chains[mainIndex].lengthKm;
    if (cur > best) mainIndex = c.index;
  }
  const { find, groups } = connectChains(chains, coords, connectTolM);
  const mainGroup = find(mainIndex);
  for (const c of chains) {
    c.role = c.index === mainIndex ? 'main' : find(c.index) === mainGroup ? 'link' : 'detached';
    c.component = groups[c.index];
  }

  const components = [];
  for (const c of chains) {
    let comp = components.find((g) => g.id === c.component);
    if (!comp) {
      comp = { id: c.component, chains: [] };
      components.push(comp);
    }
    comp.chains.push(c.index);
  }

  const byDistrict = analysis.length_by_district_km || {};
  return {
    id: analysis.osm_relation_id,
    name: analysis.name || p.name || `relation ${analysis.osm_relation_id}`,
    sourceUrl: p.source_url || null,
    license: p.license || 'ODbL 1.0 - (c) OpenStreetMap contributors',
    osmVersion: p.osm_version ?? null,
    osmLastModified: p.osm_last_modified ?? null,
    retrievedAt: p.retrieved_at ?? null,
    wayNames: p.way_names || [],
    bboxLl: p.bbox || null,
    bboxUtm: [minX, minY, maxX, maxY],
    analysis, // 界面数字的唯一来源
    chains,
    mainIndex,
    components,
    // 供区面板使用：境内里程与经过的 chain（均取自分析结果）
    districtNames: Object.keys(byDistrict),
    lengthInDistrict(name) {
      return byDistrict[name] ?? 0;
    },
    chainsInDistrict(name) {
      return chains.filter((c) => c.detail?.length_by_district_m?.[name] > 0);
    },
  };
}

export async function loadRoutes(base = './data/', { maxSegM = 40, connectTolM = 50 } = {}) {
  const analysis = await fetchJson(`${base}routes_analysis.json`);
  if (!Array.isArray(analysis)) throw new Error('routes_analysis.json 结构异常（应为数组）');
  const list = [];
  for (const a of analysis) {
    // stage_web_assets.mjs 把 relation_<id>.geojson 复制为 route_<id>.geojson
    const gj = await fetchJson(`${base}route_${a.osm_relation_id}.geojson`);
    list.push(buildRoute(a, gj, { maxSegM, connectTolM }));
  }
  list.sort((x, y) => (y.analysis.total_length_km ?? 0) - (x.analysis.total_length_km ?? 0));
  return {
    list,
    byId: new Map(list.map((r) => [r.id, r])),
    maxSegM,
    connectTolM,
  };
}
