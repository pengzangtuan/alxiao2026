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
    image:
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile1_e054cccd.webp?sign=2110285409-6438407697-0-64fd2c9b033d8c385b23bcc5bd2e2d7d1354e5e8037c350466a4c461ac8a3621',
    glow: '#2563EB',
  },
  {
    color: 1,
    key: 'fox',
    name: '狐狸',
    image:
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile2_0c1aecd7.webp?sign=2110285409-41e20fe74d-0-4c904d57bab8d3e88c02e788377f7c94557ccc34b3b94610c0e509ce9fd521d6',
    glow: '#EF4444',
  },
  {
    color: 2,
    key: 'frog',
    name: '青蛙',
    image:
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile3_5ffa62cf.webp?sign=2110285409-3eb01b752f-0-ade476166429696d69a684adc64df6dd0a19674b2fd36502700ba136fc170b23',
    glow: '#22C55E',
  },
  {
    color: 3,
    key: 'octopus',
    name: '章鱼',
    image:
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile4_9963a04b.webp?sign=2110285410-3740f672a6-0-020b6dd863cdf8986618d8c937086f138a8341971ed3277ac8b0b1a68c285a86',
    glow: '#7C3AED',
  },
  {
    color: 4,
    key: 'panda',
    name: '熊猫',
    image:
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile5_4c1a94a6.webp?sign=2110285410-b3cc8e477c-0-d0310225f273b5bd888a9e976efb7601e9d31ff7a88ab2e81fbd6d87e1c8ca22',
    glow: '#F97316',
  },
];

export function getTileSkin(color: number): TileSkin {
  return TILE_SKINS[color] || TILE_SKINS[0];
}
