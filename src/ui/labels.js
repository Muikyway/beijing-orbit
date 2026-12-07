// 屏幕投影标注层：把三维坐标投影到屏幕，按优先级贪心避让。
// M3 用于线路起终点与里程桩；M5 的山峰 / 山脉 / 水系标注复用同一实例与同一套避让规则。
import * as THREE from 'three';

export function createLabelLayer(container) {
  const items = new Map();
  const v = new THREE.Vector3();
  let reserved = []; // HUD 面板占位矩形，标注不与之重叠（避让主视线）
  let routeRects = []; // 选中线路主体的屏幕占用矩形：山峰 / 水系标注不压线路，线路自己的标注不受影响

  function set(id, spec) {
    let it = items.get(id);
    if (!it) {
      const el = document.createElement('div');
      el.className = 'label';
      container.appendChild(el);
      it = { id, el, world: new THREE.Vector3(), w: 0, h: 0, dirty: true, html: null, shown: false };
      items.set(id, it);
    }
    if (spec.html !== undefined && spec.html !== it.html) {
      it.el.innerHTML = spec.html;
      it.html = spec.html;
      it.dirty = true;
    }
    if (spec.cls !== undefined) it.el.className = `label ${spec.cls}`;
    if (spec.world) it.world.copy(spec.world);
    if (spec.priority !== undefined) it.priority = spec.priority;
    if (spec.group !== undefined) it.group = spec.group;
    if (spec.maxDist !== undefined) it.maxDist = spec.maxDist;
    if (spec.minDist !== undefined) it.minDist = spec.minDist;
    if (spec.avoid !== undefined) it.avoid = spec.avoid;
    return it;
  }

  function remove(id) {
    const it = items.get(id);
    if (it) {
      it.el.remove();
      items.delete(id);
    }
  }

  function clear(group) {
    for (const [id, it] of [...items]) {
      if (!group || it.group === group) {
        it.el.remove();
        items.delete(id);
      }
    }
  }

  function hide(it) {
    if (it.shown) {
      it.el.style.visibility = 'hidden';
      it.shown = false;
    }
  }

  function setReservedRects(rects) {
    reserved = rects || [];
  }

  function setRouteRects(rects) {
    routeRects = rects || [];
  }

  function update(camera, width, height) {
    const candidates = [];
    for (const it of items.values()) {
      v.copy(it.world);
      const dist = v.distanceTo(camera.position);
      v.project(camera);
      const behind = v.z > 1 || v.z < -1;
      const x = (v.x * 0.5 + 0.5) * width;
      const y = (-v.y * 0.5 + 0.5) * height;
      const onScreen = !behind && x > -60 && x < width + 60 && y > -20 && y < height + 40;
      const inRange = dist >= (it.minDist ?? 0) && dist <= (it.maxDist ?? Infinity);
      if (!onScreen || !inRange) {
        hide(it);
        continue;
      }
      if (it.dirty) {
        it.w = it.el.offsetWidth;
        it.h = it.el.offsetHeight;
        it.dirty = false;
      }
      candidates.push({ it, x, y });
    }
    candidates.sort((a, b) => (b.it.priority ?? 0) - (a.it.priority ?? 0));
    const placed = reserved.slice();
    for (const { it, x, y } of candidates) {
      // 线路自身的标注（起终点 / 里程桩 / 游标）本来就贴在线上，不避让线路占用矩形
      const avoidRoute = it.group !== 'route' && it.group !== 'cursor' && routeRects.length > 0;
      // 依次尝试：点上方 → 下方 → 右侧 → 左侧；都放不下才隐藏
      const anchors = [
        [x - it.w / 2, y - it.h - 8],
        [x - it.w / 2, y + 8],
        [x + 8, y - it.h / 2],
        [x - it.w - 8, y - it.h / 2],
      ];
      let chosen = null;
      for (const [left, top] of anchors) {
        let ok = true;
        if (it.avoid !== false) {
          for (const r of placed) {
            if (left < r.right && left + it.w > r.left && top < r.bottom && top + it.h > r.top) {
              ok = false;
              break;
            }
          }
          if (ok && avoidRoute) {
            for (const r of routeRects) {
              if (left < r.right && left + it.w > r.left && top < r.bottom && top + it.h > r.top) {
                ok = false;
                break;
              }
            }
          }
        }
        if (ok) {
          chosen = [left, top];
          break;
        }
      }
      if (!chosen) {
        hide(it);
        continue;
      }
      const [left, top] = chosen;
      placed.push({ left, top, right: left + it.w, bottom: top + it.h });
      it.el.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
      if (!it.shown) {
        it.el.style.visibility = 'visible';
        it.shown = true;
      }
    }
  }

  return {
    set,
    remove,
    clear,
    update,
    setReservedRects,
    setRouteRects,
    size: () => items.size,
    ids: () => [...items.keys()],
  };
}
