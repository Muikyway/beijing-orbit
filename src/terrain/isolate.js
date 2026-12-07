// 分区抽离：把单个区从全市里"摘出来"，做成独立沙盘。
// 归属来自 mask 栅格（唯一），断面墙沿 OSM 矢量外环。
import * as THREE from 'three';
import { buildWallGeometry, createWallMaterial } from './terrain.js';

export function buildIsolate({ district, cfg, grid, elevAtUv, maskAtUv, terrainMaterial, uniforms }) {
  const S = cfg.worldScale;
  const widthM = grid.bounds[2] - grid.bounds[0];
  const heightM = grid.bounds[3] - grid.bounds[1];
  const [x0m, y0m, x1m, y1m] = district.bbox;
  const x0 = x0m * S;
  const x1 = x1m * S;
  const zN = -y1m * S;
  const zS = -y0m * S;

  const cell = (cfg.isolateCellMetres * S);
  const nx = Math.max(8, Math.min(1200, Math.ceil((x1 - x0) / cell)));
  const nz = Math.max(8, Math.min(1200, Math.ceil((zS - zN) / cell)));

  // 顶点：位置用世界坐标，uv 用全局 uv（着色器按全局高程纹理取样）
  const count = (nx + 1) * (nz + 1);
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let p = 0;
  let q = 0;
  for (let j = 0; j <= nz; j++) {
    const v = j / nz;
    const z = zN + (zS - zN) * v;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const x = x0 + (x1 - x0) * u;
      pos[p++] = x; pos[p++] = 0; pos[p++] = z;
      // 全局 uv：与高度图 / mask 同一坐标系（x 向东，v 自北向南，第 0 行 = 最北）
      uv[q++] = (x - grid.bounds[0] * S) / (widthM * S);
      uv[q++] = (grid.bounds[3] - -z / S) / heightM;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));

  // 只保留归属该区的单元（mask 判定），片元再按 mask 裁剪出精确边界
  const idx = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const u = (i + 0.5) / nx;
      const v = (j + 0.5) / nz;
      const x = x0 + (x1 - x0) * u;
      const z = zN + (zS - zN) * v;
      const gu = (x - grid.bounds[0] * S) / (widthM * S);
      const gv = (grid.bounds[3] - -z / S) / heightM;
      if (maskAtUv(gu, gv) !== district.index) continue;
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + (nx + 1);
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  geo.setIndex(idx);
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, terrainMaterial);
  mesh.frustumCulled = false;

  // 断面墙：沿矢量外环
  const paths = district.rings.map((ring) =>
    ring.map(([x, y]) => {
      const u = (x - grid.bounds[0]) / widthM;
      const v = (grid.bounds[3] - y) / heightM;
      return { x: x * S, z: -y * S, elev: elevAtUv(u, v) };
    }),
  );
  // 断面墙：独立材质，底高按本区最低点定，避免夸张后变成几公里厚的板
  const wallMaterial = createWallMaterial(uniforms);
  const walls = new THREE.Mesh(buildWallGeometry(paths, cfg.wallBottomKm), wallMaterial);
  walls.frustumCulled = false;

  // 底座
  const baseGeo = new THREE.PlaneGeometry(x1 - x0, zS - zN);
  baseGeo.rotateX(-Math.PI / 2);
  const base = new THREE.Mesh(baseGeo, new THREE.MeshBasicMaterial({ color: '#161b22' }));
  base.position.set((x0 + x1) / 2, cfg.wallBottomKm, (zN + zS) / 2);
  base.renderOrder = -1;

  const group = new THREE.Group();
  group.add(mesh, walls, base);

  const center = new THREE.Vector3((x0 + x1) / 2, 0, (zN + zS) / 2);
  const widthKm = x1 - x0;
  const depthKm = zS - zN;

  // 供线路层（M3）使用：网格参数 + 「全局 uv 所在单元是否被保留」的判定。
  // 规则与上面建索引完全一致，线路据此裁剪，避免线段悬在抽离后留下的空洞上方。
  const gx0 = grid.bounds[0] * S;
  const gNorth = grid.bounds[3];
  function cellKeeps(gu, gv) {
    const x = gx0 + gu * widthM * S;
    const z = -(gNorth - gv * heightM) * S;
    const lu = (x - x0) / (x1 - x0);
    const lv = (z - zN) / (zS - zN);
    if (lu < 0 || lu > 1 || lv < 0 || lv > 1) return false;
    const i = Math.min(Math.floor(lu * nx), nx - 1);
    const j = Math.min(Math.floor(lv * nz), nz - 1);
    const cx = x0 + (x1 - x0) * ((i + 0.5) / nx);
    const cz = zN + (zS - zN) * ((j + 0.5) / nz);
    const cu = (cx - gx0) / (widthM * S);
    const cv = (gNorth - -cz / S) / heightM;
    return maskAtUv(cu, cv) === district.index;
  }

  // 断面墙底高：随垂直夸张同步，保证板厚稳定
  function setBottom(exag) {
    const minWorld = district.stats.min_m * exag * cfg.worldScale;
    const bottom = minWorld - 1.0;
    wallMaterial.uniforms.uBottomKm.value = bottom;
    base.position.y = bottom;
  }

  return {
    group,
    mesh,
    walls,
    center,
    widthKm,
    depthKm,
    grid: { x0, x1, zN, zS, nx, nz },
    cellKeeps,
    setBottom,
    dispose() {
      geo.dispose();
      baseGeo.dispose();
      base.material.dispose();
      wallMaterial.dispose();
    },
  };
}
