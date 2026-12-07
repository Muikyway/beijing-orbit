# 北京全域地形 3D 沙盘

纯静态的 Three.js 交互站点：把北京 16 个区的 30 m DEM 高程、行政区界、水系与徒步线路装进一张可旋转、可抽离、可拾取、可剖面的沙盘。

> 本仓库只包含**站点本体**。由同一套渲染管线生成的 60 秒竖屏短片不在此仓库内，见文末「相关作品」。

![全市沙盘](docs/overview.png)

## 特性

- **全域地形**：市界内高程 −45 → 2,294 m（DEM 地表最高，位于东灵山一带），西北高、东南低；东灵山 OSM 标注高程为 2,303 m
- **分区抽离**：16 个区可单独抽出，用 220 m 网格渲染该区地表起伏，其余区压暗
- **等高线**：片元着色器按高度图实时计算，首曲线 50 m、计曲线每 5 根，可调间距与线宽
- **徒步线路**：贴地折线、里程桩、起终点标记、沿线具名山峰，含里程 / 爬升 / 难度 / 归属山系与安全提示
- **海拔剖面**：选中线路后按 30 m DEM 实算剖面与累计爬升，鼠标悬停与剖面联动
- **拾取读数**：鼠标悬停任意地形点即显示经纬度、高程、所属区、坡度
- **天气与日照**：按天文公式计算太阳高度角 / 方位角，支持时刻、日期、晴 / 多云 / 阴 / 雨 / 雪 / 雾预设
- **云、云海、飞鸟**：可开关的装饰层，云影由同一套噪声驱动，与云体位置严格对齐
- **URL 参数化**：渲染状态（机位、夸张倍数、区、等高线、天气、时刻）全部可由查询参数复现

![分区抽离](docs/isolate.png)

![落日时刻](docs/sunset.png)

![夜色](docs/night.png)

![线路介绍卡与海拔剖面](docs/route-card.png)

## 快速开始

```bash
git clone git@github.com:Muikyway/beijing-orbit.git
cd beijing-orbit
```

（仓库根目录就是站点本体；需要 HTTPS 方式时把地址换成 `https://github.com/Muikyway/beijing-orbit.git`）

环境要求：

| 用途 | 要求 |
|---|---|
| 站点本体 | Node.js ≥ 20.19（实测 24.0.0）、npm ≥ 10（实测 11.12.0） |
| 浏览器 | Chrome / Edge 近两年版本，需支持 **WebGL2** |

```bash
npm install        # 仅首次
npm run dev        # 开发服务器 → http://127.0.0.1:5173/
npm run build      # 产出 dist/
npm run preview    # 预览构建产物 → http://127.0.0.1:4173/
```

所有派生数据（高度图、区界、水系、山峰、线路）都已随仓库放在 `public/data/`，**克隆后不需要跑任何数据管线即可直接启动**。

## 交互操作

| 操作 | 效果 |
|---|---|
| 左键拖动 | 旋转 |
| 右键 / Shift + 拖动 | 平移 |
| 滚轮 | 缩放 |
| 双击 | 复位 |
| 单击地形 | 选中该区 |
| 单击线路 | 选中线路并弹出介绍卡与剖面 |
| 悬停地形 | 读出经纬度 / 高程 / 所属区 / 坡度 |
| 面板「抽离本区 / 全市视图」 | 分区抽离与返回 |

## URL 参数

| 参数 | 作用 |
|---|---|
| `?res=2048` | 高度图精度（2048 / 4096，默认 4096；2048 加载更快） |
| `?seg=512` | 地形网格分段 |
| `?district=7` | 初始选中分区（1–16） |
| `?isolate=1` | 初始进入抽离视图 |
| `?exag=2` | 垂直夸张倍数（1–5，默认 3） |
| `?interval=20` | 等高线首曲线间距（米） |
| `?tint=0` | 关闭分区着色 |
| `?phi=&theta=&dist=&tx=&tz=` | 相机姿态与目标点 |
| `?route=16205150` | 初始选中线路（OSM relation id） |
| `?chain=2` | 初始选中线段 |
| `?routes=0` | 不显示线路图层 |
| `?peaks=0` / `?hydro=0` | 关闭山峰 / 水系标注 |
| `?clouds=0` / `?birds=0` / `?sea=1` | 云 / 飞鸟 / 云海开关 |
| `?weather=clear\|cloudy\|overcast\|rain\|snow\|fog` | 天气预设 |
| `?hour=18.5` / `?season=summer` / `?play=1` | 时刻 / 季节 / 自动播放 |
| `?perf=low\|high\|auto` | 性能模式 |

## 目录结构

```
web/
├─ index.html            页面骨架 + HUD 结构
├─ src/
│  ├─ main.js            主程序（场景装配、交互、拾取、参数解析）
│  ├─ config.js          全部可调参数（配色、夸张、图层、天气、云、飞鸟）
│  ├─ camera/rig.js      相机轨道与限位
│  ├─ terrain/           地形几何、描边、分区抽离、拾取、采样、着色器
│  ├─ routes/            线路图层（贴地折线、里程桩、拾取）
│  ├─ hydro/ water       水系与水体图层
│  ├─ poi/               山峰标注图层
│  ├─ weather/           太阳位置、天空、天气、云、云海、飞鸟
│  ├─ ui/                HUD、标签层、线路面板、介绍卡、海拔剖面
│  ├─ geo/               投影与坐标换算
│  └─ data/              数据加载与采样
├─ public/data/          派生数据（14 个文件，随仓库提交）
└─ docs/                 README 用图
```

## 数据

`public/data/` 内的 14 个文件：

| 文件 | 内容 |
|---|---|
| `heightmap_4096.png` / `heightmap_2048.png` | 由 DEM 瓦片拼出的高程高度图（打包进 RGBA） |
| `beijing_districts.geojson` | 16 区边界 |
| `district_mask_2048.png` / `district_mask_4096.png` | 区归属掩膜 |
| `grid.json` / `elevation_by_district.json` | 网格与分区高程统计 |
| `city_stats.json` | 市级汇总（面积、高程范围） |
| `peaks.geojson` | 具名山峰 |
| `rivers.geojson` / `water_bodies.geojson` | 河道与水体 |
| `route_16205150.geojson` / `route_18359613.geojson` | 徒步线路几何 |
| `routes_analysis.json` | 线路里程、爬升、难度、归属山系与区、安全提示 |

### 来源与许可

| 数据 | 来源 | 许可 |
|---|---|---|
| 高程 | Copernicus DEM GLO-30（DSM，垂直基准 EGM2008） | Copernicus 免费开放 |
| 行政区界 | OpenStreetMap contributors（`admin_level=6`） | **ODbL 1.0**，署名 + 相同条款共享 |
| 徒步线路 | OpenStreetMap hiking relations | **ODbL 1.0** |
| 山峰 / 水体 | OpenStreetMap | **ODbL 1.0** |

使用 OSM 数据必须署名「© OpenStreetMap contributors」并遵守 ODbL 1.0；站内界面已按此要求标注。

### 事实与模拟的边界

站内所有**数值**（高程、面积、里程、爬升、山峰高程、剖面）均取自上表数据文件本身，没有手写常量。

以下为**模拟**，不是观测数据，界面中不做数据来源声明：

- 太阳高度角 / 方位角：按天文公式计算的时刻结果
- 云、飞鸟、云海：装饰性模拟（云影与云体共用一套噪声，因此对位严格）
- 垂直夸张（默认 ×3.0）：为可读性放大地形起伏，界面显式标注倍数

## 已知限制

- 线路数据只接入了 2 条 OSM hiking relation（西山三峪 26.24 km、玉皇山 1.83 km），**尚未补齐**到计划中的 10 条
- OSM 区界存在约 11 km² 的重叠：抽离视图按「每格唯一归属」渲染，重叠处归属到先落格的区，因此界面同时给出市界面积（16,410.54 km²）与本项目几何面积（16,462.0 km²）两个口径
- `npm run stage`（把 `../data/` 的派生数据拷进 `public/data/`）依赖仓库外的 `scripts/`，在**本独立仓库中不可用**；数据已随仓库提交，正常使用无需该命令

## 许可

代码部分按 **MIT** 许可发布；数据部分遵循各自来源的许可（Copernicus / ODbL 1.0），署名要求见上文。

## 相关作品

**《环京 · 六十秒》**——同一套渲染管线生成的 60 秒竖屏短片（1080×1920 / 30fps / 1800 帧）：相机沿一条单调插值的方位曲线绕北京整整 360°，时间从 13:40 推进到 18:45，末帧回到开场机位。画面全部由代码逐帧渲染，未使用任何视频生成模型；该片参与 MiniMax M4 × VibeFriends 的 Code2Video 方向创作。

#MiniMaxM4 #CodeToEverything #VibeFriends
