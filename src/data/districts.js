// 区界数据：OSM 矢量多边形（描边与面积）+ M0 统计（高程/山峰）。
// 归属判定一律走 mask 栅格（见 terrain/pick 说明），矢量只用于描边和面积。
import { toUtm } from '../geo/projection.js';

export async function loadDistricts(base = './data/') {
  const [gj, stats] = await Promise.all([
    fetch(`${base}beijing_districts.geojson`).then((r) => {
      if (!r.ok) throw new Error(`区界文件读取失败 HTTP ${r.status}`);
      return r.json();
    }),
    fetch(`${base}city_stats.json`).then((r) => {
      if (!r.ok) throw new Error(`城市统计读取失败 HTTP ${r.status}`);
      return r.json();
    }),
  ]);

  const list = gj.features.map((f) => {
    const p = f.properties;
    const st = stats.districts[p.name];
    if (!st) throw new Error(`区统计缺少：${p.name}`);
    // Polygon → [polygon]，MultiPolygon → [polygon, ...]；每个 polygon 取外环
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const rings = polys.map((poly) => poly[0]);
    const ringsUtm = rings.map((ring) => ring.map(([lon, lat]) => toUtm(lon, lat)));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const ring of ringsUtm) {
      for (const [x, y] of ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return {
      index: st.index,
      name: p.name,
      nameEn: p.name_en,
      adcode: p.adcode,
      osmRelationId: p.osm_relation_id,
      sourceUrl: p.source_url,
      license: p.license,
      rings: ringsUtm,
      bbox: [minX, minY, maxX, maxY],
      stats: st,
    };
  });
  list.sort((a, b) => a.index - b.index);
  return { list, totals: stats.totals, generatedAt: stats.generated_at, grid: stats.grid };
}
