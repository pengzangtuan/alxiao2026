/**
 * 消消乐好友助力分享路径构造。
 *
 * 小程序转发卡片的 path 必须带助力参数（token / sharer_id），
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

/**
 * 生成小程序转发卡片的 path（微信要求以 / 开头的完整页面路径）。
 * token 缺失时也要带 sharer_id，后端会按 sharer_id 兜底助力。
 */
export function buildAssistPath(opts: { uid: string; token?: string }): string {
  const uid = String(opts.uid || '').trim()
  const token = String(opts.token || '').trim()
  if (!uid && !token) return '/pages/match-game/lobby/index'
  const query = [
    token ? `token=${encodeURIComponent(token)}` : '',
    uid ? `sharer_id=${encodeURIComponent(uid)}` : '',
  ]
    .filter(Boolean)
    .join('&')
  return `/pages/match-game/assist/index?${query}`
}

/** H5 复制链接用的 hash 路由地址（需要前导斜杠） */
export function buildAssistH5Url(origin: string, opts: { uid: string; token?: string }): string {
  const uid = String(opts.uid || '').trim()
  const token = String(opts.token || '').trim()
  const query = token
    ? `token=${encodeURIComponent(token)}&sharer_id=${encodeURIComponent(uid)}`
    : `sharer_id=${encodeURIComponent(uid)}`
  return `${origin}/#/pages/match-game/assist/index?${query}`
}
