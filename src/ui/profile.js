// 海拔剖面（SVG）：里程 × 高程，标起终点与最高 / 最低点；鼠标悬停与 3D 线路游标双向联动。
//
// 高程来源：routeLayer.getProfile() —— 与渲染一致的「网格表面」（高度图 + 网格三角剖分），
// 不是 routes_analysis.json 的 30 m DEM 分析值；两者可差数米至数十米（重采样 + 网格平滑）。
// 因此剖面只用于形状与联动；界面上的里程 / 爬升 / 最高海拔数字一律取分析结果（见 ui/routeCard.js）。
const SVG_NS = 'http://www.w3.org/2000/svg';

function niceStep(range, target) {
  const raw = range / Math.max(target, 1);
  if (!(raw > 0)) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * pow;
}

function node(name, attrs, parent) {
  const n = document.createElementNS(SVG_NS, name);
  if (attrs) for (const k of Object.keys(attrs)) n.setAttribute(k, String(attrs[k]));
  if (parent) parent.appendChild(n);
  return n;
}

export function createProfile({ root, onHover, onLeave }) {
  const titleEl = root.querySelector('.pf-title');
  const subEl = root.querySelector('.pf-sub');
  const tipEl = root.querySelector('.pf-tip');
  const svg = root.querySelector('svg');
  const H = 124;
  const PAD = { l: 46, r: 16, t: 18, b: 22 };
  let samples = [];
  let slopes = [];
  let totalKm = 0;
  let cursorKm = null;
  let geom = null;
  let maxI = 0;
  let minI = 0;

  function setText(el, t) {
    if (el) el.textContent = t;
  }

  function computeSlopes() {
    slopes = [];
    for (let i = 0; i < samples.length; i++) {
      const a = samples[Math.max(i - 2, 0)];
      const b = samples[Math.min(i + 2, samples.length - 1)];
      const run = (b.km - a.km) * 1000;
      slopes.push(run > 0 ? (Math.atan2(b.elev - a.elev, run) * 180) / Math.PI : 0);
    }
  }

  function nearestIndex(km) {
    let lo = 0;
    let hi = samples.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].km <= km) lo = mid;
      else hi = mid;
    }
    const dl = Math.abs(samples[lo].km - km);
    const dh = Math.abs(samples[hi].km - km);
    return dl <= dh ? lo : hi;
  }

  function draw() {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const w = Math.max(Math.round(svg.clientWidth || root.clientWidth || 320), 260);
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + H);
    if (samples.length < 2) {
      geom = null;
      return;
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < samples.length; i++) {
      const e = samples[i].elev;
      if (e < lo) {
        lo = e;
        minI = i;
      }
      if (e > hi) {
        hi = e;
        maxI = i;
      }
    }
    const step = niceStep(hi - lo, 3);
    const y0 = Math.floor(lo / step) * step;
    const y1 = Math.ceil(hi / step) * step;
    const iw = w - PAD.l - PAD.r;
    const ih = H - PAD.t - PAD.b;
    const sx = (km) => PAD.l + (totalKm > 0 ? km / totalKm : 0) * iw;
    const sy = (e) => PAD.t + (1 - (e - y0) / Math.max(y1 - y0, 1)) * ih;
    geom = { w, sx, sy, y0, y1, iw, ih };

    for (let v = y0; v <= y1 + 1e-6; v += step) {
      node('line', { x1: PAD.l, x2: w - PAD.r, y1: sy(v), y2: sy(v), class: 'pf-grid' }, svg);
      const t = node('text', { x: PAD.l - 6, y: sy(v) + 3.5, class: 'pf-tick', 'text-anchor': 'end' }, svg);
      t.textContent = String(Math.round(v));
    }
    const kStep = niceStep(totalKm, 6);
    for (let k = 0; k <= totalKm + 1e-6; k += kStep) {
      const t = node('text', { x: sx(k), y: H - 6, class: 'pf-tick', 'text-anchor': 'middle' }, svg);
      t.textContent = String(Math.round(k * 10) / 10) + ' km';
    }

    // 连续区段：inside = false（抽离视图下被裁剪）用虚线，不填面积
    const runs = [];
    let cur = null;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const inside = s.inside !== false;
      if (!cur || cur.inside !== inside) {
        cur = { inside, pts: [] };
        runs.push(cur);
        if (i > 0) cur.pts.push(samples[i - 1]);
      }
      cur.pts.push(s);
    }
    const base = sy(y0);
    for (const run of runs) {
      if (run.pts.length < 2) continue;
      let d = '';
      for (let i = 0; i < run.pts.length; i++) {
        d += (i ? 'L' : 'M') + sx(run.pts[i].km).toFixed(1) + ' ' + sy(run.pts[i].elev).toFixed(1);
      }
      if (run.inside) {
        const first = run.pts[0];
        const last = run.pts[run.pts.length - 1];
        node(
          'path',
          {
            d: d + 'L' + sx(last.km).toFixed(1) + ' ' + base.toFixed(1) + 'L' + sx(first.km).toFixed(1) + ' ' + base.toFixed(1) + 'Z',
            class: 'pf-area',
          },
          svg,
        );
      }
      node('path', { d, class: run.inside ? 'pf-line' : 'pf-line pf-clipped' }, svg);
    }

    const mark = (i, cls, text, dy, anchorOverride) => {
      const s = samples[i];
      node('circle', { cx: sx(s.km), cy: sy(s.elev), r: 3, class: 'pf-dot ' + cls }, svg);
      const anchor = anchorOverride || (i === 0 ? 'start' : i === samples.length - 1 ? 'end' : 'middle');
      const t = node('text', { x: sx(s.km), y: sy(s.elev) + dy, class: 'pf-mark ' + cls, 'text-anchor': anchor }, svg);
      t.textContent = text;
    };
    mark(0, 'pf-start', '起', -7);
    mark(samples.length - 1, 'pf-end', '终', -7);
    // 最高点靠近终点时把标签放到折线下方，避免和「终」挤在一起
    const maxNearEnd = samples[maxI].km > totalKm * 0.9;
    mark(maxI, 'pf-max', '最高 ' + samples[maxI].elev.toFixed(0) + ' m', maxNearEnd ? 14 : -7, maxNearEnd ? 'end' : undefined);
    if (minI !== maxI) mark(minI, 'pf-min', '最低 ' + samples[minI].elev.toFixed(0) + ' m', 13);

    const g = node('g', { class: 'pf-cursor', visibility: 'hidden' }, svg);
    node('line', { x1: 0, x2: 0, y1: PAD.t - 4, y2: H - PAD.b, class: 'pf-cross' }, g);
    node('circle', { cx: 0, cy: 0, r: 4, class: 'pf-cdot' }, g);
    geom.cursor = g;
    node('rect', { x: PAD.l, y: 0, width: iw, height: H, class: 'pf-hit' }, svg);
    if (cursorKm != null) setCursor(cursorKm);
  }

  // 外部（3D 线路悬停）调用：只移动游标，不回调 onHover，避免回路
  function setCursor(km) {
    if (km == null || !geom || samples.length < 2) {
      cursorKm = null;
      if (geom && geom.cursor) geom.cursor.setAttribute('visibility', 'hidden');
      setText(tipEl, '');
      return;
    }
    const i = nearestIndex(km);
    const s = samples[i];
    cursorKm = s.km;
    const x = geom.sx(s.km);
    const y = geom.sy(s.elev);
    const g = geom.cursor;
    g.setAttribute('visibility', 'visible');
    g.firstChild.setAttribute('x1', String(x));
    g.firstChild.setAttribute('x2', String(x));
    g.lastChild.setAttribute('cx', String(x));
    g.lastChild.setAttribute('cy', String(y));
    const slope = slopes[i] || 0;
    setText(tipEl, s.km.toFixed(2) + ' km · ' + s.elev.toFixed(0) + ' m · 局部坡度 ' + (slope >= 0 ? '+' : '') + slope.toFixed(1) + '°');
  }

  svg.addEventListener('pointermove', (e) => {
    if (!geom || samples.length < 2) return;
    const r = svg.getBoundingClientRect();
    const x = e.clientX - r.left;
    const km = ((x - PAD.l) / Math.max(geom.iw, 1)) * totalKm;
    const k = Math.min(Math.max(km, 0), totalKm);
    setCursor(k);
    if (onHover) onHover(samples[nearestIndex(k)]);
  });
  svg.addEventListener('pointerleave', () => {
    setCursor(null);
    if (onLeave) onLeave();
  });

  function render(spec) {
    samples = (spec && spec.samples) || [];
    totalKm = samples.length ? samples[samples.length - 1].km : 0;
    cursorKm = null;
    computeSlopes();
    setText(titleEl, (spec && spec.title) || '');
    setText(subEl, (spec && spec.sub) || '');
    draw();
  }

  // 卡片锚点：优先取「未被裁剪」的最高点
  function anchorSample() {
    if (!samples.length) return null;
    let best = null;
    for (const s of samples) {
      if (s.inside === false) continue;
      if (!best || s.elev > best.elev) best = s;
    }
    return best || samples[maxI] || null;
  }

  function state() {
    const r = root.getBoundingClientRect();
    return {
      visible: !root.hidden,
      samples: samples.length,
      totalKm,
      cursorKm,
      tip: tipEl ? tipEl.textContent : '',
      maxElev: samples.length ? samples[maxI].elev : null,
      minElev: samples.length ? samples[minI].elev : null,
      maxKm: samples.length ? samples[maxI].km : null,
      minKm: samples.length ? samples[minI].km : null,
      maxIndex: maxI,
      minIndex: minI,
      clippedKm: samples.filter((s) => s.inside === false).length * (samples.length > 1 ? totalKm / (samples.length - 1) : 0),
      rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
      inViewport: r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5,
      cursorVisible: !!(geom && geom.cursor && geom.cursor.getAttribute('visibility') === 'visible'),
    };
  }

  return {
    render,
    setCursor,
    resize: () => draw(),
    setVisible(v) {
      root.hidden = !v;
      if (v) draw();
    },
    visible: () => !root.hidden,
    samples: () => samples,
    anchorSample,
    state,
  };
}
