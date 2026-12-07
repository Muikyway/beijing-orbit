// 水体 mask：用 Canvas 2D 把 water_bodies.geojson 栅格化成一张灰度纹理，供地形着色器做水面材质。
// 约定与高度图 / 区 mask 一致：第 0 行 = 最北，uv 的 v 自北向南（CanvasTexture 设 flipY=false）。
// 相比「几何填充」：零穿地、随地形与抽离自动裁剪、边缘可用线性过滤做抗锯齿。
import * as THREE from 'three';
import { toUtm } from '../geo/projection.js';

export function buildWaterMaskTexture(waters, grid, size = 2048) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#fff';
  const widthM = grid.bounds[2] - grid.bounds[0];
  const heightM = grid.bounds[3] - grid.bounds[1];
  let polygons = 0;
  for (const f of waters || []) {
    const g = f.geometry;
    if (!g) continue;
    const rings = g.type === 'Polygon' ? g.coordinates : g.coordinates[0];
    ctx.beginPath();
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const [x, y] = toUtm(ring[i][0], ring[i][1]);
        const px = ((x - grid.bounds[0]) / widthM) * size;
        const py = ((grid.bounds[3] - y) / heightM) * size;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    }
    ctx.fill('evenodd'); // 内环作为洞
    polygons++;
  }
  // 覆盖率自检：栅格化必须真的画出东西
  const data = ctx.getImageData(0, 0, size, size).data;
  let covered = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] > 127) covered++;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return { tex, polygons, covered, size, coverage: covered / (size * size) };
}
