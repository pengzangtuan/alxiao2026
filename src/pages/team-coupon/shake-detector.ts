/**
 * 真实摇一摇检测器（纯函数实现，不依赖 Taro / UI / 网络）。
 *
 * 只输出一个语义事件「一次有效摇动」，不决定概率、库存与中奖。
 * 算法：重力分离（低通） → 动态校准阈值 → 有效往返检测（反向点积 + 时间窗）
 *       → 采样频率与时间归一化 → 2000ms 锁定。
 *
 * 对应的接入契约见《膨胀团-真实摇一摇抽奖-K3开发规格书-v1》第 4 章。
 */

export interface ShakeDetectorConfig {
  /** 重力低通系数，越大越灵敏，默认 0.05 */
  gravityAlpha: number
  /** 动态阈值下限 g */
  deltaGMin: number
  /** 动态阈值上限 g */
  deltaGMax: number
  /** 有效峰值门槛 g */
  peakThreshold: number
  /** 反向有效峰值门槛 g */
  minPeakDelta: number
  /** 反向最小间隔 ms */
  minReverseIntervalMs: number
  /** 反向最大间隔 ms */
  maxReverseIntervalMs: number
  /** 触发所需完整往返次数 */
  requiredSwings: number
  /** 触发后的锁定时间 ms */
  lockoutMs: number
  /** 校准最短时长 ms */
  calibrationMinMs: number
  /** 候选动作超时 ms */
  candidateTimeoutMs: number
  /** 采样值异常上限 g，超出视为噪声丢弃 */
  signalMaxG: number
}

export const DEFAULT_SHAKE_CONFIG: ShakeDetectorConfig = {
  gravityAlpha: 0.05,
  deltaGMin: 1.6,
  deltaGMax: 3.0,
  // 灵敏度对齐常见小程序摇一摇抽奖：普通力度往返两次即可，无需剧烈甩动
  peakThreshold: 2.0,
  minPeakDelta: 1.0,
  minReverseIntervalMs: 80,
  maxReverseIntervalMs: 600,
  requiredSwings: 2,
  lockoutMs: 2000,
  calibrationMinMs: 200,
  candidateTimeoutMs: 1200,
  signalMaxG: 6,
}

export type ShakeDetectorStatus = 'INACTIVE' | 'CALIBRATING' | 'ARMED' | 'CANDIDATE' | 'LOCKED'

export interface ShakeFeedResult {
  status: ShakeDetectorStatus
  /** 本帧是否产生了一次有效摇动（仅在状态切到 LOCKED 的那一帧为 true） */
  triggered: boolean
  /** 校准进度 0~1 */
  progress: number
  /** 当前信号强度 0~1，用于 UI 反馈，不参与判定 */
  intensity: number
  /** 当前已识别的有效往返次数 */
  swings: number
  /** 当前生效的判定阈值 g */
  threshold: number
}

export interface ShakeDetectorSample {
  x: number
  y: number
  z: number
  /** 毫秒时间戳；缺省时由调用方传入 */
  timestamp?: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export class ShakeDetector {
  private config: ShakeDetectorConfig

  private status: ShakeDetectorStatus = 'INACTIVE'
  private startedAt = 0
  private lastSampleAt = 0

  private gx = 0
  private gy = 0
  private gz = 0
  private gravityReady = false

  /** 校准期统计 */
  private calibCount = 0
  private calibMean = 0
  private calibM2 = 0
  private threshold: number

  private lastPeakAt = 0
  private lastPeakValue = 0
  private lastPeakDir = { x: 0, y: 0, z: 0 }
  private candidateAt = 0
  private swings = 0
  private lockedUntil = 0

  constructor(config: Partial<ShakeDetectorConfig> = {}) {
    this.config = { ...DEFAULT_SHAKE_CONFIG, ...config }
    this.threshold = this.config.deltaGMin
  }

  reset(now = 0) {
    this.status = 'CALIBRATING'
    this.startedAt = now
    this.lastSampleAt = now
    this.gravityReady = false
    this.gx = 0
    this.gy = 0
    this.gz = 0
    this.calibCount = 0
    this.calibMean = 0
    this.calibM2 = 0
    this.threshold = this.config.deltaGMin
    this.lastPeakAt = 0
    this.lastPeakValue = 0
    this.lastPeakDir = { x: 0, y: 0, z: 0 }
    this.candidateAt = 0
    this.swings = 0
    this.lockedUntil = 0
  }

  /** 请求成功后调用，进入锁定期；锁定期内不再触发 */
  lock(now: number) {
    this.lockedUntil = now + this.config.lockoutMs
    this.status = 'LOCKED'
    this.swings = 0
    this.candidateAt = 0
  }

  /** 请求失败或冷却结束，回到可摇状态 */
  release(now = 0) {
    this.status = 'ARMED'
    this.swings = 0
    this.candidateAt = 0
    this.lastPeakAt = 0
    this.lastPeakValue = 0
    this.lockedUntil = now
  }

  get currentStatus(): ShakeDetectorStatus {
    return this.status
  }

  get currentThreshold(): number {
    return this.threshold
  }

  /** 校准公式：静止越稳阈值越低，环境越颠簸阈值越高 */
  private updateThreshold() {
    const { deltaGMin, deltaGMax } = this.config
    const mean = this.calibMean
    const variance = this.calibCount > 1 ? this.calibM2 / (this.calibCount - 1) : 0
    const deltaG = 1.6 + (4.0 * mean) / (mean + 0.4) + (0.15 * variance) / (variance + 0.5)
    const clamped = clamp(deltaG, deltaGMin, deltaGMax)
    this.threshold = clamped * 1.05
  }

  feed(sample: ShakeDetectorSample): ShakeFeedResult {
    const now = sample.timestamp ?? Date.now()
    const cfg = this.config
    if (this.status === 'INACTIVE') this.reset(now)

    // 采样时间归一化：不同设备的回调频率不一致
    const rawDt = (now - this.lastSampleAt) / 1000
    const dt = clamp(rawDt, 0.005, 0.1)
    this.lastSampleAt = now

    const x = Number(sample.x) || 0
    const y = Number(sample.y) || 0
    const z = Number(sample.z) || 0

    // 重力分离（低通滤波）
    if (!this.gravityReady) {
      this.gx = x
      this.gy = y
      this.gz = z
      this.gravityReady = true
    } else {
      const alpha = clamp(cfg.gravityAlpha * (dt / 0.02), 0.01, 0.5)
      this.gx = alpha * x + (1 - alpha) * this.gx
      this.gy = alpha * y + (1 - alpha) * this.gy
      this.gz = alpha * z + (1 - alpha) * this.gz
    }

    const dx = x - this.gx
    const dy = y - this.gy
    const dz = z - this.gz
    const deltaG = Math.sqrt(dx * dx + dy * dy + dz * dz)

    const base: ShakeFeedResult = {
      status: this.status,
      triggered: false,
      progress: 1,
      intensity: clamp(deltaG / cfg.peakThreshold, 0, 1),
      swings: this.swings,
      threshold: this.threshold,
    }

    // 异常峰值直接丢弃，不参与判定
    if (deltaG > cfg.signalMaxG) return base

    // 校准阶段：只统计环境噪声，不识别摇动
    if (this.status === 'CALIBRATING') {
      this.calibCount += 1
      const delta = deltaG - this.calibMean
      this.calibMean += delta / this.calibCount
      this.calibM2 += delta * (deltaG - this.calibMean)
      this.updateThreshold()
      const progress = clamp((now - this.startedAt) / cfg.calibrationMinMs, 0, 1)
      if (now - this.startedAt >= cfg.calibrationMinMs && this.calibCount >= 5) {
        this.status = 'ARMED'
      }
      return { ...base, status: this.status, progress, swings: 0, threshold: this.threshold }
    }

    if (this.status === 'LOCKED') {
      if (now >= this.lockedUntil) {
        this.release(now)
        return { ...base, status: this.status, swings: 0 }
      }
      return { ...base, status: 'LOCKED', swings: 0 }
    }

    // ARMED / CANDIDATE：识别有效峰值与反向往返
    const isPeak = deltaG >= Math.max(cfg.peakThreshold, this.threshold * 0.9)

    if (this.status === 'ARMED') {
      if (isPeak) {
        this.status = 'CANDIDATE'
        this.candidateAt = now
        this.lastPeakAt = now
        this.lastPeakValue = deltaG
        this.lastPeakDir = { x: dx / deltaG, y: dy / deltaG, z: dz / deltaG }
        this.swings = 0
      }
      return { ...base, status: this.status, swings: this.swings }
    }

    // CANDIDATE 超时仍未形成有效往返 → 回到可摇状态
    if (now - this.candidateAt > cfg.candidateTimeoutMs) {
      this.release(now)
      return { ...base, status: this.status, swings: 0 }
    }

    if (deltaG >= cfg.minPeakDelta && this.lastPeakValue > 0) {
      const dot = dx * this.lastPeakDir.x + dy * this.lastPeakDir.y + dz * this.lastPeakDir.z
      const reversed = dot < 0
      const interval = now - this.lastPeakAt
      if (reversed && interval >= cfg.minReverseIntervalMs && interval <= cfg.maxReverseIntervalMs) {
        this.swings += 1
        this.lastPeakAt = now
        this.lastPeakValue = deltaG
        this.lastPeakDir = { x: dx / deltaG, y: dy / deltaG, z: dz / deltaG }
        if (this.swings >= cfg.requiredSwings) {
          // 触发：只产生语义事件，是否中奖由服务端决定
          this.status = 'LOCKED'
          this.lockedUntil = now + cfg.lockoutMs
          this.swings = 0
          this.candidateAt = 0
          return { ...base, status: 'LOCKED', triggered: true, swings: 0 }
        }
      } else if (reversed && interval > cfg.maxReverseIntervalMs) {
        // 反向太慢，重新以本次峰值作为起点
        this.lastPeakAt = now
        this.lastPeakValue = deltaG
        this.lastPeakDir = { x: dx / deltaG, y: dy / deltaG, z: dz / deltaG }
        this.swings = 0
        this.candidateAt = now
      }
    }

    return { ...base, status: this.status, swings: this.swings }
  }
}
