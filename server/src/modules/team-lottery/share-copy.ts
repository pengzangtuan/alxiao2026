/**
 * 组队抽奖 · 分享话术与封面池
 *
 * 分享参数由系统自动生成，口语化、带情绪钩子，多套轮换避免刷屏重复。
 * - 前端每次触发分享时轮换下一套（见 team-lottery 页面）
 * - 商家后台仅作预览，不再手写文案
 */

export interface ShareVariant {
  /** 微信分享卡片标题 */
  title: string;
  /** 副标题 / 群发描述 */
  desc: string;
}

/** 系统内置分享话术池（每次分享轮换一套） */
export const TEAM_SHARE_COPIES: ShareVariant[] = [
  { title: '火锅我先吃了，奖品留你一份', desc: '三个人就成团，满员立马开奖，一分钱不花' },
  { title: '就差你一个了，进来就开奖', desc: '队里还空着一个位置，手快有手慢无' },
  { title: '这顿我请，奖品你拿', desc: '免费组队抽奖，中奖直接抵扣这单' },
  { title: '刚抽中，替你试过水了', desc: '组队抽奖必中奖，就差你凑齐这一队' },
  { title: '别刷了，进来抽个奖再说', desc: '三步组队，满员开奖，中奖立减' },
  { title: '手气一般的也能中，试试', desc: '每个位置都有奖，不玩虚的' },
  { title: '帮你占了个位置，别浪费', desc: '满员就开奖，中奖率 100%' },
  { title: '白吃一顿的机会，就剩这个', desc: '免费抽奖，中奖当单直接减' },
  { title: '我把名额留给你了，速来', desc: '组队差一人，成团立刻开奖' },
  { title: '来抽个奖，中了请你喝奶茶', desc: '免费组队，成团即开，不中也不亏' },
];

/** 系统内置分享封面池（5:4 营销图，轮换展示） */
export const TEAM_SHARE_COVERS: string[] = [
  'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/team-lottery/share-cover-1_1d5beccc.png?sign=2107734291-e940fa184b-0-6685f8e602031de4410db52e6cc2401c116c1190b0f631993967b14be4ad043f',
  'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/team-lottery/share-cover-2_cd33630d.png?sign=2107734291-51ac23f239-0-3213cd5a666ac5c6a811b7d5947ccd7dd52fb00ca5e2eb6efc4fa362d93d9213',
  'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/team-lottery/share-cover-3_a778a492.png?sign=2107734291-d625608fe1-0-9c7aa950136eaf621f0f42871776194d9d0ba919efd846fbb27f9b77b34a54ea',
];

const hashSeed = (seed: string): number => {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 1000000007;
  }
  return Math.abs(hash);
};

/** 按种子稳定挑选一套话术（同一种子总是同一套，便于分享卡片保持一致） */
export const pickShareCopy = (seed?: string | null): ShareVariant => {
  const key = (seed || '').trim() || String(Date.now());
  return TEAM_SHARE_COPIES[hashSeed(key) % TEAM_SHARE_COPIES.length];
};

/** 按种子稳定挑选一张封面 */
export const pickShareCover = (seed?: string | null): string => {
  const key = (seed || '').trim() || String(Date.now());
  return TEAM_SHARE_COVERS[hashSeed(key) % TEAM_SHARE_COVERS.length];
};
