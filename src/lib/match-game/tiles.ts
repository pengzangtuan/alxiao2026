/** 消消乐方块皮肤配置：图片走对象存储（七牛），与后端 TILE_COLORS 顺序严格一致 */
export interface TileSkin {
  color: number;
  key: string;
  name: string;
  image: string;
  /** 方块悬浮光晕色 */
  glow: string;
}

/**
 * 注意：这里只放互不相同的 5 张棋子图（蓝/红/绿/紫/橙），
 * 素材里没有第 6 种颜色，重复图片会导致「两个收集目标长得一样」，切勿再塞重复图。
 */
export const TILE_SKINS: TileSkin[] = [
  {
    color: 0,
    key: 'hippo',
    name: '河马',
    image: 'https://pzt.pzt2026.top/qiniu/202610/cc983d101c41476f1c88.png',
    glow: '#2563EB',
  },
  {
    color: 1,
    key: 'fox',
    name: '狐狸',
    image: 'https://pzt.pzt2026.top/qiniu/202610/ba3f9f5b0b24615fe42f.png',
    glow: '#EF4444',
  },
  {
    color: 2,
    key: 'frog',
    name: '青蛙',
    image: 'https://pzt.pzt2026.top/qiniu/202610/45cb8fce9bbe6a2015f1.png',
    glow: '#22C55E',
  },
  {
    color: 3,
    key: 'octopus',
    name: '章鱼',
    image: 'https://pzt.pzt2026.top/qiniu/202610/da3ce5b2490628012795.png',
    glow: '#7C3AED',
  },
  {
    color: 4,
    key: 'panda',
    name: '熊猫',
    image: 'https://pzt.pzt2026.top/qiniu/202610/ad1d8d20e676b193dd59.png',
    glow: '#F97316',
  },
];

export function getTileSkin(color: number): TileSkin {
  return TILE_SKINS[color] || TILE_SKINS[0];
}
