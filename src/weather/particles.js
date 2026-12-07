// 降水粒子：雨（线段）与雪（点），在跟随相机的盒子里循环下落。
// 尺度按相机距离缩放，保证远景与近景都有可见的降水密度；reduceMotion 时不生成。
import * as THREE from 'three';

export function createPrecipitation({ rainCount = 2200, snowCount = 1600, low = false, reduced = false } = {}) {
  const group = new THREE.Group();
  group.name = 'precipitation';
  if (reduced) {
    return { group, kind: null, setKind() {}, update() {}, setLow() {}, count: () => 0 };
  }

  const RAIN = Math.round(rainCount * (low ? 0.35 : 1));
  const SNOW = Math.round(snowCount * (low ? 0.35 : 1));

  // 雨：每条 2 个顶点
  const rainSeed = new Float32Array(RAIN * 4);
  const rainPos = new Float32Array(RAIN * 6);
  for (let i = 0; i < RAIN; i++) {
    rainSeed[i * 4] = Math.random() * 2 - 1;
    rainSeed[i * 4 + 1] = Math.random() * 2 - 1;
    rainSeed[i * 4 + 2] = Math.random() * 2 - 1;
    rainSeed[i * 4 + 3] = Math.random();
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3).setUsage(THREE.DynamicDrawUsage));
  const rainMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#b6d0e6'), transparent: true, opacity: 0.42, depthWrite: false });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.frustumCulled = false;
  rain.visible = false;

  const snowSeed = new Float32Array(SNOW * 4);
  const snowPos = new Float32Array(SNOW * 3);
  for (let i = 0; i < SNOW; i++) {
    snowSeed[i * 4] = Math.random() * 2 - 1;
    snowSeed[i * 4 + 1] = Math.random() * 2 - 1;
    snowSeed[i * 4 + 2] = Math.random() * 2 - 1;
    snowSeed[i * 4 + 3] = Math.random();
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3).setUsage(THREE.DynamicDrawUsage));
  const snowMat = new THREE.PointsMaterial({ color: new THREE.Color('#ffffff'), size: 2.4, sizeAttenuation: false, transparent: true, opacity: 0.82, depthWrite: false });
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  snow.visible = false;
  group.add(rain, snow);

  let kind = null;
  let phase = 0;
  const fwd = new THREE.Vector3();
  const center = new THREE.Vector3();

  function setKind(k) {
    kind = k === 'rain' || k === 'snow' ? k : null;
    rain.visible = kind === 'rain';
    snow.visible = kind === 'snow';
  }

  function update(dt, camera, dist) {
    if (!kind) return;
    phase += dt;
    const R = Math.max(dist * 0.55, 6);
    camera.getWorldDirection(fwd);
    center.copy(camera.position).addScaledVector(fwd, Math.max(dist * 0.62, 4));
    if (kind === 'rain') {
      const speed = R * 2.1;
      const len = Math.max(R * 0.055, 0.25);
      const slant = R * 0.12;
      for (let i = 0; i < RAIN; i++) {
        const sx = rainSeed[i * 4];
        const sy = rainSeed[i * 4 + 1];
        const sz = rainSeed[i * 4 + 2];
        const sp = 0.75 + rainSeed[i * 4 + 3] * 0.5;
        let y = ((sy + 1) * 0.5 * 2 * R - phase * speed * sp) % (2 * R);
        if (y < 0) y += 2 * R;
        y -= R;
        const x = sx * R + slant * (y / R);
        const z = sz * R;
        const o = i * 6;
        rainPos[o] = center.x + x;
        rainPos[o + 1] = center.y + y;
        rainPos[o + 2] = center.z + z;
        rainPos[o + 3] = center.x + x - slant * 0.06;
        rainPos[o + 4] = center.y + y + len;
        rainPos[o + 5] = center.z + z;
      }
      rainGeo.attributes.position.needsUpdate = true;
    } else {
      const speed = R * 0.32;
      for (let i = 0; i < SNOW; i++) {
        const sx = snowSeed[i * 4];
        const sy = snowSeed[i * 4 + 1];
        const sz = snowSeed[i * 4 + 2];
        const sp = 0.6 + snowSeed[i * 4 + 3] * 0.8;
        let y = ((sy + 1) * 0.5 * 2 * R - phase * speed * sp) % (2 * R);
        if (y < 0) y += 2 * R;
        y -= R;
        const wob = Math.sin(phase * 1.3 + snowSeed[i * 4 + 3] * 6.283) * R * 0.03;
        const o = i * 3;
        snowPos[o] = center.x + sx * R + wob;
        snowPos[o + 1] = center.y + y;
        snowPos[o + 2] = center.z + sz * R + wob * 0.6;
      }
      snowGeo.attributes.position.needsUpdate = true;
    }
  }

  function setLow(v) {
    // 低性能：减少绘制范围（通过 drawRange），不重建缓冲
    const k = v ? 0.35 : 1;
    rainGeo.setDrawRange(0, Math.floor(RAIN * k) * 2);
    snowGeo.setDrawRange(0, Math.floor(SNOW * k));
  }
  setLow(low);

  return { group, setKind, update, setLow, count: () => (kind === 'rain' ? RAIN : kind === 'snow' ? SNOW : 0) };
}
