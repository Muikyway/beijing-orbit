// 全局可调参数：改动这里不需要动着色器。
export const CONFIG = {
  // 高度图尺寸：4096 观感更细腻，2048 加载更快（?res=2048 可覆盖）
  heightmapSize: 4096,
  // 网格分段：仅决定几何起伏的采样密度，等高线在片元着色器里按纹理计算
  meshSegments: 1024,
  // 垂直夸张（必须显式标注，见 HUD）
  defaultExag: 3.0,
  exagRange: [1.0, 5.0],
  // 等高线
  contourInterval: 50,
  indexEvery: 5,
  lineWidth: 1.4,
  // 世界单位：1 = 1 km
  worldScale: 0.001,
  // 相机默认机位（高空斜俯）
  camera: { fov: 34, phi: 0.74, theta: 0.0, dist: 292 },
  // 高程色带（米 → sRGB）。三段明确分区，让「山脉 vs 平地」一眼可分：
  //   平原（< 150 m）暖绿 → 丘陵（150–600 m）黄褐 → 山脉（> 600 m）冷岩灰 → 高山（> 1500 m）冷灰蓝 → 峰顶近白。
  // 不用彩虹色带；相邻档之间保持可辨的明度与冷暖差。
  // 另有坡度判据（陡坡一律偏岩色）与分区着色衰减（山脉处减弱），见 terrain/shaders.js。
  bands: [
    { e: -45, c: '#3d5a44' },
    { e: 60, c: '#55794f' },
    { e: 150, c: '#7c8d58' },
    { e: 350, c: '#9b8a5c' },
    { e: 600, c: '#8e7766' },
    { e: 1000, c: '#8a8388' },
    { e: 1500, c: '#99a2b0' },
    { e: 2000, c: '#e6ecf4' },
  ],
  // 地貌分段（图例上标注用）：[起始高程, 名称]
  landforms: [
    { e: -45, name: '平原', range: '<150 m' },
    { e: 150, name: '丘陵', range: '150–600 m' },
    { e: 600, name: '山脉', range: '>600 m' },
  ],
  rockColor: '#857b78',        // 陡坡岩色
  // 沙盘底座与断面墙
  wallBottomKm: -2.2,
  // 雾（世界单位 km）
  fog: { near: 380, far: 1100 },
  // M2：分区着色
  districtMix: 0.34,        // 全市分区着色强度（只借色相，明暗仍由地形决定）
  districtDim: 0.62,        // 选中某区时其余区的压暗强度
  districtPalette: [
    '#e0a458', '#d4785f', '#c96b86', '#b268a6',
    '#8f6bc0', '#6d82d2', '#4f9ad6', '#3fb2ae',
    '#58b96d', '#9cc455', '#d5c356', '#c69a4c',
    '#a98c60', '#b98fae', '#6fb0bf', '#93a0b0',
  ],
  outlineWidth: 1.8,        // 区界描边（像素）
  outlineLift: 0.004,       // 描边离地高度（世界单位 km）
  isolateCellMetres: 220,   // 抽离视图的网格单元尺寸（米）
  // M3：线路层
  routeColor: '#ffb454',        // 线路主色（与区色调色板、白等高线区分）
  routeDimColor: '#7d8794',     // 未选中线路
  routeHoverColor: '#ffe0a3',   // 悬停
  routeStartColor: '#7ee0a1',   // 起点
  routeEndColor: '#ff7a7a',     // 终点
  routePostColor: '#ffffff',    // 里程桩
  routeWidth: 2.6,              // 线宽（像素）
  routeLift: 0.004,             // 离地高度（世界单位 km，按高程口径随夸张缩放）
  routePickPx: 9,               // 拾取容差（像素）
  routePostEveryKm: 1,          // 里程桩间隔
  routeLabelMaxDist: 90,        // 里程标注显示的相机距离上限（km）
  routeMaxSegM: 40,             // 折线最大分段（米），防止长弦穿地
  routeConnectTolM: 50,         // 端点连通判定容差（米）
  routeMinDist: 3,              // 选中线路时允许的最近机位（km）；未选中时沿用相机默认限位
  // M4：介绍卡片与海拔剖面
  cardWidth: 292,               // 卡片宽度（px）
  cardPeaksMaxDistM: 300,       // 「沿线具名山峰」的显示半径（界面规则，不是地理事实）
  cardPeaksMax: 3,              // 卡片最多列出的山峰数
  profileStepM: 30,             // 剖面采样步长（米）
  cursorPx: 5,                  // 3D 游标半径（像素，屏幕恒定大小）
  // M5：山峰与水系标注
  peakColor: '#f2f6fa',
  peakSize: 7,                  // 山峰小点尺寸（像素）
  peakLift: 0.006,              // 小点离地高度（世界单位 km，按高程口径随夸张缩放）
  riverColor: '#7fb8d8',
  waterColor: '#9fd0ea',
  hydroLift: 0.003,
  // M6：天气系统（按天文公式 + 艺术化参数模拟，不是实时气象数据）
  weather: {
    defaultPreset: 'clear',
    defaultHour: 16.0,
    defaultSeason: 'spring',
    waterColor: '#1d3b52',   // 水体本色（深水蓝）
    rainCount: 2200,
    snowCount: 1600,
    moonAlt: 42,              // 月光高度角（度）
    moonAz: 150,              // 月光方位角（度，自北顺时针）
    cloudSpeed: 0.012,        // 云影移动速度（世界单位 km/s）
    playRate: 0.5,            // 自动播放：每小时对应的秒数
  },
  // M7：云朵、飞鸟与云海（装饰性模拟，不是气象或鸟类观测数据）
  clouds: {
    count: 46,                // 云团数
    blobs: 6,                 // 每朵云的团块数
    altMin: 2400,             // 云底高度（米）
    altMax: 5200,
    sizeMin: 9,               // 云团宽度（km）
    sizeMax: 20,
    coverClear: 0.28,         // 晴天也保留少量淡积云，否则默认「晴」看不到云
    speed: 1.1,               // 漂移速度（km/s，艺术化）
    windAz: 250,              // 风吹向的方位角（度）
    opacity: 0.9,
    fade: 14,                 // 分布范围边缘淡出宽度（km）
    margin: 60,               // 分布范围向沙盘外扩的距离（km）
  },
  birds: {
    flocks: 6,                // 鸟群数
    flockSize: 3,             // 每群只数：3 只成一群，呈人字形编队跟随领头
    spacingKm: 0.7,           // 群内相邻两只的前后间距（km）
    sepFactor: 1.9,           // 远景下相邻两只的最小屏幕间距（× 翼展像素），避免三只叠成一团
    turnScale: 0.35,          // 转向速率系数（随速度一起放慢，慢飞时不会原地打转）
    speedMin: 0.18,           // km/s（艺术化：概览视图下也看得出在飞，但整体很慢）
    speedMax: 0.38,
    altMin: 1500,             // 离地高度（米）
    altMax: 2800,
    seaClear: 500,            // 云海开启时高出云顶的余量（米）
    spanKm: 0.5,              // 翼展下限（km）
    minPx: 9,                 // 翼展屏幕下限（像素）
    color: '#0e1319',
    rimColor: '#e9eef4',      // 浅色描边：暗地形上也看得清
    opacity: 0.88,
  },
  // 云层：悬浮在沙盘上空的一层薄云。噪声与地形着色器里的云影是同一套，云在云影正上方
  cloudDeck: {
    alt: 2600,               // 云层高度（米），略高于最高峰（约 2400 m）；太高会在斜视时与云影错位太远
    opacity: 0.82,           // 云体最大不透明度：云芯基本盖住地形，絮状边缘半透明
    minCover: 0.20,          // 晴天也保留的云量（默认「晴」原本一点云都没有）
    fade: 30,                // 沙盘边缘淡出宽度（km）
    margin: 40,              // 向沙盘外扩（km）
  },
  sea: {
    defaultOn: false,
    defaultAlt: 700,          // 云顶高度（米）
    altRange: [200, 1800],
    soft: 150,                // 岸线过渡（米）
    billow: 160,              // 云顶起伏（米）
    opacity: 0.95,
    wispLift: 110,            // 上层薄雾抬升（米）
    wispOpacity: 0.4,
    speed: 0.6,
    windAz: 250,
  },
};
