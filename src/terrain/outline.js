// 区界描边：矢量多边形外环，贴地铺在三维地形上。
// 线宽用 Line2 系列（像素宽度），位置按高程贴地，垂直夸张变化时重建。
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

export function buildOutlines({ districts, cfg, grid, elevAtUv, resolution }) {
  const S = cfg.worldScale;
  const widthM = grid.bounds[2] - grid.bounds[0];
  const heightM = grid.bounds[3] - grid.bounds[1];

  const group = new THREE.Group();
  const items = [];

  for (const d of districts) {
    // 展开成带世界坐标与全局 uv 的顶点
    const pts = d.rings.map((ring) =>
      ring.map(([x, y]) => {
        const u = (x - grid.bounds[0]) / widthM;
        // v 自北向南（与高度图 PNG 行序一致：第 0 行 = 最北）
        const v = (grid.bounds[3] - y) / heightM;
        return {
          x: x * S,
          z: -y * S,
          elev: elevAtUv(u, v),
          u,
          v,
        };
      }),
    );
    const segments = [];
    for (const ring of pts) {
      for (let i = 0; i < ring.length - 1; i++) segments.push([ring[i], ring[i + 1]]);
      if (ring.length > 2) segments.push([ring[ring.length - 1], ring[0]]);
    }
    if (!segments.length) continue;

    const geometry = new LineSegmentsGeometry();
    const material = new LineMaterial({
      color: new THREE.Color(cfg.districtPalette[(d.index - 1) % 16]),
      linewidth: cfg.outlineWidth,
      transparent: true,
      opacity: 0.9,
      depthTest: true,
    });
    material.resolution.copy(resolution);
    material.polygonOffset = true;
    material.polygonOffsetFactor = -4;
    material.polygonOffsetUnits = -4;

    const line = new LineSegments2(geometry, material);
    line.frustumCulled = false;
    group.add(line);

    items.push({ district: d, line, material, geometry, segments, baseColor: new THREE.Color(cfg.districtPalette[(d.index - 1) % 16]) });
  }

  function rebuild(exag) {
    for (const item of items) {
      const arr = new Float32Array(item.segments.length * 6);
      let k = 0;
      for (const [a, b] of item.segments) {
        arr[k++] = a.x; arr[k++] = a.elev * exag * S + cfg.outlineLift; arr[k++] = a.z;
        arr[k++] = b.x; arr[k++] = b.elev * exag * S + cfg.outlineLift; arr[k++] = b.z;
      }
      item.geometry.setPositions(arr);
      item.line.computeLineDistances();
    }
  }

  function highlight(index) {
    for (const item of items) {
      const on = index === 0 || item.district.index === index;
      item.material.color.copy(on ? item.baseColor : new THREE.Color('#6d7784'));
      item.material.opacity = index === 0 ? 0.62 : on ? 1.0 : 0.18;
      item.material.linewidth = index === 0 ? cfg.outlineWidth : on ? cfg.outlineWidth * 1.6 : cfg.outlineWidth * 0.8;
    }
  }

  function setResolution(w, h) {
    for (const item of items) item.material.resolution.set(w, h);
  }

  function dispose() {
    for (const item of items) {
      item.geometry.dispose();
      item.material.dispose();
    }
  }

  return { group, items, rebuild, highlight, setResolution, dispose };
}
