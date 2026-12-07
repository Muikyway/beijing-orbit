// 太阳位置：按日期与北京时间计算北京（39.9042°N, 116.4074°E）的太阳高度角与方位角。
// 公式：NOAA 简化算法——儒略日 → 平黄经 / 平近点角 → 视黄经 → 赤纬；真太阳时 → 时角 → 地平坐标。
// 用途：驱动地形日照方向、山体投影长度、太阳色温与天空亮度。这是「按天文公式计算的模拟日照」，不是实时气象数据。
//
// 世界坐标约定：x 向东、z 向南（北 = -z）、y 向上。

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const sin = (d) => Math.sin(d * RAD);
const cos = (d) => Math.cos(d * RAD);
const tan = (d) => Math.tan(d * RAD);

export const BEIJING = { lat: 39.9042, lon: 116.4074, tz: 8 };

// 常用节气（近似日期，用于界面上的「季节」选择）
export const SEASONS = {
  spring: { label: '春分', month: 3, day: 20 },
  summer: { label: '夏至', month: 6, day: 21 },
  autumn: { label: '秋分', month: 9, day: 23 },
  winter: { label: '冬至', month: 12, day: 22 },
};

function julianDay(year, month, day, utcHours) {
  let Y = year;
  let M = month;
  if (M <= 2) {
    Y -= 1;
    M += 12;
  }
  const A = Math.floor(Y / 100);
  const B = 2 - A + Math.floor(A / 4);
  const jd0 = Math.floor(365.25 * (Y + 4716)) + Math.floor(30.6001 * (M + 1)) + day + B - 1524.5;
  return jd0 + utcHours / 24;
}

// 太阳色温随高度角变化：地平线附近偏橙红，高空偏白
function sunColor(altDeg) {
  const stops = [
    [-6, [1.0, 0.42, 0.22]],
    [0, [1.0, 0.52, 0.28]],
    [6, [1.0, 0.72, 0.46]],
    [15, [1.0, 0.89, 0.74]],
    [35, [1.0, 0.97, 0.92]],
    [90, [1.0, 1.0, 1.0]],
  ];
  if (altDeg <= stops[0][0]) return stops[0][1].slice();
  for (let i = 1; i < stops.length; i++) {
    if (altDeg <= stops[i][0]) {
      const t = (altDeg - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
      const a = stops[i - 1][1];
      const b = stops[i][1];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
  }
  return stops[stops.length - 1][1].slice();
}

export function sunPosition({ year = 2026, month = 3, day = 20, hour = 12, lat = BEIJING.lat, lon = BEIJING.lon, tz = BEIJING.tz } = {}) {
  const jd = julianDay(year, month, day, hour - tz);
  const T = (jd - 2451545.0) / 36525;
  const L0 = (((280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360) + 360) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const ecc = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C =
    (1.914602 - T * (0.004817 + 0.000014 * T)) * sin(M) +
    (0.019993 - 0.000101 * T) * sin(2 * M) +
    0.000289 * sin(3 * M);
  const trueLong = L0 + C;
  const eps = 23.439291 - 0.0130042 * T;
  const dec = Math.asin(sin(eps) * sin(trueLong)) * DEG;
  // 均时差（分钟）
  const y = Math.pow(tan(eps / 2), 2);
  const eqTime =
    4 *
    DEG *
    (y * sin(2 * L0) -
      2 * ecc * sin(M) +
      4 * ecc * y * sin(M) * cos(2 * L0) -
      0.5 * y * y * sin(4 * L0) -
      1.25 * ecc * ecc * sin(2 * M));
  // 真太阳时（分钟）与时角（度）：东经为正
  const trueSolarMin = ((((hour * 60 + eqTime + 4 * lon - 60 * tz) % 1440) + 1440) % 1440);
  const ha = trueSolarMin / 4 - 180;
  const alt = Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(ha)) * DEG;
  // 方位角：自北顺时针（正南 = 180°）
  let az = Math.atan2(sin(ha), cos(ha) * sin(lat) - tan(dec) * cos(lat)) * DEG + 180;
  az = ((az % 360) + 360) % 360;
  const ca = cos(alt);
  // 大气质量（Kasten–Young）与直射透过率
  const airmass = alt > -1 ? 1 / (sin(Math.max(alt, 0.5)) + 0.50572 * Math.pow(Math.max(alt, 0.5) + 6.07995, -1.6364)) : 40;
  const transmittance = alt > 0 ? Math.pow(0.7, Math.pow(airmass, 0.678)) : 0;
  const dayFactor = Math.min(Math.max((alt + 6) / 12, 0), 1); // 民用曙暮光：-6° → 0，+6° → 1
  return {
    alt,
    az,
    dec,
    eqTime,
    airmass,
    transmittance,
    dayFactor,
    color: sunColor(alt),
    dir: { x: sin(az) * ca, y: sin(alt), z: -cos(az) * ca },
  };
}

// 方位角 → 中文八方位
export function azimuthLabel(az) {
  const names = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  return names[Math.round(az / 45) % 8];
}

// 时刻（小时，可带小数）→ HH:MM
export function hourLabel(hour) {
  const h = Math.floor(hour) % 24;
  const m = Math.round((hour - Math.floor(hour)) * 60);
  return String(h).padStart(2, '0') + ':' + String(m === 60 ? 0 : m).padStart(2, '0');
}
