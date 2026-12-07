// 天气系统：预设参数 + 平滑插值。
// 说明：这是「按天文公式与艺术化参数模拟的天气」，不是实时气象数据；界面已标注。
// 参数含义：
//  cloud   云量 0–1（驱动云影与太阳圆盘可见度）
//  direct  直射光透过率（晴 1，阴天接近 0）
//  ambient 环境光（天光）强度
//  fog     雾距离缩放（>1 更近、更浓）
//  wet     地表湿润 0–1（雨后反光增强、整体压暗）
//  snow    积雪 0–1（高海拔与缓坡变白、高光增强）
//  sat     饱和度缩放
//  wind    云影移动速度倍率
//  precip  降水类型：null / 'rain' / 'snow'
export const WEATHER_PRESETS = {
  clear: { label: '晴', cloud: 0.0, direct: 1.0, ambient: 0.5, fog: 1.0, wet: 0.0, snow: 0.0, sat: 1.0, wind: 0.6, precip: null },
  cloudy: { label: '多云', cloud: 0.5, direct: 0.62, ambient: 0.6, fog: 1.0, wet: 0.0, snow: 0.0, sat: 0.95, wind: 1.0, precip: null },
  overcast: { label: '阴', cloud: 0.92, direct: 0.16, ambient: 0.74, fog: 1.15, wet: 0.0, snow: 0.0, sat: 0.8, wind: 0.8, precip: null },
  rain: { label: '雨', cloud: 0.95, direct: 0.1, ambient: 0.7, fog: 1.6, wet: 0.8, snow: 0.0, sat: 0.75, wind: 1.4, precip: 'rain' },
  snow: { label: '雪', cloud: 0.9, direct: 0.22, ambient: 0.85, fog: 1.8, wet: 0.0, snow: 0.75, sat: 0.6, wind: 0.9, precip: 'snow' },
  fog: { label: '雾', cloud: 0.6, direct: 0.35, ambient: 0.8, fog: 3.2, wet: 0.2, snow: 0.0, sat: 0.7, wind: 0.3, precip: null },
};

const NUM_KEYS = ['cloud', 'direct', 'ambient', 'fog', 'wet', 'snow', 'sat', 'wind'];

export function createWeather({ preset = 'clear', instant = false } = {}) {
  const target = { ...WEATHER_PRESETS[preset] || WEATHER_PRESETS.clear };
  const cur = { ...target };
  let key = WEATHER_PRESETS[preset] ? preset : 'clear';

  function setPreset(k, { instant: now = false } = {}) {
    if (!WEATHER_PRESETS[k]) return false;
    key = k;
    Object.assign(target, WEATHER_PRESETS[k]);
    if (now) Object.assign(cur, target);
    return true;
  }

  function update(dt, { instant = false } = {}) {
    const k = instant ? 1 : 1 - Math.exp(-dt * 2.2);
    for (const n of NUM_KEYS) cur[n] += (target[n] - cur[n]) * k;
    cur.precip = target.precip;
    return cur;
  }

  return {
    get key() { return key; },
    get label() { return (WEATHER_PRESETS[key] || {}).label || key; },
    get params() { return cur; },
    get target() { return target; },
    setPreset,
    update,
  };
}
