/**
 * 给请求加超时保护。
 *
 * 背景：项目内的 Network 封装没有内置超时，小程序在弱网/域名解析异常时请求可能长时间挂起，
 * 导致页面上的 loading / paying / buying 状态永远不释放，用户表现为「点了没反应」。
 * 这里统一兜底，超时后抛出一个带 message 的错误，页面复用既有 catch 逻辑提示即可。
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms = 12000,
  message = '网络超时，请稍后重试'
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      const err = new Error(message)
      console.warn('[withTimeout] 请求超时:', message)
      reject(err)
    }, ms)

    promise.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}
