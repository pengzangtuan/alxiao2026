import Taro from '@tarojs/taro'
import { goLoginPage } from '@/utils/login-redirect'

/**
 * 是否已完成「登录页」登录。
 * 静默登录（silent-login）创建的游客账号 login_via='silent'，不算已登录，
 * 只有登录页 finishLogin 成功后才写入 login_via='page'。
 */
export function isRealLoggedIn(): boolean {
  try {
    const userId = String(Taro.getStorageSync('user_id') || '')
    const via = String(Taro.getStorageSync('login_via') || '')
    return Boolean(userId) && via === 'page'
  } catch (error) {
    console.error('[MatchGame] 读取登录态失败:', error)
    return false
  }
}

/** 当前登录用户的 user_id（不做登录态校验，仅取缓存） */
export function currentUserId(): string {
  try {
    return String(Taro.getStorageSync('user_id') || '')
  } catch {
    return ''
  }
}

/**
 * 游戏登录守卫：未登录时跳转登录页，登录成功后自动回到 redirectTo。
 * @returns true 表示已登录可继续；false 表示已被拦截（调用方需立即 return）
 */
export function requireGameLogin(redirectTo = '/pages/match-game/lobby/index'): boolean {
  if (isRealLoggedIn() && currentUserId()) {
    return true
  }
  console.log('[MatchGame] 未登录，拦截并跳转登录页，登录后回跳:', redirectTo)
  Taro.showToast({ title: '请先登录后开始游戏', icon: 'none', duration: 1500 })
  goLoginPage(redirectTo)
  return false
}

/** 助力页登录守卫：未登录跳登录页，登录成功后带原参数回到助力页 */
export function requireAssistLogin(redirectTo: string): boolean {
  if (isRealLoggedIn() && currentUserId()) {
    return true
  }
  console.log('[MatchGame] 助力需登录，跳登录页，登录后回跳:', redirectTo)
  goLoginPage(redirectTo)
  return false
}
