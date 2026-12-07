// HUD：控件绑定、读数、色带图例、分区列表与详情面板。
export function createHud(opts) {
  const $ = (id) => document.getElementById(id);
  const el = {
    exag: $('exag'), exagV: $('exag-v'),
    interval: $('interval'),
    linewidth: $('linewidth'), linewidthV: $('linewidth-v'),
    legendBar: $('legend-bar'), legendScale: $('legend-scale'),
    lgMinor: $('lg-minor'), lgMajor: $('lg-major'),
    rLon: $('r-lon'), rLat: $('r-lat'), rElev: $('r-elev'), rDist: $('r-dist'),
    rSlope: $('r-slope'), rExag: $('r-exag'),
    list: $('district-list'), tint: $('tint'),
    isolateBtn: $('isolate-btn'), cityBtn: $('city-btn'),
    peaksToggle: $('peaks-toggle'), hydroToggle: $('hydro-toggle'), perf: $('perf'),
    weather: $('weather'), hour: $('hour'), hourV: $('hour-v'), season: $('season'), play: $('play'),
    rSun: $('r-sun'), rAz: $('r-az'), legendForms: $('legend-forms'),
    scDot: $('sc-dot'), faceSun: $('face-sun'),
    cloudsToggle: $('clouds-toggle'), birdsToggle: $('birds-toggle'), seaToggle: $('sea-toggle'), seaAlt: $('sea-alt'), seaAltV: $('sea-alt-v'),
    info: $('district-info'), infoName: $('info-name'), infoArea: $('info-area'),
    infoMax: $('info-max'), infoPeak: $('info-peak'), infoPeaks: $('info-peaks'),
    infoEn: $('info-en'), infoSrc: $('info-src'),
    loader: $('loader'), loaderFill: $('loader-fill'), loaderText: $('loader-text'),
    status: $('status-line'),
  };

  // ---- 控件 ----
  const fireExag = () => {
    const v = Number(el.exag.value);
    el.exagV.textContent = `×${v.toFixed(1)}`;
    el.rExag.textContent = `×${v.toFixed(1)}`;
    opts.onExag?.(v);
  };
  el.exag.addEventListener('input', fireExag);

  const fireInterval = () => {
    const v = Number(el.interval.value);
    el.lgMinor.textContent = `${v} m`;
    el.lgMajor.textContent = `${v * 5} m`;
    opts.onInterval?.(v);
  };
  el.interval.addEventListener('change', fireInterval);

  const fireWidth = () => {
    const v = Number(el.linewidth.value);
    el.linewidthV.textContent = `${v.toFixed(1)} px`;
    opts.onLineWidth?.(v);
  };
  el.linewidth.addEventListener('input', fireWidth);

  el.tint.addEventListener('change', () => opts.onTint?.(el.tint.checked));
  el.peaksToggle?.addEventListener('change', () => opts.onPeaks?.(el.peaksToggle.checked));
  el.hydroToggle?.addEventListener('change', () => opts.onHydro?.(el.hydroToggle.checked));
  el.perf?.addEventListener('change', () => opts.onPerf?.(el.perf.value));
  el.weather?.addEventListener('change', () => opts.onWeather?.(el.weather.value));
  el.hour?.addEventListener('input', () => opts.onHour?.(Number(el.hour.value)));
  el.season?.addEventListener('change', () => opts.onSeason?.(el.season.value));
  el.play?.addEventListener('click', () => opts.onPlay?.(el.play.getAttribute('aria-pressed') !== 'true'));
  el.faceSun?.addEventListener('click', () => opts.onFaceSun?.());
  el.cloudsToggle?.addEventListener('change', () => opts.onClouds?.(el.cloudsToggle.checked));
  el.birdsToggle?.addEventListener('change', () => opts.onBirds?.(el.birdsToggle.checked));
  el.seaToggle?.addEventListener('change', () => opts.onSea?.(el.seaToggle.checked));
  el.seaAlt?.addEventListener('input', () => opts.onSeaAlt?.(Number(el.seaAlt.value)));
  el.isolateBtn.addEventListener('click', () => opts.onIsolate?.());
  el.cityBtn.addEventListener('click', () => opts.onCity?.());

  // ---- 色带图例 ----
  function buildLegend(cfg, domain) {
    const [lo, hi] = domain;
    const pct = (v) => ((v - lo) / (hi - lo)) * 100;
    const stops = cfg.bands.map((b) => `${b.c} ${pct(b.e).toFixed(2)}%`).join(', ');
    el.legendBar.style.background = `linear-gradient(90deg, ${stops})`;
    const ticks = [lo, 500, 1200, 1900, hi];
    el.legendScale.innerHTML = '';
    for (const t of ticks) {
      const s = document.createElement('span');
      s.textContent = `${Math.round(t)}`;
      s.style.left = `${pct(t).toFixed(2)}%`;
      el.legendScale.appendChild(s);
    }
    // 地貌分段：平原 / 丘陵 / 山脉（与着色器的色带分段一致）
    if (el.legendForms) {
      el.legendForms.innerHTML = '';
      for (const f of cfg.landforms || []) {
        const s = document.createElement('span');
        const n = document.createElement('b');
        n.textContent = f.name;
        s.appendChild(n);
        s.appendChild(document.createTextNode(f.range || ''));
        el.legendForms.appendChild(s);
      }
    }
  }

  function setWeatherLabel({ preset, hour, season, playing }) {
    if (el.weather && preset) el.weather.value = preset;
    if (el.hour && hour != null) el.hour.value = String(hour);
    if (el.hourV && hour != null) {
      const h = Math.floor(hour) % 24;
      const m = Math.round((hour - Math.floor(hour)) * 60);
      el.hourV.textContent = String(h).padStart(2, '0') + ':' + String(m === 60 ? 0 : m).padStart(2, '0');
    }
    if (el.season && season) el.season.value = season;
    if (el.play && playing != null) {
      el.play.setAttribute('aria-pressed', String(!!playing));
      el.play.textContent = playing ? '时间流动：开' : '时间流动：关';
    }
  }

  // 太阳罗盘：相对当前视角的太阳方位（0° = 正前方 = 罗盘上方）
  function setSunCompass(relDeg) {
    if (!el.scDot) return;
    el.scDot.style.transform = `rotate(${relDeg.toFixed(1)}deg) translateY(-17px)`;
    el.scDot.style.opacity = '1';
  }

  function setSunReadout(alt, az, azLabel) {
    if (el.rSun) el.rSun.textContent = alt == null ? '—' : `${alt.toFixed(1)}°`;
    if (el.rAz) el.rAz.textContent = az == null ? '—' : `${az.toFixed(0)}° ${azLabel || ''}`.trim();
  }

  // ---- 分区列表 ----
  function buildDistrictList(districts, onSelect) {
    el.list.innerHTML = '';
    for (const d of districts) {
      const li = document.createElement('li');
      li.className = 'district-item';
      li.dataset.index = String(d.index);
      li.innerHTML = `
        <i class="swatch" style="background:${d.color}"></i>
        <span class="dname">${d.name}</span>`;
      li.title = `${d.nameEn} · 面积 ${d.stats.area_km2_computed.toFixed(1)} km² · DEM 最高 ${d.stats.max_m.toFixed(1)} m · 具名最高峰 ${d.stats.highest_peak_name ?? '—'}`;
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.setAttribute('aria-pressed', 'false');
      li.addEventListener('click', () => onSelect(d.index));
      li.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(d.index);
        }
      });
      el.list.appendChild(li);
    }
  }

  function setSelectedDistrict(index) {
    for (const li of el.list.children) {
      const on = Number(li.dataset.index) === index;
      li.classList.toggle('active', on);
      li.setAttribute('aria-pressed', String(on));
    }
    el.isolateBtn.disabled = !index;
    if (!el.isolateBtn.dataset.isolated) {
      el.isolateBtn.textContent = index ? `抽离 ${el.list.querySelector(`.district-item[data-index="${index}"] .dname`)?.textContent ?? ''}` : '抽离本区';
    }
  }

  function setDistrictInfo(d) {
    if (!d) {
      el.info.hidden = true;
      return;
    }
    el.info.hidden = false;
    el.infoName.textContent = d.name;
    el.infoArea.textContent = `${d.stats.area_km2_computed.toFixed(1)} km²`;
    el.infoMax.textContent = `${d.stats.max_m.toFixed(1)} m`;
    el.infoPeak.textContent = d.stats.highest_peak_name
      ? `${d.stats.highest_peak_name} · ${d.stats.highest_peak_m.toFixed(1)} m`
      : '区内无具名山峰';
    el.infoPeaks.textContent = `${d.stats.peak_count}`;
    el.infoEn.textContent = d.nameEn;
    el.infoSrc.textContent = `OSM relation ${d.osmRelationId}`;
  }

  function setReadout({ lon, lat, elev, district, slope }) {
    el.rLon.textContent = lon == null ? '—' : `${lon.toFixed(4)}° E`;
    el.rLat.textContent = lat == null ? '—' : `${lat.toFixed(4)}° N`;
    el.rElev.textContent = elev == null ? '—' : `${elev.toFixed(1)} m`;
    el.rDist.textContent = district || '—';
    el.rSlope.textContent = slope == null ? '—' : `${slope.toFixed(1)}°`;
  }

  // 左侧两块面板不重叠：分区面板的最大高度按控制面板的实际顶边计算（窗口任意高度都成立）
  function layoutLeftPanels() {
    const d = document.querySelector('.hud-districts');
    const c = document.querySelector('.hud-controls');
    if (!d || !c) return;
    const dt = d.getBoundingClientRect().top;
    const ct = c.getBoundingClientRect().top;
    if (dt <= 0 && ct <= 0) return; // 窄屏下两块面板被隐藏
    const avail = Math.max(150, ct - dt - 14);
    d.style.maxHeight = avail + 'px';
    d.classList.toggle('compact', avail < 400);
  }

  function setStatus(text) {
    if (el.status) el.status.textContent = text;
  }

  function setLoader(fraction, text) {
    if (el.loaderFill) el.loaderFill.style.width = `${Math.round(fraction * 100)}%`;
    if (el.loaderText && text) el.loaderText.textContent = text;
  }

  function hideLoader() {
    el.loader.classList.add('done');
    setTimeout(() => { el.loader.style.display = 'none'; }, 700);
  }

  function showError(msg) {
    el.loaderText.textContent = msg;
    el.loaderText.classList.add('error');
    el.loaderFill.style.background = '#f0a8a8';
  }

  return {
    el,
    buildLegend,
    buildDistrictList,
    setSelectedDistrict,
    setDistrictInfo,
    setReadout,
    setStatus,
    setLoader,
    hideLoader,
    showError,
    setExagLabel(v) {
      el.exag.value = String(v);
      el.exagV.textContent = `×${v.toFixed(1)}`;
      el.rExag.textContent = `×${v.toFixed(1)}`;
    },
    setIntervalLabel(v) {
      el.interval.value = String(v);
      el.lgMinor.textContent = `${v} m`;
      el.lgMajor.textContent = `${v * 5} m`;
    },
    setTintChecked(v) { el.tint.checked = !!v; },
    setOverlayToggles({ peaks, hydro, perf }) {
      if (el.peaksToggle && peaks != null) el.peaksToggle.checked = !!peaks;
      if (el.hydroToggle && hydro != null) el.hydroToggle.checked = !!hydro;
      if (el.perf && perf) el.perf.value = perf;
    },
    setIsolateLabel(text) { el.isolateBtn.textContent = text; },
    layoutLeftPanels,
    setWeatherLabel,
    setSkyToggles({ clouds, birds, sea, seaAlt }) {
      if (el.cloudsToggle && clouds != null) el.cloudsToggle.checked = !!clouds;
      if (el.birdsToggle && birds != null) el.birdsToggle.checked = !!birds;
      if (el.seaToggle && sea != null) el.seaToggle.checked = !!sea;
      if (el.seaAlt && seaAlt != null) el.seaAlt.value = String(seaAlt);
      if (el.seaAltV && seaAlt != null) el.seaAltV.textContent = `${Math.round(seaAlt)} m`;
    },
    setSunReadout,
    setSunCompass,
  };
}
