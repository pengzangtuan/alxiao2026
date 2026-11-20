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

/** 系统内置分享话术池（每次分享轮换一套；中性表述，不做利益承诺、不催促点击） */
export const TEAM_SHARE_COPIES: ShareVariant[] = [
  { title: '一起来参与门店组队活动', desc: '组队完成后可领取门店优惠券' },
  { title: '门店优惠券组队进行中', desc: '邀请好友加入小队，满员即可参与摇奖' },
  { title: '和饭搭子一起领门店优惠', desc: '组队完成后，成员可各领一份门店优惠券' },
  { title: '这家店的组队活动可以看看', desc: '组队领券，到店消费时可直接抵扣' },
  { title: '组个队，一起领门店优惠券', desc: '活动免费参与，满员后系统自动发券' },
  { title: '门店优惠组队入口在这里', desc: '加入小队后可参与门店摇奖活动' },
  { title: '约饭搭子组队领门店优惠券', desc: '组队满员后各自领取，到店出示核销即可' },
  { title: '这个门店组队活动分享给你', desc: '参与流程简单，组队完成即可领券' },
  { title: '组队领券，到店消费更划算', desc: '优惠券在下单时可直接抵扣使用' },
  { title: '门店组队摇奖活动参与入口', desc: '组队完成后每人有独立摇奖时间' },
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
