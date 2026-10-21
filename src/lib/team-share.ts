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

/** 系统内置分享话术（与后端 share-copy.ts 保持一致） */
export const TEAM_SHARE_COPIES: TeamShareVariant[] = [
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
