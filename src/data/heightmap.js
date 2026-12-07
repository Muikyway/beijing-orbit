// 高度图与区 mask 的加载与解码。
// 高度图是 RGB 打包的 16 bit（R=高字节，G=低字节），在 CPU 上解成 Float32（米），
// 一份上传为浮点纹理供着色器采样，一份留在内存供射线拾取与断面墙取高。
import * as THREE from 'three';

async function fetchBitmap(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const blob = await res.blob();
  if (typeof createImageBitmap === 'function') {
    try {
      // 关闭色彩空间转换与预乘，保证打包字节原样读出
      return await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    } catch {
      /* 落到 <img> 兜底 */
    }
  }
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`图片解码失败：${url}`));
    img.src = URL.createObjectURL(blob);
  });
}

function readPixels(bitmap, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size).data;
}

// 可分离 [1,2,1]/4 平滑（边界按边缘复制处理）
function smooth3x3(src, size) {
  const tmp = new Float32Array(size * size);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < size - 1 ? y + 1 : size - 1;
    for (let x = 0; x < size; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < size - 1 ? x + 1 : size - 1;
      tmp[y * size + x] = (src[ym * size + x] + 2 * src[y * size + x] + src[yp * size + x]) * 0.25;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < size - 1 ? x + 1 : size - 1;
      out[y * size + x] = (tmp[y * size + xm] + 2 * tmp[y * size + x] + tmp[y * size + xp]) * 0.25;
    }
  }
  return out;
}

export async function loadHeightmap(url, size, declared) {
  const bitmap = await fetchBitmap(url);
  const px = readPixels(bitmap, size);
  const lo = declared.min_m;
  const k = (declared.max_m - declared.min_m) / 65535;
  const data = new Float32Array(size * size);
  // 原始（未平滑）16 bit 值：剖面与「真实高程」读数用它，避免平滑把山脊削平
  const raw16 = new Uint16Array(size * size);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    const h = px[j] * 256 + px[j + 1];
    raw16[i] = h;
    const v = lo + h * k;
    data[i] = v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  // 解码自检：实际值域必须与 grid.json 声明一致，否则说明色彩管理改动了字节
  const drift = Math.max(Math.abs(min - declared.min_m), Math.abs(max - declared.max_m));
  if (drift > 1.0) {
    throw new Error(`高度图解码值域与声明不符（偏差 ${drift.toFixed(2)} m），请检查色彩空间设置`);
  }
  // 轻度平滑：30 m DEM 的像素级噪声会被等高线与晕渲放大成噪点。
  // 两遍 [1,2,1]/4（等效 σ≈1 格 ≈ 50 m），对 1024 段网格的地形轮廓无可见影响。
  const smoothed = smooth3x3(smooth3x3(smooth3x3(data, size), size), size);
  let smin = Infinity;
  let smax = -Infinity;
  for (let i = 0; i < smoothed.length; i++) {
    if (smoothed[i] < smin) smin = smoothed[i];
    if (smoothed[i] > smax) smax = smoothed[i];
  }
  return { data: smoothed, raw16, lo, k, size, min, max, rawMin: min, rawMax: max, smoothMin: smin, smoothMax: smax };
}

export function makeHeightTexture(hm, renderer) {
  const linear = renderer.extensions.has('OES_texture_float_linear');
  const tex = new THREE.DataTexture(hm.data, hm.size, hm.size, THREE.RedFormat, THREE.FloatType);
  tex.minFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
  tex.magFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false; // 数组第 0 行 = 北侧，v=0 对应北
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return { tex, linear };
}

// CPU 侧双线性取高（米）。u 自西向东 0→1，v 自北向南 0→1。
export function makeElevSampler(hm) {
  const { data, size } = hm;
  const last = size - 1;
  return function elevAtUv(u, v) {
    const x = Math.min(Math.max(u, 0), 1) * last;
    const y = Math.min(Math.max(v, 0), 1) * last;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, last);
    const y1 = Math.min(y0 + 1, last);
    const fx = x - x0;
    const fy = y - y0;
    const a = data[y0 * size + x0];
    const b = data[y0 * size + x1];
    const c = data[y1 * size + x0];
    const d = data[y1 * size + x1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
}

// CPU 侧「原始高程」双线性取高（米）：不做平滑，用于海拔剖面等需要贴近 DEM 的场合。
// 与 makeElevSampler（平滑后、供渲染一致的取高）并列，使用时务必分清。
export function makeRawElevSampler(hm) {
  const { raw16, size, lo, k } = hm;
  const last = size - 1;
  const at = (x, y) => lo + raw16[y * size + x] * k;
  return function rawElevAtUv(u, v) {
    const x = Math.min(Math.max(u, 0), 1) * last;
    const y = Math.min(Math.max(v, 0), 1) * last;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, last);
    const y1 = Math.min(y0 + 1, last);
    const fx = x - x0;
    const fy = y - y0;
    const a = at(x0, y0);
    const b = at(x1, y0);
    const c = at(x0, y1);
    const d = at(x1, y1);
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
}

export async function loadMask(url, size) {
  const bitmap = await fetchBitmap(url);
  const px = readPixels(bitmap, size);
  const data = new Uint8Array(size * size);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = px[j];
  // 解码自检：只允许 0（市界外）与 1..16（区序号），且必须有有效像元
  let inside = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v > 16) throw new Error(`区 mask 取值越界：${v}（允许 0 或 1..16）`);
    if (v > 0) inside++;
  }
  if (inside === 0) throw new Error('区 mask 全部为 0，栅格化结果异常');
  return { data, size, inside };
}

export function makeMaskTexture(mask) {
  const tex = new THREE.DataTexture(mask.data, mask.size, mask.size, THREE.RedFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function maskAtUv(mask, u, v) {
  const { data, size } = mask;
  const x = Math.min(Math.max(Math.round(u * (size - 1)), 0), size - 1);
  const y = Math.min(Math.max(Math.round(v * (size - 1)), 0), size - 1);
  return data[y * size + x];
}
