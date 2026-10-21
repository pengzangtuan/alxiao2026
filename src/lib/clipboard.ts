import Taro from '@tarojs/taro'

/**
 * 跨端文本复制
 * 逐级降级：Taro 剪贴板 API → 浏览器异步剪贴板 → 旧版 execCommand
 * 任意一级成功即返回 true，全部失败返回 false（由调用方给出兜底提示）
 */
export async function copyText(text: string): Promise<boolean> {
  const value = (text || '').trim()
  if (!value) {
    console.warn('[clipboard] empty text, skip copy')
    return false
  }
  console.log('[clipboard] copy start, length =', value.length)

  // 1. Taro 剪贴板（小程序原生 API，H5 内部走 navigator.clipboard）
  // 小程序端部分基础库/真机环境下 Promise 化会误判失败，这里用回调严格判定 errMsg
  try {
    const ok = await Promise.race<boolean>([
      new Promise<boolean>((resolve) => {
        Taro.setClipboardData({
          data: value,
          success: () => resolve(true),
          fail: (err) => {
            console.warn('[clipboard] Taro.setClipboardData fail callback', err)
            resolve(false)
          },
        })
      }),
      // 某些端（H5）回调不触发，避免卡住整条复制链路
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1200)),
    ])
    if (ok) {
      console.log('[clipboard] Taro.setClipboardData success')
      return true
    }
  } catch (error) {
    console.warn('[clipboard] Taro.setClipboardData throw', error)
  }

  // 2. 浏览器异步剪贴板（微信 WebView / 部分 H5 可用）
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      console.log('[clipboard] navigator.clipboard success')
      return true
    }
  } catch (error) {
    console.warn('[clipboard] navigator.clipboard failed', error)
  }

  // 3. 旧版 execCommand 兜底（非安全上下文、旧内核 WebView 常用）
  try {
    if (typeof document !== 'undefined' && document.body) {
      const textarea = document.createElement('textarea')
      textarea.value = value
      textarea.setAttribute('readonly', 'true')
      textarea.style.position = 'fixed'
      textarea.style.top = '-1000px'
      textarea.style.left = '-1000px'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      textarea.setSelectionRange(0, value.length)
      const ok = document.execCommand('copy')
      document.body.removeChild(textarea)
      console.log('[clipboard] execCommand result =', ok)
      if (ok) return true
    }
  } catch (error) {
    console.warn('[clipboard] execCommand failed', error)
  }

  console.error('[clipboard] all strategies failed')
  return false
}
