// 地形网格、断面墙与底座。uniform 集中在一处，便于市级视图与抽离视图共用。
import * as THREE from 'three';
import { terrainVert, terrainFrag, wallVert, wallFrag } from './shaders.js';

export function createUniforms({ cfg, grid, heightTex, maskTex }) {
  const size = heightTex.image.width;
  const widthM = grid.bounds[2] - grid.bounds[0];
  const heightM = grid.bounds[3] - grid.bounds[1];
  return {
    uHeight: { value: heightTex },
    uMask: { value: maskTex },
    uTexSize: { value: new THREE.Vector2(size, size) },
    uExag: { value: cfg.defaultExag },
    uScale: { value: cfg.worldScale },
    uTexelMetres: { value: new THREE.Vector2(widthM / size, heightM / size) },
    uLightDir: { value: new THREE.Vector3(-0.45, 0.79, -0.42).normalize() },
    // M6：日照 / 天气 / 水面反光
    uSunDir: { value: new THREE.Vector3(-0.45, 0.79, -0.42).normalize() },
    uSunColor: { value: new THREE.Color('#fff6e8') },
    uSunVis: { value: 1 },
    uAmbColor: { value: new THREE.Color('#cfdcf0') },
    uAmbient: { value: 0.5 },
    uSkyZenith: { value: new THREE.Color('#28558c') },
    uSkyHorizon: { value: new THREE.Color('#9fbcd6') },
    uWater: { value: null },
    uWaterOn: { value: 0 },
    uWaterColor: { value: new THREE.Color((cfg.weather && cfg.weather.waterColor) || '#1d3b52') },
    uCloud: { value: 0 },
    uCloudOffset: { value: new THREE.Vector2(0, 0) },
    uWet: { value: 0 },
    uSnow: { value: 0 },
    uSat: { value: 1 },
    uTime: { value: 0 },
    uNight: { value: 0 },
    uRockColor: { value: new THREE.Color(cfg.rockColor || '#857b78') },
    uDimColor: { value: new THREE.Color('#171c23') },
    uBandColor: { value: cfg.bands.map((b) => new THREE.Color(b.c)) },
    uBandStop: { value: cfg.bands.map((b) => b.e) },
    uDistrictColor: { value: cfg.districtPalette.map((c) => new THREE.Color(c)) },
    uInterval: { value: cfg.contourInterval },
    uIndexEvery: { value: cfg.indexEvery },
    uLineWidth: { value: cfg.lineWidth },
    uContourColor: { value: new THREE.Color('#e8eef6') },
    uIndexColor: { value: new THREE.Color('#ffffff') },
    uFogColor: { value: new THREE.Color('#171c23') },
    uFogNear: { value: cfg.fog.near },
    uFogFar: { value: cfg.fog.far },
    uOpacity: { value: 0 },
    uDistrictMix: { value: cfg.districtMix },
    uSelDistrict: { value: 0 },
    uDimOthers: { value: cfg.districtDim },
    uIsolateOn: { value: 0 },
    uDebugMask: { value: 0 },
  };
}

export function createTerrainMaterial(uniforms, floatLinear) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: terrainVert,
    fragmentShader: terrainFrag,
    defines: floatLinear ? { FLOAT_LINEAR: 1 } : {},
    side: THREE.DoubleSide,
    transparent: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

export function createWallMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uExag: uniforms.uExag,
      uScale: uniforms.uScale,
      uBottomKm: { value: uniforms.uBottomKm ? uniforms.uBottomKm.value : -2.2 },
      uWallColor: { value: new THREE.Color('#2f3740') },
      uRimColor: { value: new THREE.Color('#cfd8e2') },
      uFogColor: uniforms.uFogColor,
      uFogNear: uniforms.uFogNear,
      uFogFar: uniforms.uFogFar,
      uOpacity: uniforms.uOpacity,
    },
    vertexShader: wallVert,
    fragmentShader: wallFrag,
    side: THREE.DoubleSide,
    transparent: true,
  });
}

// 断面墙：沿一条折线挤出到底座。折线顶点格式 [{x, z, elev}]（世界单位）
export function buildWallGeometry(paths, bottomKm) {
  const pos = [];
  const elev = [];
  const side = [];
  const idx = [];
  for (const path of paths) {
    if (path.length < 2) continue;
    const base = pos.length / 3;
    for (const p of path) {
      pos.push(p.x, 0, p.z, p.x, 0, p.z);
      elev.push(p.elev, 0);
      side.push(0, 1);
    }
    for (let s = 0; s < path.length - 1; s++) {
      const a = base + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      idx.push(a, b, c, c, b, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aElev', new THREE.Float32BufferAttribute(elev, 1));
  geo.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  geo.setIndex(idx);
  geo.userData.bottomKm = bottomKm;
  return geo;
}

// 沙盘底座
export function buildBasePlate({ grid, cfg }) {
  const S = cfg.worldScale;
  const w = (grid.bounds[2] - grid.bounds[0]) * S;
  const d = (grid.bounds[3] - grid.bounds[1]) * S;
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ color: '#161b22' });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(
    (grid.bounds[0] + grid.bounds[2]) * 0.5 * S,
    cfg.wallBottomKm,
    -(grid.bounds[1] + grid.bounds[3]) * 0.5 * S,
  );
  mesh.renderOrder = -1;
  return mesh;
}

export function buildTerrain({ grid, cfg, heightTex, floatLinear, maskTex, elevAtUv }) {
  const S = cfg.worldScale;
  const x0 = grid.bounds[0] * S;
  const x1 = grid.bounds[2] * S;
  const zN = -grid.bounds[3] * S; // 北
  const zS = -grid.bounds[1] * S; // 南
  const N = cfg.meshSegments;
  const size = heightTex.image.width;

  // ---- 地形网格（y 在顶点着色器里按高度图位移）----
  const count = (N + 1) * (N + 1);
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let p = 0;
  let q = 0;
  for (let j = 0; j <= N; j++) {
    const v = j / N;
    const z = zN + (zS - zN) * v;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      pos[p++] = x0 + (x1 - x0) * u;
      pos[p++] = 0;
      pos[p++] = z;
      uv[q++] = u;
      uv[q++] = v;
    }
  }
  const idx = new Uint32Array(N * N * 6);
  let k = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      const b = a + 1;
      const c = a + (N + 1);
      const d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const uniforms = createUniforms({ cfg, grid, heightTex, maskTex });
  const mat = createTerrainMaterial(uniforms, floatLinear);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;

  // ---- 断面墙：沿四条边取地表高，向下拉到底座 ----
  const edges = [
    (t) => [t, 0], // 北
    (t) => [t, 1], // 南
    (t) => [0, t], // 西
    (t) => [1, t], // 东
  ];
  const paths = [];
  for (const edge of edges) {
    const path = [];
    for (let s = 0; s <= N; s++) {
      const [u, v] = edge(s / N);
      path.push({
        x: x0 + (x1 - x0) * u,
        z: zN + (zS - zN) * v,
        elev: elevAtUv(u, v),
      });
    }
    paths.push(path);
  }
  const wallMat = createWallMaterial(uniforms);
  const walls = new THREE.Mesh(buildWallGeometry(paths, cfg.wallBottomKm), wallMat);
  walls.frustumCulled = false;

  const base = buildBasePlate({ grid, cfg });

  const group = new THREE.Group();
  group.add(mesh, walls, base);

  return {
    group,
    mesh,
    walls,
    base,
    uniforms,
    extents: {
      x0, x1, zN, zS, size,
      texelMetres: (grid.bounds[2] - grid.bounds[0]) / size,
      widthKm: (grid.bounds[2] - grid.bounds[0]) * S,
      depthKm: (grid.bounds[3] - grid.bounds[1]) * S,
    },
    setExag(v) { uniforms.uExag.value = v; },
    setInterval(v) { uniforms.uInterval.value = v; },
    setLineWidth(v) { uniforms.uLineWidth.value = v; },
    setOpacity(v) { uniforms.uOpacity.value = v; },
    setDistrictMix(v) { uniforms.uDistrictMix.value = v; },
    setSelectedDistrict(v) { uniforms.uSelDistrict.value = v; },
    setDimOthers(v) { uniforms.uDimOthers.value = v; },
    setIsolate(v) { uniforms.uIsolateOn.value = v; },
    // M6：日照与天气
    setLight({ dir, sunDir, color, vis, ambient, ambColor, zenith, horizon, night }) {
      if (dir) uniforms.uLightDir.value.copy(dir);
      if (sunDir) uniforms.uSunDir.value.copy(sunDir);
      if (color) uniforms.uSunColor.value.setRGB(color[0], color[1], color[2]);
      if (vis != null) uniforms.uSunVis.value = vis;
      if (ambient != null) uniforms.uAmbient.value = ambient;
      if (ambColor) uniforms.uAmbColor.value.setRGB(ambColor[0], ambColor[1], ambColor[2]);
      if (zenith) uniforms.uSkyZenith.value.setRGB(zenith[0], zenith[1], zenith[2]);
      if (horizon) uniforms.uSkyHorizon.value.setRGB(horizon[0], horizon[1], horizon[2]);
      if (night != null) uniforms.uNight.value = night;
    },
    setWeather({ cloud, wet, snow, sat }) {
      if (cloud != null) uniforms.uCloud.value = cloud;
      if (wet != null) uniforms.uWet.value = wet;
      if (snow != null) uniforms.uSnow.value = snow;
      if (sat != null) uniforms.uSat.value = sat;
    },
    setCloudOffset(x, y) { uniforms.uCloudOffset.value.set(x, y); },
    setTime(t) { uniforms.uTime.value = t; },
    setWater(tex) {
      uniforms.uWater.value = tex;
      uniforms.uWaterOn.value = tex ? 1 : 0;
    },
    setFog(near, far, color) {
      uniforms.uFogNear.value = near;
      uniforms.uFogFar.value = far;
      if (color) uniforms.uFogColor.value.setRGB(color[0], color[1], color[2]);
    },
    setDebugMask(v) { uniforms.uDebugMask.value = v; },
  };
}
