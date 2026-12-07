// 射线拾取：在地形包围盒内步进，找到射线与地形表面的交点。
export function pickTerrain({ ray, extents, elevAtUv, exag, scale }) {
  const { x0, x1, zN, zS } = extents;
  const o = ray.origin;
  const d = ray.direction;
  const yMax = extents.maxElev * exag * scale + 0.5;
  const yMin = extents.minElev * exag * scale - 0.5;

  // 与包围盒求交，限定步进区间
  let t0 = 0;
  let t1 = 2000;
  const slabs = [
    [o.x, d.x, x0, x1],
    [o.y, d.y, yMin, yMax],
    [o.z, d.z, zN, zS],
  ];
  for (const [oo, dd, lo, hi] of slabs) {
    if (Math.abs(dd) < 1e-9) {
      if (oo < lo || oo > hi) return null;
      continue;
    }
    let ta = (lo - oo) / dd;
    let tb = (hi - oo) / dd;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }

  const surfaceY = (x, z) => {
    const u = (x - x0) / (x1 - x0);
    const v = (z - zN) / (zS - zN);
    return elevAtUv(u, v) * exag * scale;
  };

  const step = 0.25;
  let prev = t0;
  for (let t = t0; t <= t1 + step; t += step) {
    const x = o.x + d.x * t;
    const y = o.y + d.y * t;
    const z = o.z + d.z * t;
    if (y <= surfaceY(x, z)) {
      let lo = prev;
      let hi = t;
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2;
        const mx = o.x + d.x * mid;
        const my = o.y + d.y * mid;
        const mz = o.z + d.z * mid;
        if (my <= surfaceY(mx, mz)) hi = mid;
        else lo = mid;
      }
      const xh = o.x + d.x * hi;
      const zh = o.z + d.z * hi;
      const u = (xh - x0) / (x1 - x0);
      const v = (zh - zN) / (zS - zN);
      return { x: xh, z: zh, u, v, elev: elevAtUv(u, v) };
    }
    prev = t;
  }
  return null;
}

// 坡度（度）：CPU 高度图中心差分。基线固定 120 m，x/y 方向分别按实际跨度换算成 uv。
export function slopeDeg(elevAtUv, u, v, extents) {
  const base = 120; // 米
  const widthKm = extents.x1 - extents.x0;
  const depthKm = extents.zS - extents.zN;
  const du = base / (widthKm * 1000);
  const dv = base / (depthKm * 1000);
  const gx = (elevAtUv(u + du, v) - elevAtUv(u - du, v)) / (2 * base);
  const gz = (elevAtUv(u, v + dv) - elevAtUv(u, v - dv)) / (2 * base);
  return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
}
