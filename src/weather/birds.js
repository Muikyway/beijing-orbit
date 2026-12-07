// 飞鸟：CPU 随机游走 + 振翅的剪影鸟群，画在 HUD 之上的 2D 覆盖层里（可以飞过文字）。
// 每群固定 3 只，呈人字形编队跟随领头（领头随机游走，两侧各跟 1 只）。
// 位置、航向、速度与相位每次加载随机。
// 装饰性模拟：翼展按屏幕像素钳制（远景也看得见），速度为艺术化取值，
// 不对应任何真实鸟种、观测或迁徙数据。
// 鸟在 3D 空间里飞（高度跟随地形、云海开启时高于云顶），投影到屏幕后绘制；
// 被山体挡住的鸟不画（沿相机到鸟的连线采样高度图）。
import * as THREE from 'three';

export function createBirds({ extents, cfg, elevAtUv, reduced = false }) {
  const B = cfg.birds;
  const canvas = document.createElement('canvas');
  canvas.id = 'birds-layer';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:4;pointer-events:none;';
  document.body.appendChild(canvas);
  const g = canvas.getContext('2d');

  const F = Math.max(1, Math.round(B.flocks ?? 6)); // 鸟群数
  const M = Math.max(1, Math.round(B.flockSize ?? 3)); // 每群只数
  const N = F * M;
  const spacing = B.spacingKm ?? 1.15;
  const seaClear = B.seaClear ?? 500;
  const turnScale = B.turnScale ?? 0.35;
  const spanX = extents.x1 - extents.x0;
  const spanZ = extents.zS - extents.zN;

  // 领头：每个鸟群一个，负责随机游走与高度
  const flocks = [];
  for (let i = 0; i < F; i++) {
    flocks.push({
      x: extents.x0 + Math.random() * spanX,
      z: extents.zN + Math.random() * spanZ,
      heading: Math.random() * Math.PI * 2, // 0 = 正北（-z），顺时针
      speed: B.speedMin + Math.random() * (B.speedMax - B.speedMin),
      altOff: B.altMin + Math.random() * (B.altMax - B.altMin),
      alt: null,
      w1: 0.21 + Math.random() * 0.3,
      p1: Math.random() * 6.283,
      w2: 0.53 + Math.random() * 0.5,
      p2: Math.random() * 6.283,
      turn: 0.35 + Math.random() * 0.5,
      glidePhase: Math.random() * Math.PI * 2,
      glide: false,
      sep: spacing, // 编队间距（km）：近处用配置值，远景按屏幕像素放大，保证三只不叠在一起
    });
  }

  // 群内成员：slot 0 = 领头，1 / 2 = 左后 / 右后（人字形），其余按同一规律往后排
  const birds = [];
  for (let i = 0; i < N; i++) {
    const slot = i % M;
    const rank = Math.ceil(slot / 2);
    const sgn = slot % 2 === 1 ? 1 : -1;
    birds.push({
      flock: Math.floor(i / M),
      slot,
      rank, // 落后领头的排数
      sgn, // 侧向：+1 右 / -1 左
      altDelta: (Math.random() - 0.5) * 70, // 群内高度差（米）
      wob: 0.08 + Math.random() * 0.12, // 编队内的轻微游移（km）
      wobF: 0.4 + Math.random() * 0.5,
      wobP: Math.random() * 6.283,
      flapF: 5 + Math.random() * 4,
      phase: Math.random() * Math.PI * 2,
      size: 0.85 + Math.random() * 0.45,
      x: 0,
      z: 0,
      alt: null,
      heading: 0,
      glide: false,
    });
  }

  const bodyColor = B.color || '#0e1319';
  const rimColor = B.rimColor || '#e9eef4';
  const bodyOpacity = B.opacity ?? 0.88;
  const rimOpacity = bodyOpacity * 0.65;
  const v = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const groundMax = new Float32Array(F);

  let time = 0;
  let opacity = 0;
  let drawnFlocks = F;
  let drawn = N;
  let seaAlt = 0;
  let shown = true;

  function elevAt(x, z) {
    const u = (x - extents.x0) / spanX;
    const vv = (z - extents.zN) / spanZ;
    if (u < 0 || u > 1 || vv < 0 || vv > 1) return 0;
    return elevAtUv(u, vv);
  }

  // 由领头位置推出每只鸟的编队位置（前方 = (sin h, -cos h)，右方 = (cos h, sin h)）
  function place(b) {
    const f = flocks[b.flock];
    const sh = Math.sin(f.heading);
    const ch = Math.cos(f.heading);
    const back = b.rank * f.sep;
    const side = b.slot === 0 ? 0 : b.sgn * b.rank * f.sep * 0.85;
    const d1 = Math.sin(time * b.wobF + b.wobP) * b.wob;
    const d2 = Math.cos(time * b.wobF * 0.8 + b.wobP) * b.wob;
    b.x = f.x - sh * back + ch * (side + d1);
    b.z = f.z + ch * back + sh * (side + d2);
    b.heading = f.heading + Math.sin(time * b.wobF * 1.3 + b.wobP) * 0.06;
    b.glide = f.glide;
  }

  // 远景下翼展被钳到最小像素，编队间距要跟着放大，否则三只叠成一团
  function updateSpacing(camera, exag, scale, snap = false) {
    const H = window.innerHeight;
    const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
    const cam = camera.position;
    for (let i = 0; i < F; i++) {
      const f = flocks[i];
      const y = (f.alt ?? 0) * exag * scale;
      const dist = Math.max(Math.hypot(f.x - cam.x, y - cam.y, f.z - cam.z), 1e-3);
      const pxPerKm = H / (2 * tanHalf * dist);
      const spanPx = Math.max(B.spanKm * pxPerKm, B.minPx);
      const need = (B.sepFactor ?? 1.9) * spanPx; // 相邻两只在屏幕上的最小间距（像素）
      const sep = need / Math.max(pxPerKm, 1e-6);
      const goal = Math.max(spacing, sep);
      // 平滑过渡，避免镜头推拉时编队突然伸缩（首帧 / 减少动态效果时直接到位）
      f.sep = snap ? goal : f.sep + (goal - f.sep) * 0.2;
    }
  }

  function step(dt) {
    const cx = (extents.x0 + extents.x1) / 2;
    const cz = (extents.zN + extents.zS) / 2;
    for (let i = 0; i < F; i++) {
      const f = flocks[i];
      // 航向：两组正弦叠加的平滑随机游走（转向速率随速度一起放慢，慢飞时不会原地打转）
      f.heading += (Math.sin(time * f.w1 + f.p1) * 0.6 + Math.sin(time * f.w2 + f.p2) * 0.35) * f.turn * turnScale * dt;
      // 飞到沙盘边缘附近时向中心回转
      const m = 0.06;
      if (f.x < extents.x0 + spanX * m || f.x > extents.x1 - spanX * m || f.z < extents.zN + spanZ * m || f.z > extents.zS - spanZ * m) {
        const want = Math.atan2(cx - f.x, -(cz - f.z));
        const d = Math.atan2(Math.sin(want - f.heading), Math.cos(want - f.heading));
        f.heading += d * Math.min(1, dt * 1.6);
      }
      f.x += Math.sin(f.heading) * f.speed * dt;
      f.z -= Math.cos(f.heading) * f.speed * dt;
      f.glide = Math.sin(time * 0.31 + f.glidePhase) > 0.72; // 间歇滑翔
      // 地面：领头脚下 + 前方 2.5 km
      groundMax[i] = Math.max(elevAt(f.x, f.z), elevAt(f.x + Math.sin(f.heading) * 2.5, f.z - Math.cos(f.heading) * 2.5));
    }
    // 编队位置，并把每只鸟脚下的地面并入所属鸟群的最大值
    for (let i = 0; i < N; i++) {
      const b = birds[i];
      place(b);
      const e = elevAt(b.x, b.z);
      if (e > groundMax[b.flock]) groundMax[b.flock] = e;
    }
    // 高度：整群取最高地面 + 偏移；云海开启时不低于云顶
    for (let i = 0; i < F; i++) {
      const f = flocks[i];
      const goal = Math.max(groundMax[i] + f.altOff, seaAlt > 0 ? seaAlt + seaClear : 0);
      f.alt = f.alt == null ? goal : f.alt + (goal - f.alt) * (1 - Math.exp(-dt * 1.2));
    }
    for (let i = 0; i < N; i++) {
      const b = birds[i];
      b.alt = flocks[b.flock].alt + b.altDelta;
    }
  }

  // 相机到鸟的连线上采样：中途低于地表即被山体挡住
  function occluded(cam, b, y, exag, scale) {
    const n = 10;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const x = cam.x + (b.x - cam.x) * t;
      const z = cam.z + (b.z - cam.z) * t;
      const yy = cam.y + (y - cam.y) * t;
      if (yy < elevAt(x, z) * exag * scale) return true;
    }
    return false;
  }

  function draw(camera, exag, scale) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth;
    const H = window.innerHeight;
    const cw = Math.round(W * dpr);
    const ch = Math.round(H * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (opacity <= 0.01) return;
    const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
    const cam = camera.position;
    g.lineJoin = 'round';
    for (let i = 0; i < drawn; i++) {
      const b = birds[i];
      const y = (b.alt ?? 0) * exag * scale;
      v.set(b.x, y, b.z);
      const dist = v.distanceTo(cam);
      v.project(camera);
      if (v.z > 1 || v.z < -1) continue; // 在相机背后或被裁剪
      const sx = (v.x * 0.5 + 0.5) * W;
      const sy = (-v.y * 0.5 + 0.5) * H;
      // 翼展：世界尺寸与屏幕像素下限取大者，远景也能看见
      const span = Math.max((B.spanKm * H) / (2 * tanHalf * Math.max(dist, 1e-3)), B.minPx * b.size);
      if (sx < -span || sx > W + span || sy < -span || sy > H + span) continue;
      if (occluded(cam, b, y, exag, scale)) continue;
      // 屏幕上的飞行方向：把前方一点投影出来
      v2.set(b.x + Math.sin(b.heading) * 2, y, b.z - Math.cos(b.heading) * 2).project(camera);
      let dx = (v2.x * 0.5 + 0.5) * W - sx;
      let dy = (-v2.y * 0.5 + 0.5) * H - sy;
      const dl = Math.hypot(dx, dy);
      if (dl < 1e-3) { dx = 0; dy = -1; } else { dx /= dl; dy /= dl; }
      const px = -dy;
      const py = dx;
      const flap = b.glide ? 0.2 : Math.sin(time * b.flapF + b.phase) * 0.9;
      const wx = 0.5 * span * (0.4 + 0.6 * Math.abs(Math.cos(flap)));
      const lift = -0.34 * span * Math.sin(flap);
      // 俯视剪影：身体（头→尾）+ 两片后掠翼 + 小尾羽
      const hx = sx + dx * span * 0.46;
      const hy = sy + dy * span * 0.46;
      const tx = sx - dx * span * 0.5;
      const ty = sy - dy * span * 0.5;
      const sfx = sx + dx * span * 0.14;
      const sfy = sy + dy * span * 0.14;
      const sbx = sx - dx * span * 0.1;
      const sby = sy - dy * span * 0.1;
      const lx = sx - dx * span * 0.16 + px * wx;
      const ly = sy - dy * span * 0.16 + py * wx + lift;
      const rx = sx - dx * span * 0.16 - px * wx;
      const ry = sy - dy * span * 0.16 - py * wx + lift;
      const wing = () => {
        g.beginPath();
        g.moveTo(sfx, sfy);
        g.lineTo(lx, ly);
        g.lineTo(sbx, sby);
        g.closePath();
        g.moveTo(sfx, sfy);
        g.lineTo(rx, ry);
        g.lineTo(sbx, sby);
        g.closePath();
      };
      g.lineCap = 'round';
      g.globalAlpha = opacity * rimOpacity;
      g.strokeStyle = rimColor;
      g.lineWidth = Math.max(0.9, span * 0.14);
      wing();
      g.stroke();
      g.beginPath();
      g.moveTo(hx, hy);
      g.lineTo(tx, ty);
      g.stroke();
      g.globalAlpha = opacity * bodyOpacity;
      g.fillStyle = bodyColor;
      wing();
      g.fill();
      g.strokeStyle = bodyColor;
      g.lineWidth = Math.max(0.8, span * 0.13);
      g.beginPath();
      g.moveTo(hx, hy);
      g.lineTo(tx, ty);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  return {
    canvas,
    count: () => N,
    update(dt, { camera, exag, scale, visible, seaAltM = 0 }) {
      seaAlt = seaAltM;
      const target = visible ? 1 : 0;
      opacity += (target - opacity) * (1 - Math.exp(-dt * 2.5));
      if (camera) updateSpacing(camera, exag, scale, reduced || flocks[0].alt == null);
      if (!reduced) {
        time += dt;
        step(dt);
      } else if (flocks[0].alt == null) {
        step(0); // 减少动态效果：只定一次位置，不飞、不振翅
      }
      if (camera) draw(camera, exag, scale);
    },
    setVisible(v) {
      shown = !!v;
      canvas.style.display = shown ? '' : 'none';
    },
    setLow(v) {
      // 低性能模式：整群减少，不拆散编队
      drawnFlocks = v ? Math.max(1, Math.ceil(F * 0.5)) : F;
      drawn = drawnFlocks * M;
    },
    state() {
      return {
        layer: 'overlay',
        count: N,
        flocks: F,
        flockSize: M,
        drawn,
        opacity: +opacity.toFixed(3),
        visible: shown && opacity > 0.01,
        time: +time.toFixed(2),
        reduced: !!reduced,
        sample: birds.slice(0, 5).map((b) => ({
          x: +b.x.toFixed(3),
          z: +b.z.toFixed(3),
          alt: Math.round(b.alt ?? 0),
          heading: +b.heading.toFixed(3),
        })),
      };
    },
  };
}
