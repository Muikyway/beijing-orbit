// 3D 锚定介绍卡片：HTML 卡片 + 引线，锚点为线路（段）最高点的三维坐标。
// 每帧由 main.js 调用 place()：把锚点投影到屏幕，在「锚点周围 8 个位置 + 全视口网格」里挑
// 「不出视口、不压 HUD 面板、不压线路主体、不盖住锚点」的最佳位置；带迟滞，避免相机移动时卡片乱跳。
// 实际重叠情况通过 state() 暴露，供 scripts/verify_m4.mjs 验收。
const MARGIN = 16;
const GAP = 30;
const CELL = 20; // 线路占用栅格边长（px）；每个线路采样点占 3×3 格 ≈ 20 px 余量
const STEP = 40; // 网格候选步长（px）

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function overlapArea(a, b) {
  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

// 线路屏幕采样点 → 占用栅格（每个点占 3×3 格）
function buildOccupancy(points, vw, vh) {
  const cols = Math.ceil(vw / CELL) + 2;
  const rows = Math.ceil(vh / CELL) + 2;
  const occ = new Uint8Array(cols * rows);
  for (const p of points) {
    const cx = Math.floor(p.x / CELL) + 1;
    const cy = Math.floor(p.y / CELL) + 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < cols && y >= 0 && y < rows) occ[y * cols + x] = 1;
      }
    }
  }
  return { occ, cols, rows };
}

function rectHits(o, left, top, w, h) {
  const c0 = Math.max(0, Math.floor(left / CELL));
  const c1 = Math.min(o.cols - 1, Math.floor((left + w) / CELL));
  const r0 = Math.max(0, Math.floor(top / CELL));
  const r1 = Math.min(o.rows - 1, Math.floor((top + h) / CELL));
  let n = 0;
  for (let r = r0; r <= r1; r++) {
    const base = r * o.cols;
    for (let c = c0; c <= c1; c++) n += o.occ[base + c];
  }
  return n;
}

export function createRouteCard({ root, leader, onClose }) {
  const closeBtn = root.querySelector('.rc-close');
  if (closeBtn) closeBtn.addEventListener('click', () => onClose && onClose());
  let w = 0;
  let h = 0;
  let last = null;
  let lastRect = null;

  function setHtml(sel, html) {
    const n = root.querySelector(sel);
    if (n) n.innerHTML = html;
  }

  function measure() {
    const r = root.getBoundingClientRect();
    w = r.width;
    h = r.height;
  }

  function show(spec) {
    setHtml('.rc-idx', esc(spec.indexLabel || ''));
    setHtml('.rc-name', esc(spec.name || ''));
    setHtml('.rc-meta', esc(spec.meta || ''));
    let rows = '';
    for (const r of spec.rows || []) {
      rows += '<div class="rc-row"><span class="k">' + esc(r.k) + '</span><span class="v">' + esc(r.v) + '</span></div>';
    }
    setHtml('.rc-rows', rows);

    let peaks = '';
    if (spec.peaksRule) {
      peaks += '<div class="rc-sec"><span>沿线具名山峰</span><span class="rc-rule">' + esc(spec.peaksRule || '') + '</span></div>';
      const list = spec.peaks || [];
      for (const p of list) {
        peaks +=
          '<div class="rc-peak"><span class="pn">' + esc(p.name) + '</span>' +
          '<span class="pe">' + (p.eleM == null ? '—' : esc(p.eleM) + ' m') + '</span>' +
          '<span class="pt">' +
          (p.demFilled ? '<span class="pb">DEM 补齐</span>' : '') +
          (p.borderline ? '<span class="pb">区界附近</span>' : '') +
          (p.inBeijing === false ? '<span class="pb">市界外</span>' : '') +
          '</span></div>';
      }
      if (!list.length) peaks += '<div class="rc-more">该范围内无具名山峰</div>';
      else if (spec.peaksMore > 0) peaks += '<div class="rc-more">另有 ' + esc(spec.peaksMore) + ' 座在范围内</div>';
    }
    setHtml('.rc-peaks', peaks);

    let safety = '<div class="rc-sec"><span>安全与合规提示</span></div>';
    for (const s of spec.safety || []) safety += '<div class="rc-safe">' + esc(s) + '</div>';
    setHtml('.rc-safety', safety);
    setHtml('.rc-src', esc(spec.source || ''));

    root.hidden = false;
    measure();
    last = null;
    lastRect = null;
  }

  function hide() {
    root.hidden = true;
    if (leader) leader.style.display = 'none';
    last = null;
    lastRect = null;
  }

  function evaluate(c, anchor, rects, occ, vw, vh) {
    const cl = Math.min(Math.max(c.left, MARGIN), Math.max(vw - w - MARGIN, MARGIN));
    const ct = Math.min(Math.max(c.top, MARGIN), Math.max(vh - h - MARGIN, MARGIN));
    const r = { left: cl, top: ct, right: cl + w, bottom: ct + h };
    let hud = 0;
    for (const a of rects) hud += overlapArea(r, a);
    const hit = rectHits(occ, cl, ct, w, h);
    let anchorIn = 0;
    let dist = 0;
    if (anchor && anchor.visible) {
      if (anchor.x > r.left - 4 && anchor.x < r.right + 4 && anchor.y > r.top - 4 && anchor.y < r.bottom + 4) anchorIn = 1;
      dist = Math.hypot(Math.max(Math.abs(anchor.x - (cl + w / 2)) - w / 2, 0), Math.max(Math.abs(anchor.y - (ct + h / 2)) - h / 2, 0));
    }
    const penalty = hud * 4 + hit * 60 + anchorIn * 5000 + dist * 0.35 + (c.order || 0) * 24;
    return { name: c.name, rect: r, penalty, hud, hit, anchorIn, dist };
  }

  function place({ anchor, vw, vh, avoid, routePoints }) {
    if (root.hidden) return;
    if (!w || !h) measure();
    const rects = avoid || [];
    const occ = buildOccupancy(routePoints || [], vw, vh);
    const cands = [];
    const add = (name, left, top, order) => cands.push({ name, left, top, order });
    if (anchor && anchor.visible) {
      add('right', anchor.x + GAP, anchor.y - h / 2, 0);
      add('left', anchor.x - GAP - w, anchor.y - h / 2, 1);
      add('right-top', anchor.x + GAP, anchor.y - h + 24, 2);
      add('left-top', anchor.x - GAP - w, anchor.y - h + 24, 3);
      add('right-bottom', anchor.x + GAP, anchor.y - 24, 4);
      add('left-bottom', anchor.x - GAP - w, anchor.y - 24, 5);
      add('top', anchor.x - w / 2, anchor.y - GAP - h, 6);
      add('bottom', anchor.x - w / 2, anchor.y + GAP, 7);
    }
    // 全视口网格候选：锚点周围放不下时，在别处找一块不压线路的空地
    for (let top = MARGIN; top <= vh - h - MARGIN; top += STEP) {
      for (let left = MARGIN; left <= vw - w - MARGIN; left += STEP) add('grid', left, top, 8);
    }
    if (!cands.length) add('fallback', MARGIN + 262, 150, 9);

    let best = null;
    for (const c of cands) {
      const e = evaluate(c, anchor, rects, occ, vw, vh);
      if (!best || e.penalty < best.penalty) best = e;
    }
    // 迟滞：上一帧位置若不比最优差太多，就保持不动（避免相机微动时卡片跳动）
    if (lastRect) {
      const keep = evaluate({ name: last.name || 'keep', left: lastRect.left, top: lastRect.top, order: 0 }, anchor, rects, occ, vw, vh);
      if (keep.penalty <= best.penalty * 1.05 + 30) best = Object.assign(keep, { name: last.name || 'keep' });
    }
    lastRect = best.rect;
    // 精确计数：实际落在卡片内的线路采样点数（严格口径，与验收脚本的 DOM 实测一致）；
    // 另给含 6 px 余量（线宽）的计数，供排查贴边情况。占用栅格只用于搜索，是保守估计。
    let exact = 0;
    let inflated = 0;
    for (const p of routePoints || []) {
      if (p.x > best.rect.left && p.x < best.rect.right && p.y > best.rect.top && p.y < best.rect.bottom) exact++;
      if (p.x > best.rect.left - 6 && p.x < best.rect.right + 6 && p.y > best.rect.top - 6 && p.y < best.rect.bottom + 6) inflated++;
    }

    root.style.transform = 'translate(' + best.rect.left.toFixed(1) + 'px,' + best.rect.top.toFixed(1) + 'px)';

    if (leader) {
      const line = leader.querySelector('line');
      const dot = leader.querySelector('circle');
      if (anchor && anchor.visible && line && dot) {
        leader.style.display = 'block';
        const r = best.rect;
        const tx = Math.min(Math.max(anchor.x, r.left), r.right);
        const ty = Math.min(Math.max(anchor.y, r.top), r.bottom);
        line.setAttribute('x1', anchor.x.toFixed(1));
        line.setAttribute('y1', anchor.y.toFixed(1));
        line.setAttribute('x2', tx.toFixed(1));
        line.setAttribute('y2', ty.toFixed(1));
        dot.setAttribute('cx', anchor.x.toFixed(1));
        dot.setAttribute('cy', anchor.y.toFixed(1));
      } else {
        leader.style.display = 'none';
      }
    }

    last = {
      visible: true,
      side: best.name,
      rect: best.rect,
      anchor: anchor && anchor.visible ? { x: anchor.x, y: anchor.y } : null,
      overlapHud: best.hud,
      overlapRoutePoints: exact,
      overlapRoutePointsInflated: inflated,
      overlapRouteCells: best.hit,
      anchorInside: best.anchorIn === 1,
      inViewport: best.rect.left >= -0.5 && best.rect.top >= -0.5 && best.rect.right <= vw + 0.5 && best.rect.bottom <= vh + 0.5,
    };
  }

  function state() {
    if (root.hidden) return { visible: false };
    const r = root.getBoundingClientRect();
    const base = last || { visible: true };
    return Object.assign({}, base, {
      rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      w: r.width,
      h: r.height,
      inViewport: r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5,
    });
  }

  return { show, hide, place, state, measure };
}
