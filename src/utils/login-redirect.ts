import Taro from '@tarojs/taro';

/**
 * 登录回跳：记录「用户点登录之前在看哪一页」，登录成功后原路返回。
 * - 组队抽奖邀请链接：回跳组队页（含 invite_code），不落首页
 * - 其他场景：回跳登录前浏览页（含原参数）
 */
const REDIRECT_KEY = 'login_redirect';
/** 回跳意图有效期：超过该时长视为失效，避免登录后莫名跳走 */
const MAX_AGE = 30 * 60 * 1000;

interface RedirectIntent {
  url: string;
  ts: number;
}

const isLoginPage = (url: string) => url.indexOf('/pages/login/index') === 0;

/** 取当前页面的完整路径（含参数） */
function getCurrentFullPath(): string {
  try {
    const pages = Taro.getCurrentPages();
    const current = pages[pages.length - 1] as
      | { route?: string; options?: Record<string, unknown>; params?: Record<string, unknown> }
      | undefined;
    const route = current?.route || '';
    if (!route) return '';
    const params = { ...(current?.options || {}), ...(current?.params || {}) };
    const qs = Object.keys(params)
      .filter((k) => params[k] !== undefined && params[k] !== null && String(params[k]) !== '')
      .map((k) => `${k}=${encodeURIComponent(String(params[k]))}`)
      .join('&');
    return `/${route}${qs ? `?${qs}` : ''}`;
  } catch (err) {
    console.warn('[LoginRedirect] 读取当前页面失败:', err);
    return '';
  }
}

/** 记录登录后要回到的页面；不传 url 时自动取当前页 */
export function saveLoginRedirect(url?: string) {
  try {
    const target = url || getCurrentFullPath();
    if (!target || isLoginPage(target)) return;
    Taro.setStorageSync(REDIRECT_KEY, JSON.stringify({ url: target, ts: Date.now() }));
    console.log('[LoginRedirect] 已记录登录后回跳:', target);
  } catch (err) {
    console.warn('[LoginRedirect] 记录回跳目标失败:', err);
  }
}

/** 统一登录入口：先记录回跳目标，再进登录页 */
export function goLoginPage(url?: string) {
  saveLoginRedirect(url);
  Taro.navigateTo({ url: '/pages/login/index' }).catch(() => {
    Taro.redirectTo({ url: '/pages/login/index' });
  });
}

/** 取出并清除回跳目标；超期或不存在时返回 null */
export function consumeLoginRedirect(): string | null {
  try {
    const raw = Taro.getStorageSync(REDIRECT_KEY);
    Taro.removeStorageSync(REDIRECT_KEY);
    if (!raw) return null;
    const parsed: RedirectIntent = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const url = parsed?.url || '';
    if (!url || isLoginPage(url)) return null;
    if (Date.now() - Number(parsed?.ts || 0) > MAX_AGE) {
      console.log('[LoginRedirect] 回跳意图已过期，忽略:', url);
      return null;
    }
    console.log('[LoginRedirect] 登录后回跳:', url);
    return url;
  } catch (err) {
    console.warn('[LoginRedirect] 读取回跳目标失败:', err);
    return null;
  }
}
