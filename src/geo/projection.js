// 投影：数据与渲染统一在 EPSG:32650（UTM 50N），界面读数需要转回经纬度。
import proj4 from 'proj4';

proj4.defs('EPSG:32650', '+proj=utm +zone=50 +datum=WGS84 +units=m +no_defs');

export const toLonLat = (x, y) => proj4('EPSG:32650', 'EPSG:4326', [x, y]);
export const toUtm = (lon, lat) => proj4('EPSG:4326', 'EPSG:32650', [lon, lat]);
