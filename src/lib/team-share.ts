/**
 * 组队抽奖 · 分享话术与封面池（前端兜底）
 *
 * 后端 /api/team-lottery/merchants/:id/status 会下发 share_variants / share_covers，
 * 若接口未下发（旧版本、请求失败）则用这里的本地池兜底，保证分享卡片
 * 一定有「系统生成的文案 + 营销封面图」，不会退化成页面截图。
 */

export interface TeamShareVariant {
  title: string
  desc: string
}

/** 系统内置分享话术（与后端 share-copy.ts 保持一致；中性表述，不做利益承诺、不催促点击） */
export const TEAM_SHARE_COPIES: TeamShareVariant[] = [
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
]

/** 系统内置 5:4 分享封面图（与后端 share-copy.ts 保持一致） */
export const TEAM_SHARE_COVERS: string[] = [
  'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/team-lottery/share-cover-1_1d5beccc.png?sign=2107734291-e940fa184b-0-6685f8e602031de4410db52e6cc2401c116c1190b0f631993967b14be4ad043f',
  'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/team-lottery/share-cover-2_cd33630d.png?sign=2107734291-51ac23f239-0-3213cd5a666ac5c6a811b7d5947ccd7dd52fb00ca5e2eb6efc4fa362d93d9213',
  'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/team-lottery/share-cover-3_a778a492.png?sign=2107734291-d625608fe1-0-9c7aa950136eaf621f0f42871776194d9d0ba919efd846fbb27f9b77b34a54ea',
]

/** 轮换游标：模块级，同一会话内每次分享自动切到下一套 */
let shareCursor = Math.floor(Math.random() * 1000)

export const nextShareIndex = (total: number): number => {
  if (total <= 0) return 0
  shareCursor += 1
  return shareCursor % total
}

/** 按索引取一套文案（越界自动取模） */
export const getShareCopy = (index: number, pool?: TeamShareVariant[]): TeamShareVariant => {
  const list = pool && pool.length > 0 ? pool : TEAM_SHARE_COPIES
  const safe = ((index % list.length) + list.length) % list.length
  return list[safe]
}

/** 按索引取一张封面（越界自动取模） */
export const getShareCover = (index: number, pool?: string[]): string | undefined => {
  const list = pool && pool.length > 0 ? pool : TEAM_SHARE_COVERS
  if (list.length === 0) return undefined
  const safe = ((index % list.length) + list.length) % list.length
  return list[safe]
}
