/**
 * 统一登录校验工具（可复用于消消乐及其他营销模块）
 *
 * 能力：
 * - 本地 session 读取（user_id / open_id / login_via / is_logged_in）
 * - 后端 session/check 远程校验（带 30s 缓存）
 * - 防抖跳转（2s 内不重复跳登录页，防止页面死循环）
 * - 异常兜底：网络失败不放行
 */
import Taro from '@tarojs/taro'
import { Network } from '@/network'
import { goLoginPage } from '@/utils/login-redirect'

/* ---------- 常量 ---------- */

const REMOTE_CACHE_MS = 30_000 // 后端校验结果缓存 30s
const REDIRECT_INTERVAL_MS = 2000 // 跳转登录页最小间隔 2s（防抖）

/* ---------- 类型 ---------- */

export interface LocalSession {
  userId: string
  openId: string
  loginVia: string
  isLoggedIn: boolean
}

export interface RemoteResult {
  valid: boolean
  reason?: string
}

export interface AuthResult {
  ok: boolean
  userId?: string
  reason?: string
}

export interface RequireLoginOptions {
  redirectTo?: string // 登录成功后回跳目标（含参数），留空取当前页
  showToast?: boolean // 是否在跳转前弹 toast，默认 true
  force?: boolean // 是否强制走后端校验（跳过缓存）
}

/* ---------- 本地 session 读取 ---------- */

export function readLocalSession(): LocalSession {
  try {
    return {
      userId: String(Taro.getStorageSync('user_id') || ''),
      openId: String(Taro.getStorageSync('open_id') || ''),
      loginVia: String(Taro.getStorageSync('login_via') || ''),
      isLoggedIn: Boolean(Taro.getStorageSync('is_logged_in')),
    }
  } catch {
    return { userId: '', openId: '', loginVia: '', isLoggedIn: false }
  }
}

/**
 * 本地快速判定是否已授权登录
 * 严格模式：必须 userId 非空 && loginVia === 'page'（不认静默游客）
 */
export function isLocalAuthed(): boolean {
  const s = readLocalSession()
  return Boolean(s.userId) && s.loginVia === 'page'
}

/* ---------- 后端远程校验（带缓存） ---------- */

let remoteCache: { userId: string; valid: boolean; ts: number } | null = null

/**
 * 调用后端 session/check 校验登录态
 * 带 30s 缓存，避免短时间内重复请求
 */
export async function verifyRemoteSession(
  userId: string,
  force = false
): Promise<RemoteResult> {
  if (!userId) return { valid: false, reason: 'missing_user_id' }

  // 缓存命中
  if (
    !force &&
    remoteCache &&
    remoteCache.userId === userId &&
    Date.now() - remoteCache.ts < REMOTE_CACHE_MS
  ) {
    return { valid: remoteCache.valid }
  }

  try {
    const res = await Network.request({
      url: `/api/users/session/check`,
      method: 'GET',
      data: { user_id: userId },
    })
    // 信封模式：res.data → { code, msg, data: { valid, ... } }
    const payload = res?.data?.data
    const valid = Boolean(payload?.valid)
    remoteCache = { userId, valid, ts: Date.now() }
    return { valid, reason: valid ? undefined : payload?.reason || 'invalid' }
  } catch (err) {
    console.warn('[Session] 后端校验请求失败:', err)
    return { valid: false, reason: 'network_error' }
  }
}

/** 清除远程缓存（登录态变化后调用） */
export function invalidateRemoteCache(): void {
  remoteCache = null
}

/* ---------- 防抖跳转 ---------- */

let lastRedirectAt = 0

function redirectToLogin(redirectTo: string, toast?: string): void {
  const now = Date.now()
  if (now - lastRedirectAt < REDIRECT_INTERVAL_MS) {
    console.log('[Session] 防抖：2s 内已跳转过登录页，跳过')
    return
  }
  lastRedirectAt = now
  if (toast) {
    Taro.showToast({ title: toast, icon: 'none', duration: 1500 })
  }
  goLoginPage(redirectTo || undefined)
}

/** 重置防抖计时器（页面 onShow 调用，允许立即跳转） */
export function resetRedirectThrottle(): void {
  lastRedirectAt = 0
}

/* ---------- 统一入口：requireLoginAuth ---------- */

/**
 * 统一登录校验入口
 *
 * 流程：
 * 1. 本地读取 session → userId 为空或 loginVia !== 'page' → 跳登录
 * 2. 后端 session/check 校验 → 无效 → 跳登录
 * 3. 网络异常 → toast 提示，不放行
 *
 * @returns { ok: true, userId } 校验通过；{ ok: false, reason } 未通过
 */
export async function requireLoginAuth(
  options?: RequireLoginOptions
): Promise<AuthResult> {
  const redirectTo = options?.redirectTo || ''
  const showToast = options?.showToast !== false
  const local = readLocalSession()

  // 本地判定：必须 userId 非空 && loginVia === 'page'
  if (!local.userId || local.loginVia !== 'page') {
    redirectToLogin(redirectTo, showToast ? '请先登录后参与游戏' : undefined)
    return { ok: false, reason: 'not_logged_in' }
  }

  // 后端二次校验
  const remote = await verifyRemoteSession(local.userId, options?.force)
  if (!remote.valid) {
    invalidateRemoteCache()
    const toastMsg =
      remote.reason === 'network_error'
        ? '登录校验失败，请检查网络后重试'
        : '登录态已失效，请重新登录'
    redirectToLogin(redirectTo, showToast ? toastMsg : undefined)
    return { ok: false, userId: local.userId, reason: remote.reason }
  }

  return { ok: true, userId: local.userId }
}
