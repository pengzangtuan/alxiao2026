/**
 * 消消乐好友助力分享路径构造。
 *
 * 小程序转发卡片的 path 必须带助力参数（token / sharer_id），
 * 否则好友点开只是普通大厅页面，无法为分享者 +1 次。
 * 这里统一收口，避免各页面写法不一致再次漏参数。
 * 分享入口统一先落到大厅页，再由大厅按参数重定向助力页，兼容微信冷启动和分包页面加载。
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
  return `/pages/match-game/lobby/index?${query}`
}

/**
 * 助力 token 落本地缓存：分享回调是同步的，读不到异步请求结果，
 * 页面重挂载时也要能立刻拿到上一次生成的 token。
 */
const SHARE_TOKEN_KEY = 'match_game_share_token'

export function saveShareToken(token: string): void {
  try {
    Taro.setStorageSync(SHARE_TOKEN_KEY, String(token || ''))
  } catch (error) {
    console.error('[MatchGame] 助力 token 缓存失败:', error)
  }
}

export function getCachedShareToken(): string {
  try {
    return String(Taro.getStorageSync(SHARE_TOKEN_KEY) || '')
  } catch (error) {
    console.error('[MatchGame] 助力 token 读取失败:', error)
    return ''
  }
}

/** 清理缓存的分享 token（token 过期或助力成功后调用，避免下次分享带旧 token） */
export function clearShareToken(): void {
  try {
    Taro.removeStorageSync(SHARE_TOKEN_KEY)
  } catch (error) {
    console.error('[MatchGame] 清理助力 token 失败:', error)
  }
}

/**
 * 启动参数缓存：app.tsx 在 onLaunch/onShow 阶段把分享 query 落到 storage，
 * 分包页面首次加载拿不到 query 时从这里兜底读取。
 */
const PENDING_SHARE_KEY = 'match_game_pending_share'

export interface PendingShareParams {
  token: string
  sharerId: string
}

/** 读取启动时暂存的助力参数（不清理，便于页面重试） */
export function getPendingShareParams(): PendingShareParams {
  try {
    const raw = Taro.getStorageSync(PENDING_SHARE_KEY)
    if (!raw) return { token: '', sharerId: '' }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return {
      token: String(parsed?.token || ''),
      sharerId: String(parsed?.sharerId || ''),
    }
  } catch (error) {
    console.error('[MatchGame] 读取暂存分享参数失败:', error)
    return { token: '', sharerId: '' }
  }
}

/** 助力页消费后清理，避免下次正常进入大厅被误跳转 */
export function clearPendingShareParams(): void {
  try {
    Taro.removeStorageSync(PENDING_SHARE_KEY)
  } catch (error) {
    console.error('[MatchGame] 清理暂存分享参数失败:', error)
  }
}

/** H5 复制链接用的 hash 路由地址（需要前导斜杠） */
export function buildAssistH5Url(origin: string, opts: { uid: string; token?: string }): string {
  const uid = String(opts.uid || '').trim()
  const token = String(opts.token || '').trim()
  const query = token
    ? `token=${encodeURIComponent(token)}&sharer_id=${encodeURIComponent(uid)}`
    : `sharer_id=${encodeURIComponent(uid)}`
  return `${origin}/#/pages/match-game/lobby/index?${query}`
}
