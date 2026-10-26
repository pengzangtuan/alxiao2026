/**
 * 消消乐好友助力分享路径构造。
 *
 * 小程序转发卡片的 path 必须带助力参数（token / code / sharer_id），
 * 否则好友点开只是普通大厅页面，无法为分享者 +1 次。
 * 这里统一收口，避免各页面写法不一致再次漏参数。
 */
import Taro from '@tarojs/taro'

/** 从本地缓存同步取用户 id：分享回调无法等待异步登录，用同步缓存兜底 */
export function readCachedUserId(): string {
  try {
    return String(Taro.getStorageSync('user_id') || '')
  } catch (error) {
    console.error('[MatchGame] 读取本地用户 id 失败:', error)
    return ''
  }
}

export interface AssistShareParams {
  uid: string
  token?: string
  code?: string
}

/** 组装助力查询串：token（最准）→ code（6 位助力码）→ sharer_id（最后兜底） */
function buildQuery(opts: AssistShareParams): string {
  const uid = String(opts.uid || '').trim()
  const token = String(opts.token || '').trim()
  const code = String(opts.code || '').trim().toUpperCase()
  const parts: string[] = []
  if (token) parts.push(`token=${encodeURIComponent(token)}`)
  if (code) parts.push(`code=${encodeURIComponent(code)}`)
  if (uid) parts.push(`sharer_id=${encodeURIComponent(uid)}`)
  return parts.join('&')
}

/**
 * 生成小程序转发卡片的 path（微信要求以 / 开头的完整页面路径）。
 * token / code 缺失时也要带 sharer_id，后端会按 sharer_id 兜底助力。
 */
export function buildAssistPath(opts: AssistShareParams): string {
  const query = buildQuery(opts)
  if (!query) return '/pages/match-game/lobby/index'
  return `/pages/match-game/assist/index?${query}`
}

/** H5 复制链接用的 hash 路由地址（需要前导斜杠） */
export function buildAssistH5Url(origin: string, opts: AssistShareParams): string {
  const query = buildQuery(opts)
  if (!query) return `${origin}/#/pages/match-game/lobby/index`
  return `${origin}/#/pages/match-game/assist/index?${query}`
}
