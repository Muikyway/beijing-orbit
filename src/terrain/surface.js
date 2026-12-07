// CPU 侧复现 GPU 地形表面：与 terrain.js / isolate.js 的网格逐三角形一致。
//
// 为什么需要它：地形网格在顶点着色器里按高度图位移，再由光栅化在三角形内线性插值；
// 线路若直接用「原始高程场」取高，在 1024 段网格（≈205 m 一格）与 4096 高度图（≈51 m 一格）
// 之间会产生十几米的偏差，夸张 3× 后足以让线埋进地里或浮在空中。
// 这里按同样的顶点高程 + 同样的三角剖分（a,c,b / b,c,d）取高，线路、里程桩、剖面共用。
//
// 约定（见 README §14.1）：世界 1 单位 = 1 km；x 向东、z 向南；全局 uv 的 v 自北向南，
// 纹理第 0 行 = 最北。
export function makeGpuElevSampler(hm) {
  const { data, size } = hm;
  const last = size - 1;
  const clampi = (i) => (i < 0 ? 0 : i > last ? last : i);
  // 与着色器 elevBilinear 完全一致：st = uv*size - 0.5，采样落在纹素中心，边缘按 ClampToEdge
  return function gpuElevAtUv(u, v) {
    const sx = Math.min(Math.max(u, 0), 1) * size - 0.5;
    const sy = Math.min(Math.max(v, 0), 1) * size - 0.5;
    const ix = Math.floor(sx);
    const iy = Math.floor(sy);
    const fx = sx - ix;
    const fy = sy - iy;
    const x0 = clampi(ix);
    const x1 = clampi(ix + 1);
    const y0 = clampi(iy);
    const y1 = clampi(iy + 1);
    const a = data[y0 * size + x0];
    const b = data[y0 * size + x1];
    const c = data[y1 * size + x0];
    const d = data[y1 * size + x1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
}

// 网格表面取高（米，未乘垂直夸张）。
// 参数与 terrain.js / isolate.js 的网格一一对应：
//   x0,x1,zN,zS：网格覆盖的世界范围；nx,nz：网格分段数。
export function makeSurfaceSampler({ grid, hm, scale, x0, x1, zN, zS, nx, nz }) {
  const gpu = makeGpuElevSampler(hm);
  const widthM = grid.bounds[2] - grid.bounds[0];
  const heightM = grid.bounds[3] - grid.bounds[1];
  const gx0 = grid.bounds[0] * scale;
  const gNorth = grid.bounds[3];
  // 世界坐标 → 全局 uv（与 isolate.js 的 uv 属性、outline.js 的 v 同一算法）
  const globalU = (x) => (x - gx0) / (widthM * scale);
  const globalV = (z) => (gNorth - -z / scale) / heightM;

  const cache = new Map();
  const vert = (i, j) => {
    const key = j * (nx + 2) + i;
    let e = cache.get(key);
    if (e === undefined) {
      const lx = x0 + (x1 - x0) * (i / nx);
      const lz = zN + (zS - zN) * (j / nz);
      e = gpu(globalU(lx), globalV(lz));
      cache.set(key, e);
    }
    return e;
  };

  return function surfaceElev(x, z) {
    let fu = ((x - x0) / (x1 - x0)) * nx;
    let fv = ((z - zN) / (zS - zN)) * nz;
    fu = Math.min(Math.max(fu, 0), nx);
    fv = Math.min(Math.max(fv, 0), nz);
    const i = Math.min(Math.floor(fu), nx - 1);
    const j = Math.min(Math.floor(fv), nz - 1);
    const fx = fu - i;
    const fy = fv - j;
    const a = vert(i, j);
    const b = vert(i + 1, j);
    const c = vert(i, j + 1);
    const d = vert(i + 1, j + 1);
    // 索引顺序与 terrain.js 一致：三角形 (a,c,b) 覆盖 fx+fy<=1，(b,c,d) 覆盖 fx+fy>=1
    return fx + fy <= 1
      ? a + (b - a) * fx + (c - a) * fy
      : d + (c - d) * (1 - fx) + (b - d) * (1 - fy);
  };
}
