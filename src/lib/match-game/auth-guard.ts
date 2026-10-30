import Taro from '@tarojs/taro'
import { goLoginPage } from '@/utils/login-redirect'

/**
 * 消消乐登录守卫：
 * - 静默创建的游客账号（login_via === 'silent'）不算已登录
 * - 玩游戏（大厅 / 对局）必须先在登录页完成登录，登录后自动回到游戏
 */

/** 是否已在登录页完成登录（静默游客账号不算） */
export function isRealLoggedIn(): boolean {
  try {
    const userId = Taro.getStorageSync('user_id')
    const via = Taro.getStorageSync('login_via')
    return Boolean(userId) && via !== 'silent'
  } catch {
    return false
  }
}

/** 游戏登录守卫：未登录跳登录页，登录成功后回指定页（默认游戏大厅） */
export function requireGameLogin(redirectTo = '/pages/match-game/lobby/index'): boolean {
  if (isRealLoggedIn()) return true
  console.log('[MatchGame] 未登录，跳转登录页，完成后回:', redirectTo)
  Taro.showToast({ title: '请先登录', icon: 'none' })
  goLoginPage(redirectTo)
  return false
}
