import Taro from '@tarojs/taro'

/**
 * 加速度传感器识别模块（与页面生命周期解耦）。
 *
 * 职责边界：
 * - 能力检测：API 可用性、运行环境支持情况
 * - 监听启停：start / stop / destroy 显式接口，均具备幂等性
 * - 采样分发：仅将原始加速度采样转发给调用方，不做判定、不做重任务
 *
 * 页面生命周期只作为调用方：进入摇奖视图 start，离开/切后台 stop，卸载 destroy。
 */

export interface SensorCapability {
  supported: boolean
  reason?: string
}

export interface SensorStartResult {
  ok: boolean
  reason?: string
}

export type SensorListener = (sample: { x: number; y: number; z: number }) => void

export class ShakeSensorManager {
  private listener: SensorListener | null = null
  private boundHandler: ((res: { x: number; y: number; z: number }) => void) | null = null
  private running = false
  private destroyed = false

  /** 能力检测：不启动传感器也可调用，多次调用无副作用 */
  detect(): SensorCapability {
    if (this.destroyed) return { supported: false, reason: '模块已销毁' }
    try {
      const hasApi =
        typeof Taro.onAccelerometerChange === 'function' &&
        typeof Taro.startAccelerometer === 'function' &&
        typeof Taro.stopAccelerometer === 'function'
      if (!hasApi) {
        return { supported: false, reason: '当前环境不支持加速度传感器' }
      }
      return { supported: true }
    } catch {
      return { supported: false, reason: '传感器能力检测失败' }
    }
  }

  /** 启动监听；重复调用不会产生重复监听（幂等） */
  start(listener: SensorListener): Promise<SensorStartResult> {
    if (this.destroyed) return Promise.resolve({ ok: false, reason: '模块已销毁' })
    if (this.running) return Promise.resolve({ ok: true })

    this.listener = listener
    const handler = (res: { x: number; y: number; z: number }) => {
      // 回调只做采样转发，判定逻辑由调用方完成
      const current = this.listener
      if (current) current({ x: res.x, y: res.y, z: res.z })
    }
    this.boundHandler = handler

    try {
      Taro.onAccelerometerChange(handler)
    } catch {
      this.boundHandler = null
      this.listener = null
      return Promise.resolve({ ok: false, reason: '传感器监听注册失败' })
    }

    return new Promise<SensorStartResult>((resolve) => {
      try {
        Taro.startAccelerometer({
          interval: 'game',
          success: () => {
            this.running = true
            resolve({ ok: true })
          },
          fail: () => {
            this.teardownListener()
            resolve({ ok: false, reason: '传感器启动失败或权限被拒绝' })
          },
        })
      } catch {
        this.teardownListener()
        resolve({ ok: false, reason: '传感器启动异常' })
      }
    })
  }

  /** 停止监听并复位；未启动时调用同样安全（幂等） */
  stop() {
    if (this.destroyed) return
    this.teardownListener()
    try {
      Taro.stopAccelerometer({ complete: () => undefined })
    } catch {
      // 忽略端上不支持的情况
    }
  }

  /** 销毁模块：停止监听并释放全部引用，之后不可再次 start */
  destroy() {
    if (this.destroyed) return
    this.stop()
    this.destroyed = true
  }

  private teardownListener() {
    this.running = false
    if (this.boundHandler) {
      try {
        Taro.offAccelerometerChange(this.boundHandler)
      } catch {
        // 部分端不支持 off，停止采样即可
      }
      this.boundHandler = null
    }
    this.listener = null
  }
}
