import Taro from '@tarojs/taro'

/**
 * 加速度传感器识别模块（与页面生命周期解耦）。
 *
 * 职责边界：
 * - 能力检测：API 可用性、运行环境支持情况
 * - 监听启停：start / stop / destroy 显式接口，均具备幂等性
 * - 采样分发：仅将原始加速度采样转发给调用方，不做判定、不做重任务
 * - 双通道：小程序端走 Taro 加速度计；H5 / WebView 容器（模拟器、预览环境）走 devicemotion
 * - 真启动校验：以"收到第一条采样"为启动成功标准，避免模拟器里假成功导致永远校准中
 *
 * 页面生命周期只作为调用方：进入摇奖视图 start，离开/切后台 stop，卸载 destroy。
 */

export interface SensorCapability {
  supported: boolean
  /** 数据通道：accelerometer = 小程序加速度计；devicemotion = H5 动作事件 */
  mode?: 'accelerometer' | 'devicemotion'
  reason?: string
}

export interface SensorStartResult {
  ok: boolean
  reason?: string
}

export type SensorListener = (sample: { x: number; y: number; z: number }) => void

/** 等待首帧采样的超时时间：超时视为当前环境拿不到传感器数据 */
const FIRST_SAMPLE_TIMEOUT = 3000

const isMiniEnv = (): boolean => {
  try {
    const env = Taro.getEnv()
    return env === Taro.ENV_TYPE.WEAPP || env === Taro.ENV_TYPE.TT
  } catch {
    return false
  }
}

const hasDevicemotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.DeviceMotionEvent !== 'undefined'

export class ShakeSensorManager {
  private listener: SensorListener | null = null
  private mode: 'accelerometer' | 'devicemotion' | null = null
  private accelHandler: SensorListener | null = null
  private motionHandler: ((e: DeviceMotionEvent) => void) | null = null
  private destroyed = false

  /** 能力检测：不启动传感器也可调用，多次调用无副作用 */
  detect(): SensorCapability {
    if (this.destroyed) return { supported: false, reason: '模块已销毁' }
    if (isMiniEnv()) {
      const hasApi =
        typeof Taro.onAccelerometerChange === 'function' &&
        typeof Taro.startAccelerometer === 'function' &&
        typeof Taro.stopAccelerometer === 'function'
      if (!hasApi) {
        return { supported: false, reason: '当前环境未开放传感器能力' }
      }
      return { supported: true, mode: 'accelerometer' }
    }
    if (hasDevicemotion()) {
      return { supported: true, mode: 'devicemotion' }
    }
    return { supported: false, reason: '当前环境不支持动作传感器' }
  }

  /** 启动监听；重复调用不会产生重复监听（幂等） */
  async start(listener: SensorListener): Promise<SensorStartResult> {
    if (this.destroyed) return { ok: false, reason: '模块已销毁' }
    if (this.mode) return { ok: true }

    const capability = this.detect()
    if (!capability.supported) {
      return { ok: false, reason: capability.reason || '当前环境不支持摇一摇' }
    }
    this.listener = listener

    if (capability.mode === 'devicemotion') {
      return this.startDevicemotion()
    }

    // 小程序加速度计：启动失败或拿不到数据时，若宿主是 WebView 容器（模拟器 / 预览环境），
    // 降级尝试 devicemotion，保证预览环境也能真实摇动
    const accel = await this.startAccelerometer()
    if (accel.ok || !hasDevicemotion()) return accel
    const motion = await this.startDevicemotion()
    return motion.ok ? motion : accel
  }

  /** 停止监听（幂等） */
  stop() {
    this.teardownListener()
    this.mode = null
  }

  destroy() {
    this.stop()
    this.listener = null
    this.destroyed = true
  }

  /** 小程序加速度计通道：以首帧采样为启动成功标准 */
  private startAccelerometer(): Promise<SensorStartResult> {
    return new Promise<SensorStartResult>((resolve) => {
      let settled = false
      let started = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        this.teardownListener()
        resolve({ ok: false, reason: '未收到传感器数据，请在真机上摇动' })
      }, FIRST_SAMPLE_TIMEOUT)

      const handler: SensorListener = (res) => {
        if (!settled && started) {
          settled = true
          clearTimeout(timer)
          this.mode = 'accelerometer'
          resolve({ ok: true })
        }
        const current = this.listener
        if (current) current({ x: res.x, y: res.y, z: res.z })
      }
      this.accelHandler = handler

      try {
        Taro.onAccelerometerChange(handler)
      } catch {
        settled = true
        clearTimeout(timer)
        this.teardownListener()
        resolve({ ok: false, reason: '传感器监听注册失败' })
        return
      }

      const fail = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.teardownListener()
        resolve({ ok: false, reason: '传感器启动失败或权限被拒绝' })
      }
      try {
        Taro.startAccelerometer({
          interval: 'game',
          success: () => {
            started = true
          },
          fail,
        })
      } catch {
        fail()
      }
    })
  }

  /** H5 / WebView 通道：iOS 需要用户授权，Android 直接可用 */
  private startDevicemotion(): Promise<SensorStartResult> {
    const dme = hasDevicemotion()
      ? (window.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> })
      : null

    const ensurePermission = async (): Promise<SensorStartResult | null> => {
      if (!dme || typeof dme.requestPermission !== 'function') return null
      try {
        const state = await dme.requestPermission()
        if (state !== 'granted') {
          return { ok: false, reason: '动作传感器权限被拒绝' }
        }
        return null
      } catch {
        return { ok: false, reason: '动作传感器权限被拒绝，请允许后重试' }
      }
    }

    return ensurePermission().then((denied) => {
      if (denied) return denied

      return new Promise<SensorStartResult>((resolve) => {
        let settled = false
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          this.teardownListener()
          resolve({ ok: false, reason: '未收到传感器数据，请在真机上摇动' })
        }, FIRST_SAMPLE_TIMEOUT)

        const handler = (e: DeviceMotionEvent) => {
          const acc = e.accelerationIncludingGravity || e.acceleration
          if (!acc || acc.x == null) return
          if (!settled) {
            settled = true
            clearTimeout(timer)
            this.motionHandler = handler
            this.mode = 'devicemotion'
            resolve({ ok: true })
          }
          const current = this.listener
          if (current) current({ x: acc.x || 0, y: acc.y || 0, z: acc.z || 0 })
        }
        this.motionHandler = handler
        window.addEventListener('devicemotion', handler)
      })
    })
  }

  private teardownListener() {
    if (this.accelHandler) {
      try {
        Taro.offAccelerometerChange(this.accelHandler)
      } catch {
        // 端上未提供 off 能力时静默
      }
      this.accelHandler = null
    }
    if (this.motionHandler && typeof window !== 'undefined') {
      window.removeEventListener('devicemotion', this.motionHandler)
      this.motionHandler = null
    }
  }
}
