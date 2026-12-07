// 线路面板：线路列表、选中线路的数字、分段（chain）列表与主链判定说明。
// 所有数字都直接读 routes_analysis.json（经 data/routes.js 挂载），面板不做任何重算。
const fmt = {
  km: (v) => `${v.toFixed(3)} km`,
  km2: (v) => `${v.toFixed(2)} km`,
  m1: (v) => `${v.toFixed(1)} m`,
  range: (r) => `${Math.round(r[0])} – ${Math.round(r[1])} m`,
};

const ROLE_LABEL = { main: '主链', link: '支线/联络线', detached: '未连通' };

export function createRoutesPanel({ onSelect, onSelectChain, onClear }) {
  const $ = (id) => document.getElementById(id);
  const el = {
    panel: $('routes-panel'),
    sub: $('routes-sub'),
    list: $('route-list'),
    detail: $('route-detail'),
    dName: $('rd-name'),
    dTotal: $('rd-total'),
    dAscent: $('rd-ascent'),
    dElev: $('rd-elev'),
    dDistricts: $('rd-districts'),
    dMain: $('rd-main'),
    dRoles: $('rd-roles'),
    dChains: $('rd-chains'),
    dSrc: $('rd-src'),
    dNote: $('rd-note'),
    infoRoutes: $('info-routes'),
  };
  let routes = [];
  let selectedId = 0;
  let selectedChain = -1;

  function setRoutes(list) {
    routes = list;
    el.list.innerHTML = '';
    for (const r of routes) {
      const li = document.createElement('li');
      li.className = 'route-item';
      li.dataset.id = String(r.id);
      li.innerHTML = `
        <i class="swatch"></i>
        <span class="rname">${r.name}</span>
        <span class="rmeta">${fmt.km2(r.analysis.total_length_km ?? 0)}</span>`;
      li.title = `${r.name} · OSM relation ${r.id} · ${r.chains.length} 段`;
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.setAttribute('aria-pressed', 'false');
      const act = () => {
        if (selectedId === r.id && selectedChain < 0) onClear?.();
        else onSelect?.(r.id);
      };
      li.addEventListener('click', act);
      li.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          act();
        }
      });
      el.list.appendChild(li);
    }
    el.sub.textContent = `${routes.length} 条 · 点击定位`;
    render();
  }

  function render() {
    for (const li of el.list.children) {
      const on = Number(li.dataset.id) === selectedId;
      li.classList.toggle('active', on);
      li.setAttribute('aria-pressed', String(on));
    }
    const route = routes.find((r) => r.id === selectedId);
    if (!route) {
      el.detail.hidden = true;
      return;
    }
    const a = route.analysis;
    el.detail.hidden = false;
    el.dName.innerHTML = `${route.name} <span class="rd-id">OSM relation ${route.id}</span>`;
    el.dTotal.textContent = fmt.km(a.total_length_km ?? 0);
    el.dAscent.textContent = a.total_ascent_range_m ? fmt.range(a.total_ascent_range_m) : '—';
    el.dElev.textContent = a.max_elev_m == null ? '—' : `${fmt.m1(a.max_elev_m)} / ${fmt.m1(a.min_elev_m ?? 0)}`;
    el.dDistricts.textContent = Object.entries(a.length_by_district_km || {})
      .map(([name, km]) => `${name} ${fmt.km2(km)}`)
      .join(' · ') || '—';

    const main = route.chains.find((c) => c.index === route.mainIndex);
    el.dMain.textContent = main
      ? `#${main.index} · ${fmt.km(main.detail?.length_km ?? main.lengthKm)}`
      : '—';
    const roles = { main: 0, link: 0, detached: 0 };
    for (const c of route.chains) roles[c.role]++;
    el.dRoles.textContent = `${roles.link} 段 / ${roles.detached} 段（共 ${route.chains.length} 段）`;

    el.dChains.innerHTML = '';
    for (const c of route.chains) {
      const d = c.detail;
      const row = document.createElement('div');
      row.className = `chain-row role-${c.role}${c.index === selectedChain ? ' active' : ''}`;
      row.dataset.index = String(c.index);
      const len = d ? fmt.km(d.length_km) : fmt.km(c.lengthKm);
      const asc = d?.ascent_range_m ? `爬升 ${fmt.range(d.ascent_range_m)}` : '爬升 —';
      const max = d?.max_elev_m != null ? `最高 ${fmt.m1(d.max_elev_m)}` : '';
      const meta = [asc, max, d?.district].filter(Boolean).join(' · ');
      row.innerHTML = `
        <span class="c-idx">#${c.index}</span>
        <span class="c-role">${ROLE_LABEL[c.role]}</span>
        <span class="c-len">${len}</span>
        <span class="c-meta">${meta}</span>`;
      row.title = `#${c.index} ${ROLE_LABEL[c.role]} · ${len} · ${meta}（点击单独高亮该段）`;
      row.addEventListener('click', () => onSelectChain?.(route.id, c.index));
      el.dChains.appendChild(row);
    }

    el.dSrc.textContent = `${route.license}${route.osmLastModified ? ` · OSM 版本 ${route.osmVersion}（${route.osmLastModified.slice(0, 10)}）` : ''}`;
    el.dNote.textContent = a.note || '';
  }

  function setSelected(routeId, chainIndex = -1) {
    selectedId = routeId || 0;
    selectedChain = chainIndex ?? -1;
    render();
  }

  // 区面板的「境内线路」：里程取自分析结果的 length_by_district_km
  function setDistrictRoutes(districtName, list) {
    if (!el.infoRoutes) return;
    if (!districtName) {
      el.infoRoutes.textContent = '—';
      return;
    }
    const hits = list
      .map((r) => ({ r, km: r.lengthInDistrict(districtName) }))
      .filter((x) => x.km > 0);
    el.infoRoutes.textContent = hits.length
      ? hits.map((x) => `${x.r.name} ${fmt.km2(x.km)}`).join(' · ')
      : '无';
  }

  return { el, setRoutes, setSelected, setDistrictRoutes, render };
}
